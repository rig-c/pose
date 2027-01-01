import { expect, test } from 'bun:test';
import { overlappingMoments } from '../tools/moments-overlap.ts';

const span = (from: number, to: number, ...groups: string[]) => ({ from, to, groups });

test('moments join touching ranges through a multi-part bridge and retain input order', () => {
  const end = span(8, 9, 'arm');
  const separate = span(1, 9, 'head');
  const start = span(0, 6, 'leg');
  const nested = span(1, 2, 'leg');
  const bridge = span(6, 8, 'leg', 'arm');
  const later = span(10, 12, 'arm');
  expect(overlappingMoments([end, separate, start, nested, bridge, later]))
    .toEqual([[end, start, nested, bridge], [separate], [later]]);
});

test('moments match exhaustive pair connectivity for small unsorted ranges and shadowed names', () => {
  const choices = [span(2, 4, '__proto__'), span(0, 2, 'constructor'), span(1, 3, '__proto__', 'constructor'),
    span(4, 4, 'constructor'), span(0, 5), span(5, 6, '__proto__')];
  expect(overlappingMoments([])).toEqual([]);
  for (const a of choices) for (const b of choices) for (const c of choices) {
    const input = [a, b, c];
    const ids = [0, 1, 2];
    for (const [i, x] of input.entries()) for (const [j, y] of input.entries()) {
      if (x.from > y.to || y.from > x.to || !x.groups.some(g => y.groups.includes(g))) continue;
      const old = ids[j];
      for (const k of ids.keys()) if (ids[k] === old) ids[k] = ids[i]!;
    }
    expect(overlappingMoments(input)).toEqual([...new Set(ids)].map(id => input.filter((_, i) => ids[i] === id)));
  }
});
