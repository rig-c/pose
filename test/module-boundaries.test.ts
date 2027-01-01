import { expect, test } from 'bun:test';
import { bindingProblems, keyGroups, resolveGroups, type Layout } from '../src/layout.ts';
import { isLegSegment, legsOf, percentile } from '../src/legs-model.ts';
import { readMap, resolveMap, type RigSlots } from '../src/map.ts';
import type { FrameDepth, Joint } from '../src/pose.ts';
import { retarget } from '../src/retarget.ts';
import { restOf } from '../src/rigc.ts';

test('leg percentiles interpolate finite samples only and leave an empty reading unknown', () => {
  const samples = new Array<number>(7);
  samples[0] = 6;
  samples[2] = -2;
  samples[3] = NaN;
  samples[4] = Infinity;
  samples[6] = -Infinity;
  expect(percentile(samples, 0)).toBe(-2);
  expect(percentile(samples, 0.25)).toBe(0);
  expect(percentile(samples, 1)).toBe(6);
  expect(percentile([], 0.5)).toBeNaN();
  expect(percentile(samples.slice(3), 0.5)).toBeNaN();
});

test('leg segments stay on one side and each ankle needs one chain aimed along x', () => {
  expect(isLegSegment('r_hip', 'r_ankle')).toBe(true);
  expect(isLegSegment('l_knee', 'l_hip')).toBe(true);
  for (const joint of ['r_hip', 'l_knee', 'r_wrist', '', '__proto__', 'constructor']) {
    expect(isLegSegment('r_hip', joint)).toBe(false);
  }
  const right = { name: 'constructor', bones: ['__proto__'], joints: ['r_hip', 'r_ankle'] };
  const left = { name: '__proto__', bones: ['constructor'], joints: ['l_hip', 'l_ankle'] };
  const read = (...chains: object[]) => legsOf(readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains }), 'legs'), 'plant');
  const pair = read(right, left);
  if ('problems' in pair) throw new Error(pair.problems.join('\n'));
  expect(pair.legs.r.ankleBone).toBe('__proto__');
  expect(pair.legs.l.ankleBone).toBe('constructor');
  expect(read(right)).toMatchObject({ problems: [expect.stringContaining('ending at "l_ankle"')] });
  expect(read(right, left, { ...right, name: 'second', bones: ['other'] })).toMatchObject({
    problems: [expect.stringContaining('"constructor", "second"')],
  });
  expect(read(right, { ...left, aim: ['toe'] })).toMatchObject({ problems: [expect.stringContaining('aimed "toe"')] });
});

const point = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y], score: 1 });
const hips = [
  { name: 'right', bones: ['hip_r'], joints: ['r_hip', 'r_knee'], bend: 'free' },
  { name: 'left', bones: ['hip_l'], joints: ['l_hip', 'l_knee'], bend: 'free' },
];
const arm = { name: 'arm', bones: ['upper', 'fore'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'], bend: 'free' };

function armRest() {
  return restOf({
    spec: 'rigc-compiled/1', skin: 'all', referenceScale: 1,
    bones: [
      { name: 'root' }, { name: 'hip_r', parent: 'root', x: -2 }, { name: 'hip_l', parent: 'root', x: 2 },
      { name: 'upper', parent: 'root', y: 6, length: 5 }, { name: 'fore', parent: 'upper', x: 5, length: 5 },
    ],
    slots: [], skins: [], constraints: [], animations: [], spine: { sha256: '0'.repeat(64) }, pages: null, stated: null,
  });
}

test('a bound wrist uses the measured hip width and refuses a span without a usable unit', () => {
  const map = readMap(JSON.stringify({
    spec: 'rig-pose-map/1', chains: [...hips, arm],
    alternates: [{
      name: 'constructor', slots: { ['__proto__']: 'clasp' }, chains: ['arm'], place: 'by-hip', bind: [[0, 1]],
      pose: { r_shoulder: [0, -6], r_elbow: [4, -3], r_wrist: [0, 0], r_hip: [-2, 0], l_hip: [2, 0] },
    }],
  }), 'wrist map');
  const slots: RigSlots = new Map([['__proto__', { bone: 'fore', setup: 'base', attachments: new Set(['base', 'clasp']) }]]);
  const rest = armRest();
  resolveMap(map, rest, 'wrist map', slots);
  const place = (halfWidth: number) => {
    const times = [0, 1 / 24];
    const frames = times.map(() => ({
      r_hip: point(-halfWidth, 0), l_hip: point(halfWidth, 0),
      r_knee: point(-halfWidth, 4), l_knee: point(halfWidth, 4),
      r_shoulder: point(0, -6), r_elbow: point(4, -3), r_wrist: point(1, 0),
    }));
    return retarget(rest, map, frames, times, {
      minScore: 0.3, bends: 'refuse', bendTolerance: 0, flip: 'off', short: 'off',
      switchTolerance: 25, switchMin: 0, switchAt: 'first',
    }, slots);
  };
  const good = place(2);
  expect(good.shown.get('__proto__')).toEqual(['clasp', 'clasp']);
  expect(good.byHip).toHaveLength(1);
  expect(good.byHip[0]).toMatchObject({
    set: 'constructor', frames: [0, 1], hips: { rig: 4, reference: 4 },
    reference: [[0.25, 0], [0.25, 0]], after: [[0.25, 0], [0.25, 0]],
  });
  expect(() => place(0)).toThrow('PLACE_HIPS');
  // Both coordinates are finite, but subtracting them overflows.
  expect(() => place(Number.MAX_VALUE)).toThrow('PLACE_HIPS');
});

test('forearm layout reads prototype names literally and resets a chest swap across a missing segment', () => {
  const map = readMap(JSON.stringify({
    spec: 'rig-pose-map/1', chains: [arm],
    layout: [{ limb: 'constructor', parts: ['__proto__'], depth: 'r_forearm', against: 'trunk' }],
  }), 'arm map');
  const order = [{ name: '__proto__', bone: 'fore' }, { name: 'constructor', bone: 'root' }];
  const layout: Layout = {
    path: 'layout.json', sha256: '0'.repeat(64), setup: order.map(s => s.name),
    placements: [{ limb: 'constructor', parts: ['__proto__'], before: { part: 'chest' }, slots: ['__proto__'], target_slots: ['constructor'] }],
  };
  const rest = armRest();
  bindingProblems(layout, map.layout, 'rig.json', 'map.json').throwIfAny();
  const resolved = resolveGroups(layout, map.layout!, map, rest, order, []);
  resolved.problems.throwIfAny();
  const wrong = resolveGroups(layout, map.layout!, map, rest, [...order].reverse(), []);
  expect(() => wrong.problems.throwIfAny()).toThrow('LAYOUT_ADJACENCY');
  const near: FrameDepth = { r_forearm: { sign: 1, ratio: 0.8, source: 'measured' } };
  const far: FrameDepth = { r_forearm: { sign: -1, ratio: 0.8, source: 'measured' } };
  const times = [0, 1, 2, 3];
  const track = times.map(i => ({ r_elbow: point(0, 0), ...(i === 3 ? {} : { r_wrist: point(4, 0) }) }));
  const { groups, reading } = keyGroups({ keys: [], pairs: [], spans: [] }, resolved.groups, track, [far, near, {}, near], times, order);
  expect(groups[0]).toMatchObject({ depthPx: [-3, 3, null, null], frames: { front: 1, back: 1, unread: 2 } });
  expect(reading.keys.map(k => k.frame)).toEqual([1, 2]);
  expect(reading.keys[0]?.offsets).toEqual([{ slot: '__proto__', offset: 1 }, { slot: 'constructor', offset: -1 }]);
  expect(reading.keys[1]?.offsets).toBeUndefined();
  const tiny: FrameDepth = { r_forearm: { sign: 1, ratio: Number.MIN_VALUE, source: 'measured' } };
  const project = (depth: FrameDepth[]) => keyGroups({ keys: [], pairs: [], spans: [] }, resolved.groups, track, depth, times, order);
  expect(() => project([near, tiny, far, near])).toThrow(/POSE_DEPTH.*frame 1.*depth Infinity/);
  expect(() => project([tiny, tiny, near, near])).toThrow(/POSE_DEPTH.*tie threshold of Infinity/);
});
