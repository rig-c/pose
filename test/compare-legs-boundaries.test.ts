import { expect, test } from 'bun:test';
import { BARS, CLOTH, COMPARE_SPEC, FINDING_GAP, FINDING_SECONDS, TIME_TOLERANCE, UNITS } from '../src/compare-model.ts';
import type { JointMap, RestBone } from '../src/map.ts';
import type { Joint } from '../src/pose.ts';
import { prepareInput } from '../src/retarget-input.ts';
import { measureLegs } from '../src/retarget-legs.ts';

test('comparison grading constants retain their values and unit order', () => {
  expect([COMPARE_SPEC, TIME_TOLERANCE, FINDING_SECONDS, FINDING_GAP]).toEqual(['rig-pose-compare/1', 0.001, 0.15, 1]);
  expect(UNITS).toEqual(['head', 'arms', 'body', 'legs', 'cloth']);
  expect(BARS).toEqual({
    armDirection: 20, legDirection: 20, headTilt: 15, handSeen: 0.6, handHidden: 0.4,
    footMoving: 0.05, footStill: 0.02, bounce: 0.5, clothLag: 1, clothSwing: 0.25, clothOvershoot: 0.1,
  });
  expect(CLOTH).toEqual({ sigma: 1, kernel: 4, lagFrom: -6, lagTo: 12, stroke: 0.2, carryLookahead: 12 });
});

function fixture(n = 3) {
  const rest = new Map<string, RestBone>();
  for (const name of ['root', '__proto__', 'constructor', 'trunk', 'shin']) {
    rest.set(name, {
      name, parent: name === 'root' ? null : 'root', active: true, a: 1, b: 0, c: 0, d: 1,
      worldX: 0, worldY: 0, rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 10,
    });
  }
  const map: JointMap = {
    translate: null, alternates: [],
    chains: [
      { name: 'constructor', bones: ['__proto__'], joints: ['r_hip', 'r_ankle'], aim: ['x'], bend: 'free', reach: false, range: {} },
      { name: '__proto__', bones: ['constructor'], joints: ['l_hip', 'l_ankle'], aim: ['x'], bend: 'free', reach: false, range: {} },
      { name: 'body', bones: ['trunk'], joints: ['neck', 'mid_hip'], aim: ['x'], bend: 'free', reach: false, range: {} },
    ],
  };
  const at = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });
  const frames = Array.from({ length: n }, () => ({
    r_hip: at(0, 0), l_hip: at(2, 0), r_ankle: at(0, 10), l_ankle: at(2, 10), neck: at(1, -10),
  }));
  return prepareInput(rest, map, frames, frames.map((_, i) => i / 10), {
    minScore: 0.3, flip: 'off', short: 'off', bends: 'refuse', bendTolerance: 0,
    switchTolerance: 25, switchMin: 0.1, switchAt: 'first', legScale: [0.8, 1.2],
  }, new Map(), new Map());
}

test('prototype names stay distinct in the path, ratios and scale keys', () => {
  const input = fixture();
  input.series.get('r_ankle')![1] = [0, 5];
  const m = measureLegs(input);
  expect(input.p.list).toEqual([]);
  expect(m.legPath).toEqual(['root', '__proto__', 'constructor']);
  expect(m.scales.get('__proto__')).toEqual([1, 0.8, 1]);
  expect(m.scales.get('constructor')).toEqual([1, 1, 1]);
  expect(m.segments.map(s => s.ratio?.min)).toEqual([0.5, 1]);
});

test('empty, sparse and nonfinite key times do not reach support or camera readings', () => {
  expect(measureLegs(fixture(1)).figureScale.frames).toHaveLength(1);
  expect(() => measureLegs({ ...fixture(), n: 0, keyTimes: [] })).toThrow(/POSE_TIME: .*0 frames/);
  for (const keyTimes of [new Array<number>(3), [0, Infinity, 2], [0, NaN, 2], [0, 1]]) {
    expect(() => measureLegs({ ...fixture(), keyTimes })).toThrow('POSE_TIME:');
  }
});

test('required series name the missing joint instead of falling through to a lookup', () => {
  for (const joint of ['r_ankle', 'neck', 'mid_hip']) {
    const input = fixture();
    input.series.delete(joint);
    expect(() => measureLegs(input)).toThrow(new RegExp(`LEGS_MAP: .*${joint}`));
  }
});

test('a joint needs its own finite point on every frame, including optional eye readings when present', () => {
  for (const joint of ['r_ankle', 'neck', 'r_eye']) {
    for (const kind of ['hole', 'inherited', 'nonfinite', 'short']) {
      const input = fixture();
      const points: [number, number][] = [[0, 10], [0, 10], [0, 10]];
      if (kind === 'short') points.pop();
      else if (kind === 'nonfinite') points[1] = [NaN, 0];
      else {
        delete points[1];
        if (kind === 'inherited') Object.setPrototypeOf(points, Object.assign([], { 1: [0, 10] }));
      }
      input.series.set(joint, points);
      if (joint === 'r_eye') input.series.set('l_eye', [[1, 1], [1, 1], [1, 1]]);
      expect(() => measureLegs(input)).toThrow(new RegExp(`LEGS_MAP: .*${joint}`));
    }
  }
});

test('sparse chain and inherited bone entries cannot silently remove or add a scale', () => {
  const input = fixture();
  delete input.map.chains[1];
  expect(() => measureLegs(input)).toThrow(/LEGS_MAP: .*chain.*1/);
  const inherited = fixture();
  const bones = inherited.map.chains[0]!.bones;
  delete bones[0];
  Object.setPrototypeOf(bones, ['__proto__']);
  expect(() => measureLegs(inherited)).toThrow(/LEGS_MAP: .*constructor.*bone.*0/);
});

test('missing rest bones and nonfinite lengths cannot silently use a unit share', () => {
  const input = fixture();
  const rest = new Map(input.rest);
  rest.delete('__proto__');
  expect(() => measureLegs({ ...input, rest })).toThrow(/LEGS_MAP: .*__proto__/);
  for (const length of [NaN, Infinity]) {
    rest.set('__proto__', { ...input.rest.get('__proto__')!, length });
    expect(() => measureLegs({ ...input, rest })).toThrow(/LEGS_MAP: .*__proto__.*length/);
  }
});

test('a missing or repeated parent is named before walking the ankle path', () => {
  const input = fixture();
  const rest = new Map(input.rest);
  rest.delete('root');
  expect(() => measureLegs({ ...input, rest })).toThrow(/LEGS_MAP: .*__proto__.*missing.*root/);
  rest.set('root', { ...input.rest.get('root')!, parent: 'root' });
  expect(() => measureLegs({ ...input, rest })).toThrow(/LEGS_MAP: .*__proto__.*repeated.*root/);
});

test('the mean setup length keeps the asymmetric share even when its sum overflows', () => {
  const input = fixture();
  input.rest.get('__proto__')!.length = Number.MAX_VALUE;
  input.rest.get('constructor')!.length = Number.MAX_VALUE / 2;
  const m = measureLegs(input);
  expect(m.segments[0]!.straight).toBeCloseTo(40 / 3, 10);
  expect(m.segments[1]!.straight).toBeCloseTo(20 / 3, 10);
});

test('an overflowed segment cannot disappear into a zero straight reading with scaling off', () => {
  const input = fixture();
  input.opts.legScale = 'off';
  input.map.chains[0]!.joints = ['r_hip', 'r_knee'];
  input.series.set('r_knee', [[0, 0], [0, 0], [0, 0]]);
  expect(measureLegs(input).segments[0]!.why).toContain('0px');
  input.series.get('r_knee')![1] = [Number.MAX_VALUE, Number.MAX_VALUE];
  expect(() => measureLegs(input)).toThrow(/LEGS_MAP: .*__proto__.*frame 1.*Infinity/);
});

test('camera normalization refuses a chain total beyond finite range', () => {
  const input = fixture(26);
  const chain = input.map.chains[0]!;
  chain.joints.splice(1, 0, 'r_knee');
  chain.bones.push('shin');
  chain.aim.push('x');
  input.series.set('r_knee', Array.from({ length: input.n }, () => [0, 5]));
  // Three kinds (5 + 5 + 10), capped to the two-bone chain's total of 10.
  expect(measureLegs(input).segments[0]!.straight).toBe(2.5);
  input.series.get('r_knee')![1] = [Number.MAX_VALUE, 0];
  expect(() => measureLegs(input)).toThrow(/LEGS_MAP: .*constructor.*frame 1.*Infinity/);
});

test('trunk scaling uses a finite midpoint median and rejects overflow before clamping', () => {
  const input = fixture(2);
  input.series.set('neck', [[1, -1e308], [1, -1.5e308]]);
  expect(measureLegs(input).trunkScale).toEqual([0.8, 1.2]);
  input.series.set('neck', [[1, -10], [Number.MAX_VALUE, Number.MAX_VALUE]]);
  expect(() => measureLegs(input)).toThrow(/LEGS_MAP: .*trunk.*frame 1.*Infinity/);
});

test('nonfinite camera readings cannot be returned as report values', () => {
  const input = fixture();
  input.series.get('r_ankle')![1] = [0, 1e305];
  expect(() => measureLegs(input)).toThrow(/LEGS_MAP: .*frame 1.*Infinity/);
});

test('the ground speed must remain finite even with constant figure height', () => {
  const input = fixture();
  input.series.get('r_ankle')![1] = [0, Number.MAX_VALUE];
  input.series.get('l_ankle')!.fill([2, Number.MAX_VALUE]);
  expect(() => measureLegs(input)).toThrow(/LEGS_MAP: .*ground.*Infinity/);
});

test('clamp limits must be finite', () => {
  const input = fixture();
  input.opts.legScale = [NaN, 1.2];
  expect(() => measureLegs(input)).toThrow(/LEGS_MAP: .*--leg-scale/);
});

test('a hole in a contact override is distinct from an explicit null', () => {
  const input = fixture();
  input.opts.legScale = 'off';
  input.opts.contactKeys = { keys: [{ frame: 1, side: 'l' }], key: [null, 'l', 'l'], unreached: [] };
  expect(measureLegs(input).feet!.support.slice(1)).toEqual(['l', 'l']);
  delete input.opts.contactKeys.key[1];
  expect(() => measureLegs(input)).toThrow(/CONTACT_KEYS: .*frame 1/);
  const empty = fixture();
  empty.opts.contactKeys = { keys: [], key: [null, null, null], unreached: [] };
  expect(() => measureLegs(empty)).toThrow(/CONTACT_KEYS: .*no keys/);
});

test('ordinary option diagnostics remain collected on the caller, with no invented support', () => {
  const input = fixture();
  input.map.chains.splice(1, 1);
  input.opts.stance = 0.1;
  input.opts.floor = Infinity;
  const m = measureLegs(input);
  expect(m.feet).toBeNull();
  expect(input.p.list.map(x => x.code)).toEqual(['LEGS_MAP', 'STANCE', 'FLOOR', 'FLOOR']);
});
