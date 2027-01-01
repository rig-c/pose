import { expect, test } from 'bun:test';
import { bindingProblems, keyGroups, resolveGroups, type Layout } from '../src/layout.ts';
import { readMap, resolveMap, type RigSlots } from '../src/map.ts';
import { CLEAN_SPEC, POSE_SPACE, personTrack, readPoseSequence } from '../src/pose.ts';
import { retarget } from '../src/retarget.ts';
import { restOf } from '../src/rigc.ts';

const arm = { name: 'arm', bones: ['upper', 'fore'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'], bend: 'free' };
const point = (x: number, y: number) => ({ state: 'observed', at: [x, y], score: 1 });

function sequence(frames: object[]) {
  const seq = readPoseSequence(JSON.stringify({
    spec: 'rig-pose-sequence/1.2', space: POSE_SPACE, width: 64, height: 64, source: 'synthetic', frames,
    cleaned: {
      spec: CLEAN_SPEC, params: { loop: false, legs: 1, rest: 1 },
      spikes: { found: [], untested: frames.map((_, i) => i) }, jitter: { before: null, after: null },
    },
  }), 'sequence');
  return { track: personTrack(seq, undefined, 'sequence'), times: seq.frames.map(f => f.t), depth: seq.frames.map(f => f.depth) };
}

function setup(elbowX: number) {
  return restOf({
    spec: 'rigc-compiled/1', skin: 'all', referenceScale: 1,
    bones: [
      { name: 'root' }, { name: 'hip_r', parent: 'root', x: -2 }, { name: 'hip_l', parent: 'root', x: 2 },
      { name: 'upper', parent: 'root', y: 6, length: 5 }, { name: 'fore', parent: 'upper', x: elbowX, length: 5 },
    ],
    slots: [], skins: [], constraints: [], animations: [], spine: { sha256: '0'.repeat(64) }, pages: null, stated: null,
  });
}

function place(halfWidth: number, wristX: number, elbowX = 5) {
  const map = readMap(JSON.stringify({
    spec: 'rig-pose-map/1',
    chains: [
      { name: 'right', bones: ['hip_r'], joints: ['r_hip', 'r_knee'], bend: 'free' },
      { name: 'left', bones: ['hip_l'], joints: ['l_hip', 'l_knee'], bend: 'free' },
      arm,
    ],
    alternates: [{
      name: 'constructor', slots: { ['__proto__']: 'clasp' }, chains: ['arm'], place: 'by-hip', bind: [[0, 1]],
      pose: { r_shoulder: [0, -6], r_elbow: [4, -3], r_wrist: [0, 0], r_hip: [-2, 0], l_hip: [2, 0] },
    }],
  }), 'map');
  const slots: RigSlots = new Map([['__proto__', { bone: 'fore', setup: 'base', attachments: new Set(['base', 'clasp']) }]]);
  const rest = setup(elbowX);
  resolveMap(map, rest, 'map', slots);
  const { track, times } = sequence([0, 1 / 24].map((t, i) => ({
    t, people: [{ id: 'a', joints: {
      r_hip: point(-halfWidth, 0), l_hip: point(halfWidth, 0),
      r_knee: point(-halfWidth, 4), l_knee: point(halfWidth, 4),
      r_shoulder: point(0, -6), r_elbow: point(4, -3), r_wrist: point(i === 0 ? -1 : wristX, 0),
    } }],
  })));
  return retarget(rest, map, track, times, {
    minScore: 0.3, bends: 'refuse', bendTolerance: 0, flip: 'off', short: 'off',
    switchTolerance: 25, switchMin: 0, switchAt: 'first',
  }, slots);
}

test('a finite hip width must stay finite when rounded for the wrist report', () => {
  const control = place(5e299, -1);
  expect(control.shown.get('__proto__')).toEqual(['clasp', 'clasp']);
  expect(control.byHip[0]?.set).toBe('constructor');
  expect(control.byHip[0]!.hips.reference / 1e300).toBeCloseTo(1, 12);
  // Width and even-sample median are finite. Only the six-place writer overflows.
  expect(() => place(5e303, -1)).toThrow(/PLACE_HIPS:.*constructor.*finite/);
});

test('a bound wrist names the frame if its scaled target or rounded offset overflows', () => {
  expect(place(1, -1).byHip[0]?.reference).toEqual([[-0.5, 0], [-0.5, 0]]);
  // Rig width 4, reference width 2. Overflow the target, the rounded offset, then only the rounded reach.
  for (const x of [-Number.MAX_VALUE, -1e304, -1e302]) {
    expect(() => place(1, x)).toThrow(/PLACE_CHAIN:.*arm.*frame 1.*finite/);
  }
});

test('the upper link is measured between origins even with a positive declared bone length', () => {
  expect(place(2, -1).byHip[0]?.reach.max).toBe(10);
  expect(() => place(2, -1, 0)).toThrow(/PLACE_CHAIN:.*upper.*fore.*0/);
});

test('a flat frame cannot hide an overflowing rest sample behind a finite forearm median', () => {
  const map = readMap(JSON.stringify({
    spec: 'rig-pose-map/1', chains: [arm],
    layout: [{ limb: '__proto__', parts: ['constructor'], depth: 'r_forearm', against: 'trunk' }],
  }), 'map');
  const order = [{ name: 'constructor', bone: 'fore' }, { name: '__proto__', bone: 'root' }];
  const layout: Layout = {
    path: 'layout.json', sha256: '0'.repeat(64), setup: order.map(s => s.name),
    placements: [{ limb: '__proto__', parts: ['constructor'], before: { part: 'chest' }, slots: ['constructor'], target_slots: ['__proto__'] }],
  };
  bindingProblems(layout, map.layout, 'rig.json', 'map.json').throwIfAny();
  const resolved = resolveGroups(layout, map.layout!, map, setup(5), order, []);
  resolved.problems.throwIfAny();
  const project = (ratio: number) => {
    const { track, times, depth } = sequence([-1, 0, 1].map((sign, i) => ({
      t: i / 24, people: [{ id: 'a', joints: { r_shoulder: point(-1, -1), r_elbow: point(0, 0), r_wrist: point(4, 0) } }],
      depth: { r_forearm: { sign, ratio: i === 1 ? ratio : 0.8, source: 'measured' } },
    })));
    return keyGroups({ keys: [], pairs: [], spans: [] }, resolved.groups, track, depth, times, order);
  };
  const control = project(1);
  expect(control.groups[0]).toMatchObject({ tie: 1.56, depthPx: [-3, 0, 3] });
  expect(control.reading.keys[0]?.offsets).toEqual([{ slot: 'constructor', offset: 1 }, { slot: '__proto__', offset: -1 }]);
  expect(() => project(Number.MIN_VALUE)).toThrow(/POSE_DEPTH:.*frame 1.*r_forearm.*finite/);
});
