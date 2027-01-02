import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { addAll, addPt, CANVAS, dir, FPS, poseSequenceDoc, r2, r2Pt } from '../examples/walk/geometry.ts';
import { depthCycle, depthDoc } from '../examples/walk/make-depth.ts';
import { walkCycle, walkDoc } from '../examples/walk/make-walk.ts';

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

describe('round2 wave C: walk example geometry helpers and DAG invariant', () => {
  test('geometry helpers preserve coordinates, rounding, and rig-pose-sequence/1 shape', () => {
    expect(CANVAS).toEqual({ width: 400, height: 600 });
    expect(FPS).toBe(24);
    expect(dir(90, 10)[0]).toBeCloseTo(0, 10);
    expect(dir(90, 10)[1]).toBeCloseTo(-10, 10);
    expect(addPt([1, 2], [3, 4])).toEqual([4, 6]);
    expect(addAll([1, 2], [3, 4], [-2, 1])).toEqual([2, 7]);
    expect(r2(1.23456)).toBe(1.23);
    expect(r2Pt([1.23456, -7.89123])).toEqual([1.23, -7.89]);

    const geomSource = readFileSync(resolve(import.meta.dir, '../examples/walk/geometry.ts'), 'utf8');
    expect(geomSource).not.toMatch(/^\s*(?:import|export)\b.*@rig-c\/core\/plate/m);

    const walk = walkCycle();
    expect(walkDoc(walk, 'unit')).toEqual(poseSequenceDoc(walk, 'unit'));
    const depth = depthCycle('walk', 'front', 1);
    expect(depthDoc(depth, 'unit')).toEqual(poseSequenceDoc(depth, 'unit'));
  });

  test('src/ remains a strict 0-cycle DAG (runtime + import type)', () => {
    const cycles = findImportCycles(resolve(import.meta.dir, '../src'));
    expect(cycles).toEqual([]);
  });
});
