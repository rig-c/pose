import { expect, test } from 'bun:test';
import { legScaleOf, posePath } from '../src/legs.ts';
import { readMap, type AlternateSet, type JointMap, type Rest, type RigSlots } from '../src/map.ts';
import { artShows, keyDrawnProblems, measureArt, selectSwitches } from '../src/switch.ts';

for (const name of ['constructor', '__proto__']) {
  test(`leg path resolves an own ${name} once and names missing or repeated bones`, () => {
    const rest: Rest = new Map([[name, {
      name, parent: null, active: true, a: 1, b: 0, c: 0, d: 1, worldX: 0, worldY: 0,
      rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 3,
    }]]);
    const pose = (path: string[]) => posePath(rest, path, () => null, () => null);
    const result = pose([name]);
    if (typeof result === 'string') throw new Error(result);
    expect(result.m.get(name)).toEqual([1, 0, 0, 1]);
    expect(pose([name, name])).toBe(`bone "${name}" occurs twice on the leg path; each bone must occur once`);
    expect(pose(['missing'])).toBe('bone "missing" is on the leg path but missing from the rest pose');
  });

  test(`switch ignores inherited ${name} limits and records its own art turn`, () => {
    const set: AlternateSet = {
      name, slots: { [name]: 'alternate' }, hides: [], chains: ['arm'],
      pose: { r_shoulder: [0, 0], r_wrist: [10, 0] }, drawn: { [name]: 90 },
      offsets: {}, turn: {}, frames: null, place: null,
    };
    const map: JointMap = {
      translate: null, alternates: [set],
      chains: [{ name: 'arm', bones: [name], joints: ['r_shoulder', 'r_wrist'], aim: ['x'], bend: 'free', reach: false, range: { [name]: [-5, 5] } }],
    };
    const targets = new Map([[name, [0, 0]]]);
    expect(artShows(set, targets, 0, 25, undefined, map)).toBe(false);
    expect(keyDrawnProblems(map, 25)[0]).toContain(`bone "${name}"`);
    set.drawn[name] = 10;
    expect(keyDrawnProblems(map, 25)).toEqual([]);
    const slots: RigSlots = new Map([[name, { setup: null, attachments: new Set(['alternate']), bone: name }]]);
    const sw = selectSwitches(map, targets, [0, 1], 2, slots, { switchTolerance: 25, switchMin: 0.1, switchAt: 'first' });
    expect(sw.shown.get(name)).toEqual(['alternate', 'alternate']);
    const ranges = measureArt(sw.switches, map, targets, i => i + 1, [0, 1], 0);
    expect(ranges[0]).toMatchObject({ bone: name, maxOverflow: 5, clamped: false });
    expect(JSON.parse(JSON.stringify(sw.switches[0]!.artTurn))).toEqual({ [name]: { max: 10, median: 10 } });
    set.turn = { [name]: [-2, 2] };
    expect(measureArt(sw.switches, map, targets, i => i + 1, [0, 1], 0)[0]).toMatchObject({ maxOverflow: 8, clamped: true });
  });
}

test('leg scale needs finite segment readings and a positive reference, allowing an end-on frame', () => {
  expect(legScaleOf([0, 1], [0.5, 1], 1).scale).toEqual([0.5, 1]);
  expect(() => legScaleOf([], [0.5, 1])).toThrow('LEGS_MAP: segment has 0 frames');
  expect(() => legScaleOf([0], [0.5, 1])).toThrow('LEGS_MAP: segment has straight length 0px');
  for (const bad of [NaN, Infinity, -Infinity, -1]) {
    expect(() => legScaleOf([1, bad], [0.5, 1], 1)).toThrow(`LEGS_MAP: segment has length ${bad}px on frame 1`);
  }
});

test('switch reader rejects duplicate sets, missing joints and coincident key points', () => {
  const set = { name: 'lift', slots: { sleeve: 'up' }, chains: ['arm'], pose: { r_shoulder: [0, 0], r_wrist: [1, 0] }, drawn: { sleeve: 0 } };
  const read = (...alternates: unknown[]) => readMap(JSON.stringify({
    spec: 'rig-pose-map/1', chains: [{ name: 'arm', bones: ['sleeve'], joints: ['r_shoulder', 'r_wrist'], bend: 'free' }], alternates,
  }), 'map.json');
  const a = read(set).alternates[0]!;
  expect(() => read(set, set)).toThrow(/MAP_ALT_NAME: .*"lift" names two sets/);
  expect(() => read({ ...set, pose: { r_shoulder: [0, 0] } })).toThrow(/MAP_ALT_JOINT: .*no "r_wrist"/);
  expect(() => read({ ...set, pose: { ...set.pose, r_wrist: [0, 0] } })).toThrow(/MAP_ALT_POSE: .*same point/);
  expect(artShows(a, new Map([['sleeve', [0]]]), 0, 25)).toBe(true);
  expect(artShows(a, new Map(), 0, 25)).toBe(false);
  for (const values of [[], [NaN], [Infinity], [-Infinity]]) {
    expect(artShows(a, new Map([['sleeve', values]]), 0, 25)).toBe(false);
  }
});
