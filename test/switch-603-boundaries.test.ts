import { expect, test } from 'bun:test';
import type { AlternateSet, JointMap, RigSlots } from '../src/map.ts';
import { artShows, clampArt, coveredChains, selectSwitches, speeds, type SwitchOptions } from '../src/switch.ts';

function fixture() {
  const set: AlternateSet = {
    name: 'up:left', slots: { constructor: 'wave' }, hides: [], chains: ['arm'],
    pose: { r_shoulder: [0, 0], r_wrist: [1, 0] }, drawn: { ['__proto__']: 0 },
    turn: { ['__proto__']: [-5, 5] }, offsets: {}, frames: null, place: null,
  };
  const map: JointMap = {
    translate: null, alternates: [set],
    chains: [{ name: 'arm', bones: ['__proto__'], joints: ['r_shoulder', 'r_wrist'], aim: ['x'], bend: 'free', reach: false, range: {} }],
  };
  const slots: RigSlots = new Map([['constructor', { setup: null, attachments: new Set(['wave']), bone: '__proto__' }]]);
  const select = (opts: Partial<SwitchOptions> = {}, values = [-0, 10], times = [0, 1]) =>
    selectSwitches(map, new Map([['__proto__', values]]), times, 2, slots,
      { switchAt: 'first', switchMin: 0, switchTolerance: 10, ...opts });
  return { set, map, select };
}

test('a held set and chain cannot suppress a different pair with the same colon-joined name', () => {
  const { map, set, select } = fixture();
  const { switches } = select();
  map.chains.push({ ...map.chains[0]!, name: 'left:arm', bones: ['other'] });
  map.alternates.push({ ...set, name: 'up', chains: ['left:arm'], drawn: { other: 0 }, turn: { other: [-5, 5] } });
  for (const same of [true, false]) {
    const holds = [{ set: same ? 'up:left' : 'up', chain: same ? 'arm' : 'left:arm', frames: [0, 0] as [number, number] }];
    const values = [10, 10];
    clampArt(switches, map, new Map([['__proto__', values], ['other', [0, 0]]]), holds);
    expect(values[1]).toBe(same ? 10 : 5);
    expect(coveredChains(switches, 2, holds).get('arm')).toEqual([true, !same]);
  }
});

test('a phase handover needs disjoint whole support frames inside the sequence', () => {
  const { set, select } = fixture();
  set.phase = 'left-step';
  const right = { side: 'r' as const, frames: [0, 0] as [number, number] };
  expect(select({ phaseSupports: [right] }).shown.get('constructor')).toEqual(['wave', null]);
  for (const first of [-1, 0.5, NaN, Infinity, 2]) {
    expect(() => select({ phaseSupports: [{ side: 'r', frames: [first, 1] }] })).toThrow(/PHASE_FEET: .*support 0/);
  }
  expect(() => select({ phaseSupports: [right, { side: 'l', frames: [0, 1] }] })).toThrow(/PHASE_FEET: .*frame 0/);
  expect(() => select({ phaseSupports: new Array(1) })).toThrow(/PHASE_FEET: .*support 0/);
});

test('non-finite switch thresholds cannot admit a distant drawing or bypass the minimum run', () => {
  const { select } = fixture();
  expect(select({ switchMin: -0, switchTolerance: 0 }, [Number.MIN_VALUE, 30]).switches).toEqual([]);
  for (const value of [NaN, Infinity, -1]) {
    expect(() => select({ switchTolerance: value }, [90, 90])).toThrow(/switchTolerance/);
    expect(() => select({ switchMin: value })).toThrow(/switchMin/);
    expect(() => select({ switchHysteresis: value })).toThrow(/switchHysteresis/);
  }
});

test('inherited frame data is absent from the clock and the target row', () => {
  const { set, select } = fixture();
  const row = [0, 1];
  expect(select({}, row).shown.get('constructor')).toEqual(['wave', 'wave']);
  delete row[1];
  Object.setPrototypeOf(row, [0, 1]);
  expect(() => select({}, row)).toThrow(/POSE_TARGET: .*__proto__.*frame 1/);
  expect(() => select({}, [0, 0], row)).toThrow(/POSE_TIME: .*frame 1/);
  expect(artShows(set, new Map([['__proto__', row]]), 1, 10)).toBe(false);
});

test('a bound switch cannot report an overflowing speed as a null reading', () => {
  const { set, select } = fixture();
  set.bind = { cycle: null, at: [[1, 1]] };
  expect(select({}, [179, -179]).switches[0]?.moved.on?.speed).toEqual({ old: 2, new: 2 });
  expect(() => select({}, [-1e308, 1e308])).toThrow(/POSE_TARGET: .*__proto__.*speed/);
});

test('turn clamping refuses a non-finite sum before writing a NaN target', () => {
  const { map, set, select } = fixture();
  const { switches } = select();
  const values = [-0, 10];
  clampArt(switches, map, new Map([['__proto__', values]]));
  expect(Object.is(values[0], -0)).toBe(true);
  expect(values[1]).toBe(5);
  set.turn['__proto__'] = [1e308, 1e308];
  values[0] = 1e308;
  expect(() => clampArt(switches, map, new Map([['__proto__', values]]))).toThrow(/MAP_ALT_TURN: .*__proto__.*frame 0/);
  expect(values[0]).toBe(1e308);
});

test('speed and clamp readings cannot use a target from the array prototype', () => {
  const { map, select } = fixture();
  const row = [0, 10];
  const { switches } = select({}, row);
  const targets = new Map([['__proto__', row]]);
  expect(speeds(['__proto__'], targets, 2)).toEqual([10, 10]);
  delete row[1];
  Object.setPrototypeOf(row, [0, 10]);
  expect(() => speeds(['__proto__'], targets, 2)).toThrow(/POSE_TARGET: .*__proto__.*speed/);
  expect(() => clampArt(switches, map, targets)).toThrow(/MAP_ALT_TURN: .*__proto__.*frame 1/);
  expect(Object.hasOwn(row, 1)).toBe(false);
});

test('a malformed turn cannot silently leave the pose unclamped', () => {
  const { map, set, select } = fixture();
  const { switches } = select();
  const values = [10, 10];
  const clamp = () => clampArt(switches, map, new Map([['__proto__', values]]));
  for (const pair of [[NaN, 5], [0, Infinity], [5, -5]] as [number, number][]) {
    set.turn['__proto__'] = pair;
    expect(() => clamp()).toThrow(/MAP_ALT_TURN: .*__proto__.*limits/);
  }
  set.turn['__proto__'] = [0, 0];
  clamp();
  expect(values).toEqual([0, 0]);
});
