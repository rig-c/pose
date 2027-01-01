import { expect, test } from 'bun:test';
import {
  depthLine, depthSourceOf, deriveDepth, facingOf, forwardShinFrames, layersOf, limbJointDepths, segmentDepth,
} from '../src/depth.ts';
import { drawOrderFromDepth } from '../src/draworder.ts';
import { readMap, type RestBone } from '../src/map.ts';
import type { FrameDepth, Joint } from '../src/pose.ts';
import { prepareInput } from '../src/retarget-input.ts';
import type { LegMeasurements } from '../src/retarget-legs.ts';
import { coupleNod, readNod } from '../src/retarget-nod.ts';
import { directTargets } from '../src/retarget-targets.ts';
import { poseWorld } from '../src/retarget-world.ts';
import { selectSwitches } from '../src/switch.ts';

const point = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });
const thigh = (length: number) => ({ r_hip: point(0, 0), r_knee: point(length, 0) });
const leg = { ...thigh(4), r_ankle: point(4, 4) };
const lean = { ratio: 0.8, sign: 1, source: 'derived' } as const;
const front = { r_shoulder: point(-2, 0), l_shoulder: point(2, 0), neck: point(0, 0), r_hip: point(-1, 5), l_hip: point(1, 5) };

test('a bad drawn length cannot vanish from the depth percentile', () => {
  expect(deriveDepth([thigh(0), thigh(0)]).rest.thigh).toBeNull();
  expect(deriveDepth([thigh(2), thigh(2)]).frames[1]?.r_thigh?.ratio).toBe(1);
  for (const j of [thigh(NaN), { r_hip: point(-1e308, 0), r_knee: point(1e308, 0) }]) {
    expect(() => deriveDepth([thigh(2), j])).toThrow(/POSE_DEPTH:.*frame 1.*r_thigh.*finite/);
  }
});

test('a finite outlier beyond the 95th percentile must yield a finite ratio', () => {
  const read = (length: number) => deriveDepth([...Array.from({ length: 20 }, () => thigh(0.5)), thigh(length)]);
  expect(read(4).frames[20]?.r_thigh?.ratio).toBe(8);
  expect(() => read(1e308)).toThrow(/POSE_DEPTH:.*frame 20.*r_thigh.*ratio/);
});

test('empty tracks and empty joint sets are distinct from missing frame slots', () => {
  expect(deriveDepth([]).frames).toEqual([]);
  expect(deriveDepth([{}]).frames).toEqual([{}]);
  expect(depthSourceOf([{}])).toBeNull();
  expect(forwardShinFrames([{}], [{}])).toEqual([]);
  const hole = new Array<{ depth?: FrameDepth; neck?: Joint }>(1);
  expect(() => deriveDepth(hole)).toThrow(/POSE_DEPTH:.*frame 0/);
  expect(() => forwardShinFrames(hole, [{}])).toThrow(/POSE_DEPTH:.*frame 0/);
  expect(() => depthSourceOf(hole)).toThrow(/POSE_DEPTH:.*frame 0/);
  expect(() => depthLine(new Array(1), [{}], null)).toThrow(/POSE_DEPTH:.*frame 0/);
});

test('only own joints and named segments supply facing, provenance, reclean and layers', () => {
  const depth = { r_thigh: lean, r_shin: lean };
  expect(facingOf(front)).toBe(1);
  expect(facingOf(Object.create(front))).toBe(0);
  expect(deriveDepth([Object.create(leg)]).frames).toEqual([{}]);
  expect(layersOf(leg, depth).order).toEqual([['r_leg']]);
  expect(layersOf(leg, Object.create(depth)).order).toEqual([]);
  expect(forwardShinFrames([front], [{ depth }])).toEqual([0]);
  expect(forwardShinFrames([front], [{ depth: Object.create(depth) }])).toEqual([]);
  expect(depthSourceOf([Object.create({ depth })])).toBeNull();
  const extra = { ['__proto__']: lean, constructor: lean };
  expect(depthSourceOf([{ depth: extra as FrameDepth }])).toBeNull();
  expect(depthSourceOf([{ depth: { ...extra, r_shin: { ...lean, source: 'measured' } } }])).toBe('measured');
});

test('an overflowing midpoint cannot turn a facing trunk side-on', () => {
  expect(facingOf({ ...front, neck: point(0, 5) })).toBe(0);
  expect(facingOf({ ...front, neck: point(0, 1e308), r_hip: point(-1, 1e308), l_hip: point(1, 1e308) })).toBe(0);
  expect(facingOf({ ...front, r_hip: point(-2e307, 1e308), l_hip: point(2e307, 1e308) })).toBe(1);
});

test('unreadable measured depth is not a layer, and a bad shin preserves the knee', () => {
  for (const ratio of [0, 1, 1.1]) expect(segmentDepth({ ...lean, ratio }, 4)).toBe(0);
  const far = { ...lean, source: 'measured' as const, ratio: 1e-310 };
  expect(layersOf(leg, { r_thigh: far, r_shin: lean })).toEqual({ order: [], depth: {} });
  const partial = limbJointDepths(leg, { r_thigh: lean, r_shin: far }, 'r_leg');
  expect(partial?.mid).toBeCloseTo(3);
  expect(partial?.end).toBeNull();
  const huge = { ...thigh(1.2e308), r_ankle: point(1.2e308, 1) };
  expect(layersOf(huge, { r_thigh: lean, r_shin: lean }).depth.r_leg! / 1e307).toBeCloseTo(9);
});

function setup(head = 'head', parent: Partial<RestBone> = {}) {
  const bone = (name: string, fields: Partial<RestBone>): RestBone => ({
    name, parent: null, active: true, worldX: 0, worldY: 0, a: 1, b: 0, c: 0, d: 1,
    rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 2, ...fields,
  });
  const rest = new Map([['neck', bone('neck', parent)], [head, bone(head, { parent: 'neck', worldY: 50 })]]);
  const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [
    { name: 'eyes', bones: [head], joints: ['r_eye', 'l_eye'], aim: [`${head}>${head}:tip`] },
  ] }), 'nod');
  const frames = [0, -2].map(y => ({ r_eye: point(0, y), l_eye: point(2, y), neck: point(1, 5) }));
  const input = prepareInput(rest, map, frames, [0, 0.1], {
    minScore: 0.3, short: 'off', flip: 'off', bends: 'refuse', bendTolerance: 5, switchTolerance: 30, switchMin: 0, switchAt: 'first',
  }, new Map(), new Map());
  const direct = directTargets(input);
  const world = poseWorld(input, direct);
  const sw = selectSwitches(map, direct.targets, input.keyTimes, 0.1, input.slots, input.opts);
  const measurements = { scales: new Map<string, number[]>(), inPlace: false, poseScale: null } as LegMeasurements;
  const read = () => readNod(input, world, measurements, sw);
  return { input, direct, world, sw, measurements, read };
}

test('nod keys need an invertible parent and finite local values at writer precision', () => {
  expect(setup('head', { d: 2 }).read().headNodTrack?.keys[1]?.v).toEqual([0, 0.5]);
  for (const d of [0, NaN, 1e-307]) expect(() => setup('head', { d }).read()).toThrow(/POSE_LANDS:.*head.*frame .*neck/);
});

test('only a missing camera track permits unit scale, and a sparse eye is not a hold', () => {
  const { measurements, read, input } = setup();
  expect(read().headNodReading?.rawY).toEqual([0, 2]);
  measurements.poseScale = [1, 2];
  expect(read().headNodReading?.clampedY).toEqual([0, 1]);
  for (const scale of [[1, 0], [1, Infinity], [1, Number.MIN_VALUE], [1]]) {
    measurements.poseScale = scale;
    expect(read).toThrow(/POSE_SCALE:.*head.*frame 1/);
  }
  measurements.poseScale = null;
  input.series.set('l_eye', [[2, 0]]);
  expect(read).toThrow(/POSE_LANDS:.*head.*frame 1.*l_eye/);
});

test('clamping must not hide overflow in the raw signal or a nonfinite key time', () => {
  const { input, read } = setup();
  input.scale = { factor: 1, pose: 1, rig: 1 };
  expect(read().headNodReading?.residual).toEqual([0, 1]);
  input.scale.factor = 1e308;
  expect(read).toThrow(/POSE_LANDS:.*head.*frame 1.*raw/);
  input.scale.factor = 1;
  input.keyTimes[1] = Infinity;
  expect(read).toThrow(/POSE_TIME:.*head.*frame 1/);
});

test('own head ranges constrain the coupled angle, inherited ones do not', () => {
  for (const name of ['__proto__', 'constructor']) {
    for (const own of [true, false]) {
      const { input, direct, world, sw, read } = setup(name);
      const range = { [name]: [-1, 1] as [number, number] };
      input.map.chains[0]!.range = own ? range : Object.create(range);
      const alternates = { sw, rawTargets: new Map<string, number[]>(), covered: new Map(), range: [] };
      expect(coupleNod(input, direct, world, alternates, read())).toEqual([0, 1]);
      expect(direct.targets.get(name)?.[1]).toBeCloseTo(own ? 1 : 1.6);
    }
  }
});

test('a missing neck and an opted-out chain remain skips, not numeric errors', () => {
  const { input, read } = setup();
  input.heldOf = () => ({ never: 'missing' });
  expect(read().nodSkipped?.why).toBe('neck is good on no frame');
  input.map.chains[0]!.nod = false;
  expect(read().nodSkipped?.why).toContain('"nod": false');
});

test('a keyed eye chain requires actual samples, even when a sparse left eye is masked by scale', () => {
  const { input, read } = setup();
  input.scale = { factor: 1, pose: 1, rig: 1 };
  input.series.set('l_eye', new Array(2));
  expect(read).toThrow(/POSE_LANDS:.*head.*frame 0.*l_eye/);
});

test('an active eye chain cannot use empty or nonfinite times to pick a baseline', () => {
  const { input, read } = setup();
  input.keyTimes[1] = Infinity;
  expect(read).toThrow(/POSE_TIME:.*head.*frame 1/);
  input.n = 0;
  expect(read).toThrow(/POSE_FRAMES:.*head/);
});

test('eye midpoints and an even eye-distance median stay finite when only the sum overflows', () => {
  const { input, read } = setup();
  input.series.set('r_eye', [[0, 1e308], [0, 1e308]]);
  input.series.set('l_eye', [[1e308, 1e308], [1e308, 1e308]]);
  input.series.set('neck', [[0, 1e308], [0, 5e307]]);
  expect(read().headNodReading?.rawY[1]).toBeCloseTo(-1);
});

test('only finite reference and setup lengths can supply a nod scale or clamp', () => {
  const { input, read } = setup();
  input.scale = { factor: Infinity, pose: 1, rig: 1 };
  expect(read).toThrow(/POSE_SCALE:.*head.*Infinity/);
  expect(() => setup('head', { worldY: Infinity }).read()).toThrow(/POSE_LANDS:.*head.*neck.*Infinity/);
});

test('overflowed segment sums and malformed ratios cannot become flat or ordered limbs', () => {
  const huge = { ...thigh(1.2e308), r_ankle: point(0, 0) };
  expect(limbJointDepths(huge, { r_thigh: lean, r_shin: lean }, 'r_leg')?.end).toBeNull();
  for (const ratio of [NaN, -1, Infinity]) {
    expect(layersOf(leg, { r_thigh: { ...lean, ratio }, r_shin: lean }).order).toEqual([]);
  }
});

test('coupled angles must remain finite when the target track has a gap', () => {
  const { input, direct, world, sw, read } = setup();
  const alternates = { sw, rawTargets: new Map<string, number[]>(), covered: new Map(), range: [] };
  direct.targets.set('head', [0]);
  expect(() => coupleNod(input, direct, world, alternates, read())).toThrow(/POSE_LANDS:.*head.*frame 1/);
});

test('a measured leg with unreadable depth cannot drive a swap or enter gap statistics', () => {
  const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [
    { name: 'right', bones: ['r'], joints: ['r_hip', 'r_knee'] },
    { name: 'left', bones: ['l'], joints: ['l_hip', 'l_knee'] },
  ] }), 'legs');
  const slots = [{ name: '__proto__', bone: 'r' }, { name: 'constructor', bone: 'l' }];
  const joints = { ...leg, l_hip: point(10, 0), l_knee: point(14, 0), l_ankle: point(14, 4) };
  const flat = { source: 'measured', sign: 0, ratio: 1 } as const;
  const read = (ratio: number) => {
    const depth: FrameDepth = { r_thigh: { ...flat, ratio, sign: 1 }, r_shin: flat, l_thigh: flat, l_shin: flat };
    return drawOrderFromDepth([layersOf(joints, depth)], [joints], [depth], [0], map, new Map(), slots);
  };
  expect(read(0.5).gaps?.[0]).toMatchObject({ frames: 1, passed: 1 });
  expect(read(1e-310).keys).toEqual([]);
  expect(read(1e-310).gaps?.[0]).toMatchObject({ frames: 0, passed: 0, median: null, max: null });
});

test('the same nod uses a cut, wrapped or frame-zero baseline according to the clip', () => {
  const { input, measurements, read } = setup();
  input.n = 3;
  input.keyTimes = [0, 0.5, 1];
  input.series.set('r_eye', [[0, 0], [0, -3], [0, -6]]);
  input.series.set('l_eye', [[2, 0], [2, -3], [2, -6]]);
  input.series.set('neck', [[1, 5], [1, 5], [1, 5]]);
  expect(read().headNodReading).toMatchObject({ window: 'cut', rawY: [-2.25, 0, 2.25] });
  input.opts.loop = true;
  expect(read().headNodReading).toMatchObject({ window: 'wrapped', rawY: [-3, 0, 3] });
  measurements.inPlace = true;
  expect(read().headNodReading).toMatchObject({ window: 'in-place', clampedY: [0, 3, 6] });
});

test('an inherited nod switch cannot disable an eye chain', () => {
  const { input, read } = setup();
  input.map.chains[0] = Object.assign(Object.create({ nod: false }), input.map.chains[0]);
  expect(read().headNodReading?.keyed).toBe(true);
});

test('a nonfinite shoulder cannot supply a facing or trigger a reclean from inherited depth fields', () => {
  const bad = { ...front, l_shoulder: point(Infinity, 0) };
  expect(facingOf(bad)).toBe(0);
  expect(() => deriveDepth([bad])).toThrow(/POSE_DEPTH:.*frame 0.*l_shoulder.*finite/);
  const inherited = { depth: { r_shin: Object.create(lean) } };
  expect(forwardShinFrames([front], [inherited])).toEqual([]);
});

test('reclean checks require the same number of joint and depth frames', () => {
  expect(forwardShinFrames([], [])).toEqual([]);
  expect(() => forwardShinFrames([], [{ depth: { r_shin: lean } }])).toThrow(/POSE_DEPTH:.*joint track.*0.*1/);
  expect(() => forwardShinFrames([front], [])).toThrow(/POSE_DEPTH:.*joint track.*1.*0/);
});

test('the depth report counts exactly one layer record per frame', () => {
  expect(depthLine([], [], null)).toContain('0 of 0 frame(s)');
  expect(() => depthLine([], [{}], null)).toThrow(/POSE_DEPTH:.*layers.*0.*1/);
  expect(() => depthLine([layersOf({}, {})], [], null)).toThrow(/POSE_DEPTH:.*layers.*1.*0/);
});

for (const name of ['__proto__', 'constructor', 'tail']) {
  test(`unknown limb "${name}" is refused by name before segment lookup`, () => {
    expect(() => limbJointDepths(leg, {}, name as Parameters<typeof limbJointDepths>[2])).toThrow(new RegExp(`POSE_DEPTH:.*"${name}"`));
  });
}

for (const [label, sample] of [['null', null], ['inherited', Object.setPrototypeOf(new Array(2), [2, 0])]] as const) {
  test(`held nod coordinates reject an eye sample that is ${label}`, () => {
    const { input, read } = setup();
    input.series.set('l_eye', [[2, 0], sample as unknown as [number, number]]);
    expect(read).toThrow(/POSE_LANDS:.*head.*frame 1.*l_eye/);
  });
}
