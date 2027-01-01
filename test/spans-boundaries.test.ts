import { expect, test } from 'bun:test';
import { Problems, Refusal } from '../src/problems.ts';
import { directTargets } from '../src/retarget-targets.ts';
import { bridgeGestures } from '../src/retarget-bridges.ts';
import { capShortSteps, holdAcross, holdShort, mergeRuns, shortLine } from '../src/retarget-short.ts';

test('empty series and disabled holds change nothing', () => {
  expect(holdShort([], [], 0.35)).toEqual([]);
  expect(holdAcross([], [], 0.35, 90)).toEqual([]);
  expect(capShortSteps([], [])).toEqual([]);
  expect(mergeRuns([], 1)).toEqual([]);
  expect(holdAcross([170], [], 'off', 'off')).toEqual([]);
});

test('a reliable endpoint may equal the cutoff, including across the angle seam', () => {
  const angles = [0, 170, 0, -170, 0];
  const spans = holdShort(angles, [0.1, 0.35, 0.2, 1, 0.1], 0.35);
  expect(angles).toEqual([170, 170, 180, -170, -170]);
  expect(mergeRuns(spans, 1)).toEqual([{ frames: [0, 4], minFraction: 0.1 }]);
  expect(mergeRuns(spans, 0)).toEqual(spans);
});

for (const [name, read] of [
  ['limb', (a: number[], f: number[]) => holdShort(a, f, 0.35)],
  ['across', (a: number[], f: number[]) => holdAcross(a, f, 0.35, 90)],
  ['step', (a: number[], f: number[]) => capShortSteps(a, f)],
] as const) {
  test(`${name} cannot take an overflowed length ratio for a reliable frame`, () => {
    expect(read([0, 10, 20], [1, 1, 1])).toEqual([]);
    for (const ratio of [Number.MAX_VALUE / 0.5, NaN]) {
      expect(() => read([0, 10, 20], [1, ratio, 1])).toThrow(/POSE_SHORT_MEDIAN.*frame 1.*finite/);
    }
  });

  test(`${name} cannot silently skip a missing sample`, () => {
    const missing = new Array<number>(3);
    missing[0] = missing[2] = 1;
    expect(read([0, 10, 20], [1, 1, 1])).toEqual([]);
    expect(() => read([0, 10, 20], missing)).toThrow(/POSE_SHORT_MEDIAN.*frame 1/);
  });

  test(`${name} needs a finite angle on each frame before editing`, () => {
    const a = [0, 90, 0, 0];
    expect(read(a.slice(), [1, 0.1, 1, 1])).toHaveLength(1);
    const missing = a.slice();
    delete missing[3];
    expect(() => read(missing, [1, 0.1, 1, 1])).toThrow(/POSE_LANDS.*frame 3/);
    expect(missing[1]).toBe(90);
  });
}

test('finite picture points can overflow the ratio in the retarget pass', () => {
  function targets(length: number) {
    const chain = { name: 'arm', bones: ['upper'], joints: ['r_shoulder', 'r_elbow'], aim: ['x'] };
    const series = new Map([
      ['r_shoulder', [[0, 0], [0, 0], [0, 0]]],
      ['r_elbow', [[0.5, 0], [length, 0], [0.5, 0]]],
    ]);
    const input = {
      n: 3, map: { chains: [chain] }, series, p: new Problems(), opts: { short: 0.35, flip: 'off' },
      rest: new Map([['upper', { a: 1, c: 0 }]]),
    };
    return directTargets(input as unknown as Parameters<typeof directTargets>[0]);
  }
  expect(targets(1).short).toEqual([]);
  expect(() => targets(Number.MAX_VALUE)).toThrow(Refusal);
});

test('an entirely reversed line has no confident end even at full length', () => {
  function report(angles: number[]) {
    const [span] = holdAcross(angles, [1, 1], 'off', 90);
    return shortLine({ chain: 'hips', bone: 'pelvis', joints: ['r_hip', 'l_hip'], ...span! }, [0, 1], 'off');
  }
  expect(report([180, 0])).toContain("held flat at frame 1's angle");
  const unchanged = [180, 175];
  expect(report(unchanged)).toContain('no confident frame');
  expect(unchanged).toEqual([180, 175]);
});

test('a covered frame bounds both adjacent step windows', () => {
  const angles = [0, 90, 60, -30, 0];
  const spans = capShortSteps(angles, [1, 0.5, 1, 0.5, 1], [false, false, true, false, false]);
  expect(spans.map(s => s.frames)).toEqual([[1, 1], [3, 3]]);
  expect(angles).toEqual([0, 30, 60, 30, 0]);
});

type Args = Parameters<typeof bridgeGestures>;

const solvers: Args[4] = {
  headOk: null, hipsOk: null, gestureHead: null,
  solveHeadAnchorFrame: () => null,
  solveSupportActiveFrame: () => null,
  solveSupportChainFrame: () => {},
  solveSymmetricFrame: () => null,
};

// One shown support set, with a second arm whose direction may be absent.
function active(drawn: Record<string, number>, declined = false) {
  const chain = { name: 'active', bones: ['constructor', '__proto__'] };
  const set = { name: 'pose', slots: { sleeve: 'raised' }, support: ['resting'], drawn };
  const input = {
    n: 3, opts: { short: 'off' }, map: { alternates: [set], chains: [chain] },
    rest: new Map(chain.bones.map((b, i) => [b, { worldX: i, worldY: 0, a: 1, c: 0 }])),
  };
  const fore = [0, 60, 0];
  const targets = new Map([['constructor', [0, 0, 0]], ['__proto__', fore]]);
  const sw = { switches: [{ set: set.name, frames: [1, 2], chains: [chain.name] }], shown: new Map() };
  bridgeGestures(input as unknown as Args[0], { targets } as Args[1], {} as Args[2],
    { sw } as unknown as Args[3], {
      ...solvers, solveSupportActiveFrame: () => declined || drawn['__proto__'] === undefined ? null : [0, 20],
    });
  return fore;
}

test('only an own raised angle can activate the support bridge', () => {
  const own = { ['constructor']: 90, ['__proto__']: 20 };
  expect(active(own)).toEqual([0, 10, 20]);
  const inherited = Object.assign(Object.create({ constructor: 90 }), { ['__proto__']: 20 });
  expect(active(inherited)).toEqual([0, 60, 0]);
});

test('a declined active-arm solve leaves the original forearm keys alone', () => {
  expect(active({ ['constructor']: 90, ['__proto__']: 20 })).toEqual([0, 10, 20]);
  expect(active({ ['constructor']: 90, ['__proto__']: 20 }, true)).toEqual([0, 60, 0]);
  const upperOnly: Record<string, number> = Object.create(null);
  upperOnly['constructor'] = 90;
  expect(active(upperOnly)).toEqual([0, 60, 0]);
});

// The drawing remains shown one frame beyond the symmetric switch.
function symmetric(turn: Record<string, [number, number]>, height = 0) {
  const chains = [{ name: 'r', bones: ['a', '__proto__'] }, { name: 'l', bones: ['b', 'constructor'] }];
  const bones = chains.flatMap(c => c.bones);
  const rest = new Map(bones.map((b, i) => [b, { worldX: i, worldY: 0, a: 1, c: 0 }]));
  const drawn = Object.fromEntries(bones.map(b => [b, b === '__proto__' ? Number.MAX_VALUE : 0]));
  const set = { name: 'pair', slots: { sleeve: 'up' }, symmetric: true, chains: ['r', 'l'], drawn, turn };
  const input = { n: 3, opts: { short: 'off' }, map: { alternates: [set], chains }, rest };
  const targets = new Map(bones.map(b => [b, [0, 0, 0]]));
  const direct = { targets, restOf: new Map(bones.map(b => [b, 0])) };
  const sw = { switches: [{ set: set.name, frames: [0, 0] }], shown: new Map([['sleeve', ['up', 'up', null]]]) };
  const world = { posedOrigin: (b: string) => [0, b === 'a' ? height : -height] };
  bridgeGestures(input as unknown as Args[0], direct as Args[1], world as unknown as Args[2],
    { sw } as unknown as Args[3], solvers);
  return targets.get('__proto__')!;
}

test('a symmetric exit ignores inherited turn limits, including prototype names', () => {
  const inherited = Object.create({ ['__proto__']: [Number.MAX_VALUE, Number.MAX_VALUE] });
  expect(symmetric(inherited)).toEqual(symmetric({}));
});

test('a symmetric exit refuses overflow from finite drawn and turn angles', () => {
  expect(symmetric({ ['__proto__']: [0, 0] }).every(Number.isFinite)).toBe(true);
  expect(() => symmetric({ ['__proto__']: [Number.MAX_VALUE, Number.MAX_VALUE] }))
    .toThrow(/POSE_LANDS.*__proto__.*frame 1/);
});

test('a non-finite elbow difference cannot select a finite rotation by falling through bisection', () => {
  expect(symmetric({}, 1).every(Number.isFinite)).toBe(true);
  expect(() => symmetric({}, Number.MAX_VALUE)).toThrow(Refusal);
  expect(() => symmetric({}, Number.MAX_VALUE)).toThrow(/POSE_LANDS.*pair.*frame 1.*finite/);
});
