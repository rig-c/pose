import { Plate } from '@rig-c/core/plate';
import { expect, test } from 'bun:test';
import { layersOf } from '../src/depth.ts';
import { drawOrderFromDepth, walkAnkleDepth } from '../src/draworder.ts';
import { legScaleOf } from '../src/legs.ts';
import { readMap } from '../src/map.ts';
import { readBelowCover, readPelvis } from '../src/pelvis.ts';
import type { Joint } from '../src/pose.ts';
import { Problems } from '../src/problems.ts';
import { reduceTolerances } from '../src/run.ts';
import { selectSwitches } from '../src/switch.ts';
import { depthRatios } from '../tools/moments-marks.ts';

const point = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });

test('a clamped leg still needs a finite picture ratio on the outlier frame', () => {
  // The 95th percentile is sample 19, before the outlier.
  const scale = (last: number) => legScaleOf([...Array<number>(20).fill(0.5), last], [0.5, 1]);
  expect(scale(2).clamped).toEqual([{ frames: [20, 20], limit: 'high', asked: { min: 4, max: 4 } }]);
  expect(legScaleOf([1e308, 1e308], [1, 1], 1).ratio.median).toBe(1e308);
  const sparse = [1, 2];
  delete sparse[1];
  for (const lengths of [[], sparse, [-1], [NaN], [Infinity], [-Infinity]]) {
    expect(() => legScaleOf(lengths, [1, 1], 1)).toThrow('LEGS_MAP');
  }
  expect(() => scale(1e308)).toThrow(/LEGS_MAP:.*frame 20/);
});

test('switch offsets round fractional pixels and refuse an unrepresentable translate key', () => {
  const keys = (dx: number) => {
    const map = readMap(JSON.stringify({
      spec: 'rig-pose-map/1',
      chains: [{ name: 'arm', bones: ['__proto__'], joints: ['r_shoulder', 'r_elbow'] }],
      alternates: [{
        name: 'lift', chains: ['arm'], slots: { constructor: 'up' }, bind: [[0, 1]],
        pose: { r_shoulder: [0, 0], r_elbow: [1, 0] }, offsets: { ['__proto__']: [dx, -dx] },
      }],
    }), 'map');
    const slots = new Map([['constructor', { setup: 'rest', attachments: new Set(['rest', 'up']) }]]);
    const result = selectSwitches(map, new Map([['__proto__', [0, 0]]]), [0, 1], 1, slots,
      { switchAt: 'first', switchMin: 0, switchTolerance: 0 });
    expect(result.shown.get('constructor')).toEqual(['up', 'up']);
    return result.offsetTracks;
  };
  const track = (x: number) => [{ bone: '__proto__', property: 'translate' as const, keys: [{ t: 0, v: [x, -x] }] }];
  expect(keys(1.2344)).toEqual(track(1.234));
  expect(() => keys(1e308)).toThrow(/MAP_ALT_OFFSET:.*lift.*__proto__.*frame 0/);
});

test('a positive shin ratio can still leave walk ankle depth unreadable', () => {
  const leg = { r_hip: point(0, 0), r_knee: point(0, 10), r_ankle: point(0, 20) };
  const read = (ratio: number) => walkAnkleDepth(leg, {
    r_thigh: { ratio: 1, sign: 0, source: 'derived' },
    r_shin: { ratio, sign: -1, source: 'derived' },
  }, 'r_leg');
  expect(read(0.5)).toBeCloseTo(-10 * Math.sqrt(3));
  for (const ratio of [0, -1, 1e-310, Infinity, -Infinity, NaN]) expect(read(ratio)).toBeNull();
});

test('overflow in measured limb depth cannot decide a swap or count toward the gap', () => {
  const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [
    { name: 'right', bones: ['r'], joints: ['r_hip', 'r_knee'] },
    { name: 'left', bones: ['l'], joints: ['l_hip', 'l_knee'] },
  ] }), 'map');
  const slots = [{ name: '__proto__', bone: 'r' }, { name: 'constructor', bone: 'l' }];
  const joints = {
    r_hip: point(0, 0), r_knee: point(0, 10), r_ankle: point(0, 20),
    l_hip: point(8, 0), l_knee: point(8, 10), l_ankle: point(8, 20),
  };
  const flat = { ratio: 1, sign: 0, source: 'measured' } as const;
  const read = (ratio: number) => {
    const depth = { r_thigh: { ...flat, ratio, sign: 1 as const }, r_shin: flat, l_thigh: flat, l_shin: flat };
    return drawOrderFromDepth([layersOf(joints, depth)], [joints], [depth], [0], map, new Map(), slots);
  };
  const good = read(0.5);
  expect(good.keys[0]?.offsets).toEqual([{ slot: '__proto__', offset: 1 }, { slot: 'constructor', offset: -1 }]);
  expect(good.gaps?.[0]).toMatchObject({ frames: 1, passed: 1, max: 17.32 });
  const far = { order: [], depth: { r_leg: 1e308, l_leg: 0 } };
  const wide = drawOrderFromDepth([far, far], [], [], [0, 1], map, new Map(), slots);
  expect(wide.gaps?.[0]).toMatchObject({ frames: 2, median: 1e308, max: 1e308 });
  const bad = read(1e-310);
  expect(bad.keys).toEqual([]);
  expect(bad.gaps?.[0]).toMatchObject({ frames: 0, passed: 0, median: null, max: null });
});

test('reduction resolves own chain and bone names even when both shadow the prototype', () => {
  for (const name of ['constructor', '__proto__']) {
    const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [
      { name, bones: [name], joints: ['r_hip', 'r_knee'] },
    ] }), 'map');
    expect(reduceTolerances(map, 2, {}, 'map')(name)).toBe(2);
    expect(reduceTolerances(map, 2, { [name]: 1 }, 'map')(name)).toBe(1);
  }
});

test('an in-frame midpoint cannot make an overflowing hip span readable', () => {
  const plate = new Plate(24, 24);
  const read = (y: number) => readPelvis(plate, { r_hip: point(8, -y), l_hip: point(16, y) }, 'silhouette');
  expect(read(0)).toMatchObject({ kind: 'no edge near the hips' });
  expect(read(1e20)).toMatchObject({ kind: 'hips outside the frame' });
  expect(read(1e308)).toMatchObject({ kind: 'hips outside the frame' });
  const hips = { r_hip: point(8, -1e308), l_hip: point(16, 1e308) };
  expect(readBelowCover(plate, hips)).toMatchObject({ reading: { kind: 'hips outside the frame' }, detail: null });
});

test('a usable median cannot mask an overflowing moments sample or depth ratio', () => {
  const p = new Problems();
  const read = (last: number) => depthRatios([NaN, 0.5, 0.5, last], 'arm', p);
  expect(read(2)).toEqual({ ref: [0.5, 2], ratio: [NaN, 1, 1, 4] });
  expect(p.any).toBe(false);
  for (const last of [Infinity, 1e308]) {
    expect(read(last)).toBeNull();
    expect(p.list.at(-1)?.code).toBe('MOMENTS_DEPTH');
    expect(p.list.at(-1)?.text).toMatch(/arm.*frame 3/);
  }
  expect(p.list).toHaveLength(2);
});
