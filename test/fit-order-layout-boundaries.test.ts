import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fitSkirtPhysics, SKIRT_PHYSICS_GRID } from '../src/cloth.ts';
import { drawOrderFromDepth, drawOrderKeys, walkAnkleDepth } from '../src/draworder.ts';
import { readLayout } from '../src/layout.ts';
import { readMap } from '../src/map.ts';
import { buildInto, readBuild } from '../src/rigc.ts';
import { makeThreeLinkSkirtRig } from './cloth-track-fixture.ts';

const names = ['constructor', '__proto__', 'toString'];

test('fit keeps every window as an own report key and refuses unusable reference curves', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fit-windows-'));
  try {
    const rig = makeThreeLinkSkirtRig(dir, SKIRT_PHYSICS_GRID[0]!);
    const built = buildInto(rig.rigPath, join(rig.rigDir, 'motion.json'), join(dir, 'build'), 'spine');
    expect(built.green).toBe(true);
    const doc = readBuild(built.build);
    const map = readMap(readFileSync(rig.mapPath, 'utf8'), rig.mapPath);
    const frames = Array.from({ length: 25 }, (_, i) => ({
      i, t: i / 24, hip_x: Math.sin(i * Math.PI / 6), hem_mid: Math.sin(i * Math.PI / 6),
    }));
    const track = (rows: typeof frames) => JSON.stringify({
      spec: 'rig-c-cloth-track/0', fps: 24, hipWidth: { median: 4, unit: 'rig world units' },
      frames: rows, skirtSwing: Object.fromEntries(['normal', ...names].map(name => [name, { t: [0, 1] }])),
    });
    const fit = (text: string) => fitSkirtPhysics(doc, map, rig.mapPath, text, 'reference', {
      rigWhere: rig.rigDir, animation: 'idle', grid: [],
    });
    const { report, lines } = fit(track(frames));
    expect(report.windows.normal?.t).toEqual([0, 1]);
    for (const name of names) {
      expect(Object.hasOwn(report.windows, name)).toBe(true);
      expect(report.windows[name]).toEqual(report.windows.normal!);
      expect(lines.some(line => line.includes(name))).toBe(true);
    }
    expect(() => fit(track([]))).toThrow('non-empty array');
    expect(() => fit(track(frames.map(f => ({ ...f, hip_x: 0 }))))).toThrow('CLOTH_FIT_WINDOWS');
    expect(() => fit(track(frames.map(f => ({ ...f, hem_mid: 0 }))))).toThrow('CLOTH_FIT_WINDOWS');
    for (const value of ['1e400', '-1e400', 'NaN']) {
      expect(() => fit(track(frames).replace('"hip_x":0', '"hip_x":' + value))).toThrow(/CLOTH/);
    }
    const extreme = { ...SKIRT_PHYSICS_GRID[0]!.root, strength: 1000, damping: 0 };
    expect(fitSkirtPhysics(doc, map, rig.mapPath, track(frames), 'reference', {
      rigWhere: rig.rigDir, animation: 'idle', grid: [{ family: 'uniform', root: extreme, lower: extreme }],
    }).report.evaluated).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test.each(names)('slot and bone %s swap once, hold ties and missing readings, then reset', name => {
  const map = readMap(JSON.stringify({
    spec: 'rig-pose-map/1',
    chains: [
      { name: 'right', bones: [name], joints: ['r_hip', 'r_knee'], bend: 'free' },
      { name: 'left', bones: ['other'], joints: ['l_hip', 'l_knee'], bend: 'free' },
    ],
  }), 'map');
  const order = Object.keys({ [name]: true, other: true }).map(slot => ({ name: slot, bone: slot }));
  const layers = [0, 1, 0, undefined, -1].map(z => ({ order: [], depth: z === undefined ? {} : { r_leg: z, l_leg: 0 } }));
  const read = (slots: typeof order) => drawOrderFromDepth(layers, [], [], [0, 1, 2, 3, 4], map, new Map(), slots);
  const d = read(order);
  expect(d.keys.map(k => k.frame)).toEqual([1, 4]);
  expect(d.keys[0]?.offsets).toEqual([{ slot: name, offset: 1 }, { slot: 'other', offset: -1 }]);
  expect(d.keys[1]?.offsets).toBeUndefined();
  expect(read(order.slice(1)).pairs[0]?.keyed).toBe(false);
  expect(read(order.slice(1)).keys).toEqual([]);
});

test('key projection strips only frame metadata, without rounding or coercing offsets', () => {
  for (const offset of [-1, 0, -0, Infinity, -Infinity, NaN]) {
    const offsets = [{ slot: 'leg', offset }];
    const [key] = drawOrderKeys({ pairs: [], spans: [], keys: [{ frame: 0, t: 0, offsets }] });
    expect(key).not.toHaveProperty('frame');
    expect(Object.is(key?.offsets?.[0]?.offset, offset)).toBe(true);
  }
});

test('ankle depth scales with the drawing and declines missing joints and unusable ratios', () => {
  const joint = (y: number) => ({ state: 'observed' as const, at: [0, y] as [number, number] });
  const leg = (scale: number) => ({ r_hip: joint(0), r_knee: joint(scale), r_ankle: joint(2 * scale) });
  const segment = { ratio: 0.5, source: 'derived', sign: -1 } as const;
  const depth = { r_thigh: segment, r_shin: segment };
  expect(walkAnkleDepth(leg(1), depth, 'r_leg')).toBeCloseTo(-2 * Math.sqrt(3));
  expect(walkAnkleDepth(leg(2), depth, 'r_leg')).toBeCloseTo(-4 * Math.sqrt(3));
  expect(walkAnkleDepth({}, depth, 'r_leg')).toBeNull();
  for (const ratio of [0, -1, NaN, -Infinity]) {
    expect(walkAnkleDepth(leg(1), { ...depth, r_shin: { ...segment, ratio } }, 'r_leg')).toBeNull();
  }
});

test('layout binds exact rig and sets bytes and checks names against setup order', () => {
  const dir = mkdtempSync(join(tmpdir(), 'layout-names-'));
  try {
    const rig = join(dir, 'rig.json');
    const bytes = JSON.stringify({ slots: names.map(name => ({ name })) });
    writeFileSync(rig, bytes);
    writeFileSync(join(dir, 'sets.json'), '{}');
    const hash = (s: string) => createHash('sha256').update(s).digest('hex');
    const good = {
      spec: 'rig-parts-layout/1', placements: [], setup_slots: names,
      rig: { file: 'rig.json', sha256: hash(bytes) }, sets: { file: 'sets.json', sha256: hash('{}') },
    };
    const read = (patch: object) => {
      writeFileSync(join(dir, 'layout.json'), JSON.stringify({ ...good, ...patch }));
      return readLayout(rig);
    };
    expect(read({})?.setup).toEqual(names);
    for (const name of names) expect(() => read({ [name]: {} })).toThrow('LAYOUT_SHAPE');
    expect(() => read({ rig: { ...good.rig, sha256: hash('{}') } })).toThrow('LAYOUT_RIG_SHA');
    expect(() => read({ sets: { ...good.sets, sha256: hash(bytes) } })).toThrow('LAYOUT_SETS_SHA');
    expect(() => read({ rig: { ...good.rig, file: '../rig.json' } })).toThrow('LAYOUT_SHAPE');
    expect(() => read({ placements: undefined })).toThrow('LAYOUT_SHAPE');
    expect(() => read({ setup_slots: [] })).toThrow('LAYOUT_SHAPE');
    expect(() => read({ setup_slots: names.map(() => 'constructor') })).toThrow('LAYOUT_SETUP');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
