import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { measurePosture, postureLines } from '../src/verify.ts';

const SRC_DIR = join(import.meta.dir, '..', 'src');

describe('#616 Wave C strict DAG and solver boundaries', () => {
  test('src/*.ts has zero import cycles (including type-only edges)', () => {
    const files = readdirSync(SRC_DIR).filter((f) => f.endsWith('.ts')).sort();
    const rx = /(?:from|import)\s+['"](\.\/[^'"]+)['"]/g;
    const adj = new Map<string, string[]>();
    for (const file of files) {
      const text = readFileSync(join(SRC_DIR, file), 'utf8');
      const edges: string[] = [];
      for (const m of text.matchAll(rx)) edges.push(basename(m[1]!));
      adj.set(file, edges);
    }
    const visited = new Set<string>();
    const stack = new Set<string>();
    const cycles: string[][] = [];
    const dfs = (u: string, path: string[]) => {
      visited.add(u);
      stack.add(u);
      for (const v of adj.get(u) ?? []) {
        if (stack.has(v)) cycles.push([...path.slice(path.indexOf(v)), v]);
        else if (!visited.has(v)) dfs(v, [...path, v]);
      }
      stack.delete(u);
    };
    for (const f of files) if (!visited.has(f)) dfs(f, [f]);
    expect(cycles).toEqual([]);
  });

  test('verify.ts still exports measurePosture and postureLines cleanly', () => {
    expect(typeof measurePosture).toBe('function');
    expect(typeof postureLines).toBe('function');
  });
});
