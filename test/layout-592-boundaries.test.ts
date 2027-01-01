import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bindingProblems, keyGroups, readLayout, resolveGroups, type Layout } from '../src/layout.ts';
import { readMap, type Rest, type RestBone } from '../src/map.ts';
import type { FrameDepth, Joint } from '../src/pose.ts';
import { ankleDriftLine, chainsText, footReduce, heldLine, holdParents, legTolerance, reduceTolerances, supportFrames } from '../src/run-tolerances.ts';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const arm = { name: 'constructor', bones: ['__proto__'], joints: ['r_elbow', 'r_wrist'], bend: 'free' };
const pelvis = { name: 'toString', bones: ['hip'], joints: ['r_hip', 'l_hip'], bend: 'free' };
const binding = { limb: '__proto__', parts: ['constructor'], depth: 'r_forearm', against: 'trunk' } as const;
const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [pelvis, arm], layout: [binding] }), 'map.json');
const bone = (name: string, parent: string | null, worldX = 0): RestBone => ({
  name, parent, worldX, worldY: 0, active: true, a: 1, b: 0, c: 0, d: 1,
  rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 1,
});
const placement = {
  limb: binding.limb, parts: [...binding.parts], before: { part: 'trunk' },
  slots: ['constructor'], target_slots: ['__proto__'],
};

test('the producer fixture keeps its layout SHA and exact placement', () => {
  const path = join(import.meta.dir, 'fixtures/parts-layout/rig.json');
  const layout = readLayout(path);
  expect(layout?.sha256).toBe('17d29cb14e607b7133b8d4ecf40d1f1ef2dd8ad77499e89e1e5f53c17cfb015d');
  expect(layout?.placements).toEqual([{
    limb: 'arm_r', parts: ['forearm_r'], before: { part: 'screen' }, slots: ['forearm_r'], target_slots: ['screen'],
  }]);
});

test('one binding cannot silently drive two disjoint placements with the same group identity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pose-layout-'));
  try {
    const rig = join(dir, 'rig.json');
    const setup = ['constructor', '__proto__', 'toString', 'trunk_l'];
    const bytes = JSON.stringify({ slots: setup.map(name => ({ name })) });
    const layoutPath = join(dir, 'layout.json');
    writeFileSync(rig, bytes);
    const doc = {
      spec: 'rig-parts-layout/1', rig: { file: 'rig.json', sha256: sha256(bytes) }, setup_slots: setup,
    };
    const read = (placements: unknown[]) => {
      writeFileSync(layoutPath, JSON.stringify({ ...doc, placements }));
      const layout = readLayout(rig);
      bindingProblems(layout, map.layout, rig, 'map.json').throwIfAny();
      return layout;
    };
    expect(read([placement])?.placements).toEqual([placement]);
    expect(() => read([{ ...placement, target_slots: undefined }])).toThrow(/LAYOUT_SHAPE:.*placements\[0\].*target_slots/);
    expect(() => read([{ ...placement, target_slots: [] }])).toThrow(/LAYOUT_SHAPE:.*placements\[0\].*target_slots/);
    expect(() => read(Array(1))).toThrow(/LAYOUT_SHAPE:.*placements\[0\].*null/);
    expect(() => read([{ ...placement, before: { ['__proto__']: 'trunk' } }])).toThrow(/LAYOUT_SHAPE:.*placements\[0\]/);
    expect(() => read([placement, {
      ...placement, before: { part: 'trunk_l' }, slots: ['toString'], target_slots: ['trunk_l'],
    }])).toThrow(/LAYOUT_SHAPE:.*placements\[1\].*__proto__ \[constructor\].*placements\[0\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('chest keys preserve the missing-frame reset and the existing depth overflow refusal', () => {
  const order = [{ name: 'constructor', bone: '__proto__' }, { name: '__proto__', bone: 'root' }];
  const rest: Rest = new Map([['root', bone('root', null)], ['__proto__', bone('__proto__', 'root')]]);
  const layout: Layout = {
    path: 'layout.json', sha256: '0'.repeat(64), setup: order.map(s => s.name), placements: [placement],
  };
  const resolved = resolveGroups(layout, map.layout!, map, rest, order, []);
  expect(resolved.problems.list).toEqual([]);
  const at = (x: number): Joint => ({ at: [x, 0], score: 1, state: 'observed' });
  const track = [4, 4, 4, 0].map(x => ({ r_elbow: at(0), r_wrist: at(x) }));
  const depth: Array<FrameDepth | undefined> = [
    { r_forearm: { sign: 1, ratio: 0.8, source: 'measured' } },
    ,
    { r_forearm: { sign: -1, ratio: 0.8, source: 'measured' } },
    { r_forearm: { sign: 0, ratio: 0, source: 'measured' } },
  ];
  const project = () => keyGroups({ pairs: [], spans: [], keys: [] }, resolved.groups, track, depth, [0, 1, 2, 3], order, true);
  const expected = {
    reading: { pairs: [], spans: [], keys: [
      { frame: 0, t: 0, offsets: [{ slot: 'constructor', offset: 1 }, { slot: '__proto__', offset: -1 }] },
      { frame: 1, t: 0.5 },
    ] },
    groups: [{
      limb: '__proto__', parts: ['constructor'], depth: 'r_forearm', against: 'trunk', setup: 'before',
      slots: ['constructor'], target: ['__proto__'], keyed: true, tie: 1.56,
      front: [[0, 0]], back: [[2, 3]], frames: { front: 1, back: 2, unread: 1 }, depthPx: [3, null, -3, 0],
    }],
  };
  expect(JSON.stringify(project())).toBe(JSON.stringify(expected));
  depth[1] = { r_forearm: { sign: 0, ratio: Number.MIN_VALUE, source: 'measured' } };
  expect(project).toThrow(/POSE_DEPTH:.*frame 1: r_forearm length 4px.*rest length Infinitypx.*finite/);
});

test('a loop carries the final pelvis ordering across leading unread frames', () => {
  const order = [
    { name: 'constructor', bone: '__proto__' },
    { name: 'separator', bone: 'root' },
    { name: '__proto__', bone: 'hip' },
  ];
  const rest: Rest = new Map([
    ['root', bone('root', null)], ['hip', bone('hip', 'root')], ['__proto__', bone('__proto__', 'root')],
  ]);
  const layout: Layout = {
    path: 'layout.json', sha256: '0'.repeat(64), setup: order.map(s => s.name), placements: [placement],
  };
  const resolved = resolveGroups(layout, map.layout!, map, rest, order, []);
  expect(resolved.problems.list).toEqual([]);
  const at = (x: number): Joint => ({ at: [x, 0], score: 1, state: 'observed' });
  const track = [4, 4, 4].map(x => ({ r_elbow: at(0), r_wrist: at(x) }));
  const depth: Array<FrameDepth | undefined> = [
    undefined,
    { r_forearm: { sign: -1, ratio: 0.8, source: 'measured' } },
    { r_forearm: { sign: 1, ratio: 0.8, source: 'measured' } },
  ];
  const legs = { pairs: [], spans: [], keys: [] };
  const open = keyGroups(legs, resolved.groups, track, depth, [0, 1, 2], order);
  const loop = keyGroups(legs, resolved.groups, track, depth, [0, 1, 2], order, true);
  expect(open.reading.keys.map(k => k.frame)).toEqual([2]);
  expect(loop.reading.keys.map(k => k.frame)).toEqual([0, 1, 2]);
  expect(loop.reading.keys[0]?.offsets).toEqual([
    { slot: 'constructor', offset: 2 }, { slot: 'separator', offset: -1 }, { slot: '__proto__', offset: -1 },
  ]);
  expect(loop.groups).toEqual(open.groups);
  expect(loop.groups[0]?.frames).toEqual({ front: 1, back: 1, unread: 1 });
});

test('reduction chain names use own keys and support spans use inclusive integer frames', () => {
  const inherited = Object.create({ constructor: 0.5, toString: 0.7 }) as Record<string, number>;
  expect(reduceTolerances(map, 3, inherited, 'map.json')('__proto__')).toBe(3);
  expect(chainsText({})).toBe(' ()');
  expect(chainsText(inherited)).toBe(' ()');
  const chains = { constructor: 0.2, toString: 0.5 };
  expect(reduceTolerances(map, 3, chains, 'map.json')('__proto__')).toBe(0.2);
  expect(chainsText(chains)).toBe(' (chain "constructor" 0.2°, chain "toString" 0.5°)');
  expect(() => reduceTolerances(map, 3, { ['__proto__']: 1 }, 'map.json')).toThrow(/POSE_REDUCE:.*"__proto__".*map.json/);
  expect(supportFrames([])).toEqual({ r: new Set(), l: new Set() });
  expect(supportFrames([{ side: 'r', frames: [1, 3] }, { side: 'l', frames: [4, 4] }])).toEqual({
    r: new Set([1, 2, 3]), l: new Set([4]),
  });
});

test('ankle allowances stop at the hip and include the largest scale and per-bone tolerance', () => {
  const rest: Rest = new Map([
    ['hip', bone('hip', null, 100)], ['thigh', bone('thigh', 'hip', 104)], ['ankle', bone('ankle', 'thigh', 107)],
  ]);
  type Run = Parameters<typeof footReduce>[1];
  const readings: Pick<Run, 'origin' | 'scales'> = {
    origin: { bone: 'hip', at: [] }, scales: new Map([['thigh', [1, 2]], ['ankle', [1, 1.25]]]),
  };
  const r = readings as Run;
  const tolOf = (name: string) => name === 'thigh' ? 2 : 1;
  expect(legTolerance(rest, r, 'ankle', tolOf)).toBe(2);
  expect(footReduce(rest, r, 'ankle', 3, 0.5, tolOf)).toBe(0.5 + 8 * 2 * ((2 * Math.PI) / 180 + 0.00005));
});

test('malformed support spans are refused by span index and required frame range', () => {
  type Supports = Parameters<typeof supportFrames>[0];
  expect(() => supportFrames([{ side: 'r', frames: [NaN, 2] }])).toThrow(/POSE_REDUCE:.*span 0.*NaN.*safe integers/);
  expect(() => supportFrames([{ side: 'l', frames: [0.5, 2] }])).toThrow(/POSE_REDUCE:.*span 0.*0\.5.*safe integers/);
  expect(() => supportFrames([{ side: 'l', frames: [-1, 2] }])).toThrow(/POSE_REDUCE:.*span 0.*-1.*nonnegative/);
  expect(() => supportFrames([{ side: 'l', frames: [2, 1] }])).toThrow(/POSE_REDUCE:.*span 0.*2.*1.*start/);
  expect(() => supportFrames(Array(1))).toThrow(/POSE_REDUCE:.*span 0.*missing/);
  expect(() => supportFrames([{ side: 'r', frames: [, 2] }] as unknown as Supports)).toThrow(/POSE_REDUCE:.*span 0.*missing.*endpoint/);
  expect(() => supportFrames([{ side: '__proto__', frames: [0, 0] }] as unknown as Supports)).toThrow(/POSE_REDUCE:.*span 0.*"__proto__".*"r".*"l"/);
  const inherited = Object.create({ side: 'r', frames: [0, 0] }) as Supports[number];
  expect(() => supportFrames([inherited])).toThrow(/POSE_REDUCE:.*span 0.*own/);
});

test('unsafe support endpoints refuse before expansion and the largest safe singleton is inclusive', () => {
  const max = Number.MAX_SAFE_INTEGER;
  expect(supportFrames([{ side: 'r', frames: [max, max] }]).r).toEqual(new Set([max]));
  expect(() => supportFrames([{ side: 'r', frames: [Infinity, 0] }])).toThrow(/POSE_REDUCE:.*span 0.*Infinity.*safe integers/);
  expect(() => supportFrames([{ side: 'l', frames: [max + 1, 0] }])).toThrow(/POSE_REDUCE:.*span 0.*9007199254740992.*safe integers/);
});

test('held parent reports a finite lever or names both bones and the chain', () => {
  const chains = { constructor: 0.2 };
  const held = (hipX: number, forearmX: number) => holdParents(
    map, new Map([['hip', bone('hip', null, hipX)], ['__proto__', bone('__proto__', 'hip', forearmX)]]),
    new Set(['hip']), chains, reduceTolerances(map, 3, chains, 'map.json'), ['__proto__'],
  );
  const control = held(0, 1.23456789);
  expect(control).toEqual([{
    bone: 'hip', chain: 'toString', from: 3, to: 0.2,
    for: [{ chain: 'constructor', by: 'ankle', bone: '__proto__', lever: 1.23457 }],
  }]);
  expect(heldLine(control[0]!)).toContain('L = 1.23457 units to bone "__proto__"');
  expect(held(1, 1)[0]?.for[0]?.lever).toBe(0);
  expect(() => held(-1e308, 1e308)).toThrow(/POSE_REDUCE:.*"hip".*"constructor".*"__proto__".*Infinity.*finite/);
});

test('rounding a finite held lever at the numeric limit keeps it finite', () => {
  const rest: Rest = new Map([
    ['hip', bone('hip', null)], ['__proto__', bone('__proto__', 'hip', Number.MAX_VALUE)],
  ]);
  const chains = { constructor: 0.2 };
  const held = holdParents(map, rest, new Set(['hip']), chains, reduceTolerances(map, 3, chains, 'map.json'), ['__proto__']);
  expect(held[0]?.for[0]?.lever).toBe(1.79769e308);
});

test('ankle drift keeps zero normalization and refuses nonfinite doubled units', () => {
  const d = { bone: 'shin:tip', side: 'r' as const, plant: 0, reduce: 0, units: 0, legLengths: 0 };
  expect(ankleDriftLine(d)).toContain('between two frames up to 0.00 units = 0.00 leg lengths');
  expect(() => ankleDriftLine({ ...d, units: Number.MAX_VALUE })).toThrow(/POSE_REDUCE:.*"shin:tip".*units.*twice.*finite/);
  expect(() => ankleDriftLine({ ...d, legLengths: NaN })).toThrow(/POSE_REDUCE:.*"shin:tip".*leg lengths is NaN.*finite/);
});

test('layout raw-source mutant anchors remain in the entry file', () => {
  const source = readFileSync(join(import.meta.dir, '../src/layout.ts'), 'utf8');
  for (const anchor of [
    "v > 0 && v >= tie ? 'front' : 'back'",
    "parseJson(bytes.toString('utf8'), path, 'LAYOUT_JSON')",
    "if (off.length > 0) p.add('LAYOUT_BINDING_BONES',",
    "if (limbTarget.length > 0) p.add('LAYOUT_BINDING_BONES',",
  ]) expect(source.split(anchor)).toHaveLength(2);
  for (const code of ['SPEC', 'SHAPE', 'RIG_SHA', 'SETS_SHA', 'SETUP', 'UNBOUND', 'MISSING', 'BINDING_UNKNOWN', 'ADJACENCY']) {
    expect(source).toContain(`p.add('LAYOUT_${code}',`);
  }
});
