import { expect, test } from 'bun:test';
import { closeLoop, figureScaleOf, legScaleOf, plantHip, posePath, stanceRangeOf, supportsOf, type Feet } from '../src/legs.ts';
import { readMap, type AlternateSet, type JointMap, type Rest, type RigSlots } from '../src/map.ts';
import { artShows, clampArt, keyDrawnProblems, measureArt, selectSwitches } from '../src/switch.ts';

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

type Point = [number, number];
const zero = (): Point => [0, 0];
const both = (row: Point[]) => ({ r: row, l: row });

test('support requires a time for each frame before measuring the rolling floor', () => {
  const read = (times: number[]) => supportsOf(both([[0, 1], [0, 1]]), both([zero(), zero()]), times, () => 1);
  expect(read([0, 1]).support).toEqual(['r', 'r']);
  const sparse = [0, 1];
  delete sparse[1];
  for (const times of [[0], sparse, [0, Infinity]]) expect(() => read(times)).toThrow(/POSE_TIME: .*frame 1/);
});

test('support refuses overflow of the mid-hip even with finite leg lengths', () => {
  const read = (y: number) => supportsOf(both([[1, y], [1, y]]), both([[0, y], [0, y]]), [0, 1], () => 1);
  expect(read(10).signal?.hipStep).toBe(0);
  expect(() => read(1e308)).toThrow(/LEGS_MAP: .*mid.hip.*frame 0/);
});

test('an end-on leg keeps its stance bound but a missing or overflowing length has no bound', () => {
  const read = (a: Point[]) => stanceRangeOf(both(a), both([[1e308, 0], zero()]));
  expect(read([[1e308, 0], [1, 0]]).r[0]).toBe(0);
  const sparse = [zero(), zero()];
  delete sparse[0];
  for (const a of [sparse, [[-1e308, 0], zero()] as Point[]]) expect(() => read(a)).toThrow(/LEGS_MAP: .*side "r".*frame 0/);
});

test('leg scale refuses non-finite limits', () => {
  expect(legScaleOf([1], [1, 1]).scale).toEqual([1]);
  expect(() => legScaleOf([1], [NaN, 1])).toThrow(/LEGS_MAP: .*limits/);
});

test('figure scale refuses non-finite inputs and projection overflow', () => {
  expect(figureScaleOf([2, 2])).toEqual([1, 1]);
  expect(() => figureScaleOf([2, Infinity])).toThrow(/LEGS_MAP: .*figure.*frame 1/);
});

test('a nested plant cannot clear the ankle track between the picture and floor passes', () => {
  const feet: Feet = {
    legLength: { r: 1, l: 1 }, support: ['r', null], supports: [{ side: 'r', frames: [0, 0] }],
    tracked: [{ side: 'r', frames: [1, 1] }], changes: [], jumps: [], steps: [],
  };
  const place = (nested: boolean) => plantHip(feet, () => {
    if (nested) plantHip(feet, zero, zero, zero());
    return zero();
  }, zero, zero(), undefined, undefined, i => i * 2).hip;
  expect(place(false)).toEqual([[0, 0], [2, 0]]);
  expect(place(true)).toEqual(place(false));
});

test('a hole in support is not a flight', () => {
  const feet: Feet = { legLength: { r: 1, l: 1 }, support: [null, null], supports: [], changes: [], jumps: [], steps: [] };
  const place = (x: number) => plantHip(feet, zero, i => [i * x, 0], [x, 0]).hip;
  expect(place(3)).toEqual([[3, 0], [6, 0]]);
  delete feet.support[1];
  expect(() => place(3)).toThrow(/LEGS_MAP: .*support.*frame 1/);
});

test('loop closure refuses overflowing drift before mutating the hip', () => {
  const hip: Point[] = [[-1e308, 0], [1e308, 0]];
  expect(closeLoop([zero(), [2, 1]])).toEqual({ frames: 2, drift: 2 });
  expect(() => closeLoop(hip)).toThrow(/LEGS_MAP: .*drift/);
  expect(hip).toEqual([[-1e308, 0], [1e308, 0]]);
});

function drawing() {
  const set: AlternateSet = {
    name: 'lift', slots: { constructor: 'up' }, hides: [], chains: ['arm'],
    pose: { r_shoulder: [0, 0], r_wrist: [10, 0] }, drawn: { ['__proto__']: 0 },
    offsets: {}, turn: { ['__proto__']: [-5, 5] }, frames: null, place: null,
  };
  const map: JointMap = {
    translate: null, alternates: [set],
    chains: [{ name: 'arm', bones: ['__proto__'], joints: ['r_shoulder', 'r_wrist'], aim: ['x'], bend: 'free', reach: false, range: {} }],
  };
  const slots: RigSlots = new Map([['constructor', { setup: null, attachments: new Set(['up']), bone: '__proto__' }]]);
  const select = (values: number[], times = [0, 1], duration = 2) =>
    selectSwitches(map, new Map([['__proto__', values]]), times, duration, slots, { switchTolerance: 25, switchMin: 0, switchAt: 'first' });
  return { map, set, select };
}

test('a switch needs a finite target on each frame even for a bound drawing', () => {
  const { set, select } = drawing();
  set.bind = { cycle: null, at: [[0, 1]] };
  expect(select([0, 90]).switches[0]?.distance).toEqual({ max: 90, median: 45 });
  const sparse = [0, 1];
  delete sparse[1];
  for (const values of [sparse, [0], [0, NaN], [0, Infinity]]) {
    expect(() => select(values)).toThrow(/POSE_.*: .*lift.*__proto__.*frame 1/);
  }
});

test('an empty switch has no spans and an invalid clock cannot emit a key', () => {
  const { select } = drawing();
  expect(select([], [], 0).switches).toEqual([]);
  expect(select([90, 0]).slotTracks[0]?.keys).toEqual([{ t: 0.5, v: 'up' }]);
  const sparse = [0, 1];
  delete sparse[1];
  for (const times of [sparse, [0, Infinity], [0, 1e308]]) {
    expect(() => select([90, 0], times, 1e308)).toThrow(/POSE_TIME: .*frame 1/);
  }
  expect(() => select([0, 0], [0, 1], 1e308)).toThrow(/POSE_TIME: .*duration/);
});

test('an overflowing key skeleton cannot silently turn a diagonal horizontal', () => {
  const { set, select } = drawing();
  expect(select([0, 0]).distances.get('lift')).toEqual([0, 0]);
  set.pose = { r_shoulder: [-1e308, 0], r_wrist: [1e308, 1e308] };
  expect(() => select([0, 0])).toThrow(/MAP_ALT_POSE: .*lift.*r_shoulder.*r_wrist/);
});

test('turn clamping needs an own drawn angle', () => {
  const { map, set, select } = drawing();
  const spans = select([0, 0]).switches;
  const clamp = (angle: number) => {
    const values = [angle, angle];
    clampArt(spans, map, new Map([['__proto__', values]]));
    return values;
  };
  expect(clamp(20)).toEqual([5, 5]);
  set.drawn = {};
  expect(() => clamp(20)).toThrow(/MAP_ALT_TURN: .*lift.*__proto__/);
});

test('the figure projection must stay finite even on a frozen span', () => {
  const project = (x: number) => figureScaleOf(Array<number>(6).fill(x));
  expect(project(100)).toEqual(Array<number>(6).fill(1));
  expect(() => project(1e308)).toThrow(/LEGS_MAP: .*figure.*frame 0/);
});

test('hip travel must stay finite even without a floor', () => {
  const feet: Feet = { legLength: { r: 1, l: 1 }, support: [null, null], supports: [], changes: [], jumps: [], steps: [] };
  const place = (x: number) => plantHip(feet, zero, i => [i * x, 0], [x, 0]).hip;
  expect(place(3)).toEqual([[3, 0], [6, 0]]);
  expect(() => place(1e308)).toThrow(/LEGS_MAP: .*hip.*frame 1/);
});

test('turn clamping refuses an overflowing angular difference', () => {
  const { map, set, select } = drawing();
  const spans = select([0, 0]).switches;
  const clamp = (angle: number) => clampArt(spans, map, new Map([['__proto__', [angle, angle]]]));
  set.drawn = { ['__proto__']: -1e308 };
  expect(() => clamp(0)).not.toThrow();
  expect(() => clamp(1e308)).toThrow(/MAP_ALT_TURN: .*lift.*__proto__.*frame 0/);
});

test('an emitted offset requires both coordinates even on a single-frame span', () => {
  const { set, select } = drawing();
  set.offsets = { ['__proto__']: [1, 2] };
  expect(select([0], [0]).offsetTracks[0]?.keys).toEqual([{ t: 0, v: [1, 2] }]);
  const offset: number[] = set.offsets['__proto__']!;
  delete offset[1];
  expect(() => select([0], [0])).toThrow(/MAP_ALT_OFFSET: .*lift.*__proto__.*frame 0/);
});

test('support needs a finite mean even when both median leg lengths are finite', () => {
  const read = (length: number) => supportsOf(both([[length, 0], [length, 0]]), both([zero(), zero()]), [0, 1], () => 1);
  expect(read(1e307).legLength).toEqual({ r: 1e307, l: 1e307 });
  expect(() => read(1e308)).toThrow(/LEGS_MAP: .*mean.*Infinity.*1e\+308.*1e\+308/);
});

function crossing(ys: number[]) {
  const points = (x: number) => ({
    r: ys.map((y): Point => [x, y]),
    l: ys.map((y): Point => [x, -y]),
  });
  return supportsOf(points(1), points(0), ys.map((_, i) => i), () => 1);
}

test('opposite ankle steps can overflow while the mid-hip stays level', () => {
  expect(crossing([-10, 10]).signal?.ground).toEqual({ r: 20, l: -20 });
  expect(() => crossing([-1e308, 1e308])).toThrow(/LEGS_MAP: .*ground.*"r".*frame 1.*Infinity/);
});

test('a finite ground median cannot hide an overflowing step', () => {
  expect(crossing([-10, 10, 10]).signal?.ground).toEqual({ r: 10, l: -10 });
  expect(() => crossing([-1e308, 1e308, 1e308])).toThrow(/LEGS_MAP: .*ground.*"r".*frame 1.*Infinity/);
});

test('the ground median itself must remain finite across opposite finite steps', () => {
  expect(crossing([0, -10, 0]).signal?.ground).toEqual({ r: 0, l: 0 });
  expect(() => crossing([0, -1e308, 0])).toThrow(/LEGS_MAP: .*ground.*"r".*Infinity/);
});
