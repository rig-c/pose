import { expect, test } from 'bun:test';
import { MAP_SPEC, readMap, resolveMap } from '../src/map.ts';

const chain = { name: 'leg', bones: ['thigh'], joints: ['r_hip', 'r_knee'] };
const set = { name: 'step', slots: { front: 'art' }, chains: ['leg'], pose: { r_hip: [0, 0], r_knee: [0, 1] } };
const document = (fields: object) => JSON.stringify({ spec: MAP_SPEC, chains: [chain], ...fields });
const read = (fields: object) => readMap(document(fields), 'map');

test('a constructor turn needs its own drawn angle', () => {
  const chains = [{ ...chain, bones: ['constructor'] }];
  const turn: Record<string, [number, number]> = { constructor: [-5, 5] };
  expect(() => read({ chains, alternates: [{ ...set, turn }] })).toThrow(/MAP_ALT_TURN: .*constructor.*no "drawn"/);
  expect(read({ chains, alternates: [{ ...set, turn, drawn: { constructor: 0 } }] }).alternates[0]!.turn).toEqual(turn);
});

test('a hidden constructor slot conflicts only with an explicitly shown slot', () => {
  const hidden = { ...set, hides: ['constructor'] };
  expect(read({ alternates: [hidden] }).alternates[0]!.hides).toEqual(['constructor']);
  expect(() => read({ alternates: [{ ...hidden, slots: { constructor: 'art' } }] })).toThrow(/MAP_ALT_HIDES/);
});

test('__proto__ survives as a slot and bone in every keyed channel', () => {
  const b = '__proto__';
  const range = { [b]: [-1, 1] };
  const alt = { ...set, slots: { ...set.slots, [b]: 'art' }, drawn: { [b]: 0 }, offsets: { [b]: [1, 2] }, turn: range };
  const map = read({ chains: [{ ...chain, bones: [b], range }], alternates: [alt] });
  const a = map.alternates[0]!;
  for (const channel of [map.chains[0]!.range, a.slots, a.drawn, a.offsets, a.turn]) {
    expect(Object.hasOwn(channel, b)).toBe(true);
  }
  expect(a.slots[b]).toBe('art');
  expect(a.offsets[b]).toEqual([1, 2]);
  expect(() => resolveMap(map, new Map(), 'map')).toThrow(/MAP_ALT_SLOT: .*__proto__/);
});

test('empty, missing, duplicate and unknown map names are refused at their owning stage', () => {
  expect(() => read({ chains: [] })).toThrow(/MAP_CHAINS/);
  expect(() => read({ chains: [{ ...chain, bones: [] }] })).toThrow(/MAP_CHAIN_BONES/);
  expect(() => read({ chains: [chain, chain] })).toThrow(/MAP_CHAIN_NAME/);
  expect(() => read({ chains: [{ ...chain, joints: ['r_hip', 'constructor'] }] })).toThrow(/MAP_JOINT_NAME/);
  expect(() => read({ chains: [{ ...chain, channel: 'rotate' }] })).toThrow(/MAP_KEYS/);
  expect(() => resolveMap(read({}), new Map(), 'map')).toThrow(/MAP_BONE_EXISTS/);
  const rest = new Map([['thigh', {
    name: 'thigh', parent: null, active: true, length: 1, rotationX: 0, rotationY: 90,
    scaleX: 1, scaleY: 1, worldX: 0, worldY: 0, a: 1, b: 0, c: 0, d: 1,
  }]]);
  expect(() => resolveMap(read({}), rest, 'map')).not.toThrow();
  const duplicate = read({ chains: [chain, { ...chain, name: 'alias' }] });
  expect(() => resolveMap(duplicate, rest, 'map')).toThrow(/MAP_BONE_ONCE: .*leg.*alias/);
});

test('JSON overflow in offsets and turns is refused even when parsing succeeds', () => {
  const text = document({ alternates: [{ ...set, drawn: { thigh: 0 }, offsets: { thigh: [0, 42] }, turn: { thigh: [0, 42] } }] });
  expect(() => readMap(text, 'map')).not.toThrow();
  expect(() => readMap(text.replaceAll('42', '1e999'), 'map')).toThrow(/MAP_ALT_OFFSET[\s\S]*MAP_ALT_TURN/);
  expect(() => readMap(text.replace('42', 'NaN'), 'map')).toThrow(/MAP_JSON/);
});
