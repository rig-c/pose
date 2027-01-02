import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { main } from '../cli.ts';
import { formatCliError } from '../src/cli-errors.ts';
import { figureScalePath } from '../src/figurescalerecord.ts';
import { Refusal } from '../src/problems.ts';
import { ankleLegRatio, requireFiniteTolerance } from '../src/run-tolerances.ts';

function captureIo(fn: () => number): { code: number; stdout: string; stderr: string } {
  const out: string[] = [];
  const err: string[] = [];
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    return { code: fn(), stdout: out.join(''), stderr: err.join('') };
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
}

function findImportCycles(srcDir: string): string[][] {
  const files = readdirSync(srcDir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(srcDir, f));
  const fileSet = new Set(files);
  const graph = new Map<string, string[]>();
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const deps = new Set<string>();
    for (const m of text.matchAll(re)) {
      const target = resolve(dirname(file), m[1]!);
      if (fileSet.has(target)) deps.add(target);
    }
    graph.set(file, [...deps].sort());
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  let next = 0;

  const visit = (v: string) => {
    index.set(v, next);
    low.set(v, next);
    next++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const scc: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      if (scc.length > 1 || (graph.get(v) ?? []).includes(v)) cycles.push(scc.sort());
    }
  };
  for (const file of [...files].sort()) if (!index.has(file)) visit(file);
  return cycles;
}

describe('round2 wave A: cli flag/error refusals and run tolerance helpers', () => {
  test('parseFlags refuses --flag=value with actionable message', () => {
    const retarget = captureIo(() => main(['retarget', '--rig=rig.json']));
    expect(retarget.code).toBe(2);
    expect(retarget.stderr).toContain('unexpected "--rig=rig.json"');
    expect(retarget.stderr).toContain('pass "--rig <value>" instead of "--rig=<value>"');

    const clean = captureIo(() => main(['clean', '--legs=5']));
    expect(clean.code).toBe(2);
    expect(clean.stderr).toContain('unexpected "--legs=5"');
    expect(clean.stderr).toContain('pass "--legs <value>" instead of "--legs=<value>"');

    const sw = captureIo(() => main(['clean', '--loop=true']));
    expect(sw.code).toBe(2);
    expect(sw.stderr).toContain('pass "--loop <value>" instead of "--loop=<value>"');
  });

  test('clean refuses whitespace-only window values by name', () => {
    const res = captureIo(() => main(['clean', '--pose', 'in.json', '--out', 'out.json', '--legs', '   ']));
    expect(res.code).toBe(2);
    expect(res.stderr).toContain('--legs is blank');
    expect(res.stderr).toContain('odd whole number');
  });

  test('formatCliError wraps clean sidecar fs errors with ARG_PATH', () => {
    const outPath = 'motion-out.json';
    const sidecar = figureScalePath(outPath);
    const err = Object.assign(new Error(`EACCES: permission denied, open '${sidecar}'`), {
      syscall: 'open',
      path: sidecar,
    });
    const res = captureIo(() => formatCliError('clean', ['--pose', 'in.json', '--out', outPath], false, err));
    expect(res.code).toBe(1);
    expect(res.stderr).toContain('ARG_PATH');
    expect(res.stderr).toContain(`--out ${sidecar}`);
  });

  test('requireFiniteTolerance preserves finite values and refuses non-finite ones', () => {
    expect(requireFiniteTolerance('hip', 1.5, '1 + 0.5')).toBe(1.5);
    expect(requireFiniteTolerance('hip', 0, '0 + 0')).toBe(0);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      let caught: unknown;
      try {
        requireFiniteTolerance('thigh_r', bad, `${bad}`);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(Refusal);
      const refusal = caught as Refusal;
      expect(refusal.problems[0]?.code).toBe('REDUCE_TOLERANCE');
      expect(refusal.problems[0]?.text).toContain('thigh_r');
    }
  });

  test('ankleLegRatio returns finite ratio or null on invalid inputs', () => {
    const rigLeg = { r: 100, l: 80 };
    expect(ankleLegRatio(rigLeg, 'r', 25)).toBe(0.25);
    expect(ankleLegRatio(rigLeg, 'l', 20)).toBe(0.25);
    expect(ankleLegRatio(rigLeg, null, 25)).toBeNull();
    expect(ankleLegRatio(null, 'r', 25)).toBeNull();
    expect(ankleLegRatio({ r: 0, l: 80 }, 'r', 25)).toBeNull();
    expect(ankleLegRatio({ r: -10, l: 80 }, 'r', 25)).toBeNull();
    expect(ankleLegRatio({ r: Number.NaN, l: 80 }, 'r', 25)).toBeNull();
    expect(ankleLegRatio(rigLeg, 'r', Number.POSITIVE_INFINITY)).toBeNull();
    expect(ankleLegRatio({ r: 1e-308, l: 80 }, 'r', 1e308)).toBeNull();
  });

  test('src/ remains a strict 0-cycle DAG (runtime + import type)', () => {
    const cycles = findImportCycles(resolve(import.meta.dir, '../src'));
    expect(cycles).toEqual([]);
  });
});
