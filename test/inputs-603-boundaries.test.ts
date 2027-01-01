import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLOTH_SPEC, parseWindows, readCloth, readHands, readSpans } from '../src/compare-readers.ts';
import { loopTrack, numeric, sampleNumericTrack } from '../src/idle-loop.ts';
import type { RigcKey, RigcTrack } from '../src/idle-targets.ts';
import { readIdle } from '../src/idle.ts';
import { assertReportInputs, readReportInput, readRunInputs } from '../src/run-inputs.ts';
import type { RetargetArgs } from '../src/run-types.ts';

const rotate = (keys: RigcKey[]): RigcTrack => ({ bone: '__proto__', property: 'rotate', keys });
const linear = rotate([{ t: 0, v: [2] }, { t: 1, v: [10] }]);
const cut = (track = linear, period = 1, end = .5, easings: Record<string, number[]> = {}) =>
  loopTrack(track, period, end, easings, () => [0]);

test('carrying a raw stepped segment holds its value through the cut', () => {
  const raw = { t: 0, v: [2], curve: 'stepped' } as unknown as RigcKey;
  const stepped = rotate([raw, linear.keys[1]!]);
  const read = (track: RigcTrack) => readIdle('idle', 'dance', { duration: 1, tracks: [track] }, [], .5,
    { groups: {}, easings: {} }, () => undefined, true).carriedTracks[0]!.keys;
  expect(read(linear).at(-1)).toEqual({ t: .5, v: [6] });
  expect(read(stepped)).toEqual([raw, { t: .5, v: [2] }]);
  expect(sampleNumericTrack(stepped, .5, 1, {})).toEqual([2]);
});

test('idle keys and their numeric values need own dense entries', () => {
  expect(cut()).toHaveProperty('track');
  expect(numeric([0, -0, Number.MIN_VALUE])).toBe(true);
  const hole = new Array<number>(1);
  const inherited = Object.setPrototypeOf(new Array<number>(1), Object.assign(Object.create(Array.prototype), { 0: 2 }));
  expect(numeric(hole)).toBe(false);
  expect(numeric(inherited)).toBe(false);
});

test('idle names a sparse key or a value supplied by its prototype', () => {
  expect(cut()).toHaveProperty('track');
  const missing = new Array<RigcKey>(2);
  missing[1] = linear.keys[1]!;
  expect(cut(rotate(missing))).toHaveProperty('reason', expect.stringContaining('keys[0]'));
  const hole = new Array<number>(1);
  const inherited = Object.setPrototypeOf(new Array<number>(1), Object.assign(Object.create(Array.prototype), { 0: 2 }));
  const valueFromPrototype = Object.create({ v: [2] }) as RigcKey;
  valueFromPrototype.t = 0;
  for (const first of [valueFromPrototype, { t: 0, v: hole }, { t: 0, v: inherited }, { t: 0, v: [NaN] }, { t: 0, v: [Infinity] }]) {
    expect(cut(rotate([first, linear.keys[1]!]))).toHaveProperty('reason', expect.stringContaining('keys[0]'));
  }
});

test('idle refuses curve handles that cannot describe all channels of a cut', () => {
  const raw = (curve: number[]) => rotate([{ ...linear.keys[0]!, curve }, linear.keys[1]!]);
  const okay = cut(raw([.25, 4, .75, 8]));
  if ('reason' in okay) throw new Error(okay.reason);
  expect((okay.track.keys.at(-1)!.v as number[])[0]).toBeCloseTo(6);
  for (const curve of [[.25, 4, .75], new Array<number>(4), [.25, Infinity, .75, 8]]) {
    expect(cut(raw(curve))).toHaveProperty('reason', expect.stringMatching(/keys\[0\].*curve.*finite/));
  }
});

test('idle cuts name finite input arithmetic whose interpolated value overflows', () => {
  expect(sampleNumericTrack(linear, .5, 1, {})).toEqual([6]);
  const huge = rotate([{ t: 0, v: [Number.MAX_VALUE] }, { t: 1, v: [-Number.MAX_VALUE] }]);
  expect(cut(huge)).toHaveProperty('reason', expect.stringMatching(/finite.*cut/));
  expect(() => sampleNumericTrack(huge, .5, 1, {})).toThrow(/IDLE_SAMPLE:.*finite.*cut/);
});

for (const name of ['__proto__', 'constructor']) {
  test(`"${name}" can be an own easing, and sampling names an absent or malformed easing`, () => {
    const eased = rotate([{ ...linear.keys[0]!, ease: name }, linear.keys[1]!]);
    const valid = { [name]: [.25, .25, .75, .75] };
    expect(sampleNumericTrack(eased, .5, 1, valid)[0]).toBeCloseTo(6);
    for (const table of [{}, Object.create(valid) as typeof valid, { [name]: new Array<number>(4) }]) {
      expect(() => sampleNumericTrack(eased, .5, 1, table)).toThrow('IDLE_SAMPLE:');
      expect(cut(eased, 1, .5, table)).toHaveProperty('reason', expect.stringContaining(`easing "${name}"`));
    }
  });
}

test('idle samples refuse NaN and infinite times', () => {
  expect(sampleNumericTrack(linear, 0, 1, {})).toEqual([2]);
  expect(cut(linear, 1, -0)).toHaveProperty('track.keys[0].v', [2]);
  for (const time of [NaN, Infinity, -Infinity]) {
    expect(() => sampleNumericTrack(linear, time, 1, {})).toThrow(`at t=${time}`);
  }
});

test('idle refuses seams that collapse at key precision', () => {
  expect(cut(rotate([{ t: 0, v: [2] }]), .25, .5)).toHaveProperty('cycles', 3);
  expect(cut(rotate([{ t: 0, v: [2] }]), 4e-7, 8e-7)).toHaveProperty('reason', expect.stringContaining('rounds to zero'));
});

const hands = (scoreL: number, scoreR: number) => JSON.stringify({ frames: [
  { t: 0, points: Array.from({ length: 133 }, (_, i) => [1, 2, i < 91 ? 0 : i <= 111 ? scoreL : scoreR]) },
  { t: 1, points: null },
] });

test('hands name both hand sums if finite scores overflow', () => {
  const regular = readHands(hands(.25, .75), 'hands');
  expect(regular.l).toEqual([.25, null]);
  expect(regular.r).toEqual([.75, null]);
  expect(() => readHands(hands(Number.MAX_VALUE, -Number.MAX_VALUE), 'hands'))
    .toThrow(/COMPARE_HANDS: hands frames\[0\].*hand_r.*-Infinity[^\n]*\nCOMPARE_HANDS: hands frames\[0\].*hand_l.*Infinity/);
});

test('hands reject invalid wire triples, and own prototype-like frame fields do not supply them', () => {
  expect(readHands(hands(0, Number.MIN_VALUE), 'hands').r[0]).toBe(Number.MIN_VALUE);
  expect(() => readHands(hands(.25, .75).replace('[1,2,0.25]', '[1,2,1e999]'), 'hands')).toThrow('COMPARE_HANDS');
  for (const points of [new Array(133), [], [NaN]]) {
    expect(() => readHands(JSON.stringify({ frames: [{ t: 0, points }] }), 'hands')).toThrow('133 [x, y, score]');
  }
  expect(() => readHands('{"frames":[{"t":0,"__proto__":{"points":null},"constructor":1}]}', 'hands'))
    .toThrow(/does not know: "__proto__"[^\n]*\n.*does not know: "constructor"[^\n]*\n.*"points" is undefined/);
});

test('cloth and windows keep their established structural and numeric boundaries', () => {
  const doc = { spec: CLOTH_SPEC, hipWidth: { median: 1, unit: 'picture px' }, frames: [{ t: 0, hip_x: 0, hem_mid: 1 }] };
  const text = JSON.stringify(doc);
  expect(readCloth(text, 'cloth')).toMatchObject({ times: [0], hip: [0], hem: [1] });
  expect(Object.is(readCloth(text.replace('"hip_x":0', '"hip_x":-0'), 'cloth').hip[0], -0)).toBe(true);
  expect(() => readCloth(text.replace('"median":1', '"median":-1e-999'), 'cloth')).toThrow('COMPARE_CLOTH');
  expect(() => readCloth(text.replace('"hem_mid":1', '"hem_mid":1e999'), 'cloth')).toThrow('finite number');
  expect(() => readCloth(JSON.stringify({ ...doc, frames: new Array(1) }), 'cloth')).toThrow('frames[0]');
  expect(() => readCloth(JSON.stringify({ ...doc, frames: [{ ...doc.frames[0], ['__proto__']: 1, constructor: 1 }] }), 'cloth')).toThrow('does not know: "__proto__"');
  expect(parseWindows('0-1,2.5-3')).toEqual([{ name: 'A', from: 0, to: 1 }, { name: 'B', from: 2.5, to: 3 }]);
  expect(parseWindows(`0-${'9'.repeat(400)}`)).toContain('finite endpoints');
  expect(parseWindows(`0-0.${'0'.repeat(400)}1`)).toContain('does not end after it starts');
  for (const windows of ['', '-0-1', '0-1,']) expect(parseWindows(windows)).toContain('not t0-t1');
});

const report = (extra: Record<string, unknown>) => JSON.stringify({
  spec: 'rig-pose-report/1', frames: 2, switches: [{ set: '__proto__', chains: ['constructor'], frames: [0, 1] }], ...extra,
});

test('retarget reports do not turn a supplied malformed scale into absence', () => {
  expect(readSpans(report({}), 'report')).toMatchObject({ scale: null, spans: [{ set: '__proto__', chains: ['constructor'] }] });
  expect(readSpans(report({ scale: null }), 'report').scale).toBeNull();
  expect(readSpans(report({ scale: { factor: .25 } }), 'report').scale).toBeCloseTo(.25);
  for (const scale of [{}, { factor: -0 }, { factor: 'overflow' }, { ['__proto__']: { factor: 1 } }, { constructor: { factor: 1 } }]) {
    const text = report({ scale }).replace('"overflow"', '1e999');
    expect(() => readSpans(text, 'report')).toThrow(/COMPARE_REPORT:.*scale\.factor.*positive finite/);
  }
});

test('report indices need a representable frame count and an explicit pair', () => {
  expect(readSpans(report({}), 'report').frames).toBe(2);
  for (const frames of [Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE, 0]) {
    expect(() => readSpans(report({ frames }), 'report')).toThrow(/COMPARE_REPORT:.*"frames".*positive safe integer/);
  }
  for (const frames of [[], new Array(2), [0, 2]]) {
    expect(() => readSpans(report({ switches: [{ set: 'hand', chains: [], frames }] }), 'report')).toThrow('switches[0]');
  }
});

function inScratch(check: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'inputs-603-'));
  try {
    check(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('report input snapshots require a regular file', () => inScratch(dir => {
  const file = join(dir, 'pose.json');
  writeFileSync(file, '{}\n');
  const before = readReportInput(file);
  expect(before.bytes.toString('utf8')).toBe('{}\n');
  expect(() => readReportInput(dir)).toThrow(/REPORT_INPUTS:.*regular file/);
}));

test('report input verification keeps same bytes and names a consumed file that disappeared', () => inScratch(dir => {
  const file = join(dir, 'pose.json');
  writeFileSync(file, '{}\n');
  const before = readReportInput(file);
  utimesSync(file, 0, 0);
  expect(() => assertReportInputs([before])).not.toThrow();
  rmSync(file);
  expect(() => assertReportInputs([before])).toThrow(/REPORT_INPUTS_CHANGED:.*pose\.json/);
  expect(() => readReportInput(file)).toThrow(/REPORT_INPUTS:.*pose\.json/);
}));

test('redirecting a consumed alias to identical bytes names both real paths', () => inScratch(dir => {
  const file = join(dir, 'pose.json');
  const other = join(dir, 'other.json');
  const alias = join(dir, 'alias.json');
  writeFileSync(file, '{}\n');
  writeFileSync(other, '{}\n');
  symlinkSync(file, alias);
  const before = readReportInput(alias);
  expect(before.identity).toEqual(readReportInput(file).identity);
  expect(() => assertReportInputs([before])).not.toThrow();
  rmSync(alias);
  symlinkSync(other, alias);
  expect(() => assertReportInputs([before])).toThrow(/REPORT_INPUTS_CHANGED:.*pose\.json.*other\.json/);
}));

test('retarget preflight collects all input flags naming directories as files', () => inScratch(dir => {
  const wave = join(import.meta.dir, '..', 'examples', 'wave');
  const rig = join(dir, 'rig.json');
  writeFileSync(rig, '{"spec":"rigc-rig/1","name":"wave"}');
  const args: RetargetArgs = {
    rig, map: join(wave, 'map.json'), pose: join(wave, 'pose.json'), out: join(dir, 'out.json'),
    name: 'constructor', coco: false, profile: 'spine', minScore: .3, flip: 'off', short: 'off',
    bends: 'refuse', bendTolerance: 0, switchTolerance: 25, switchMin: .25, switchAt: 'first',
  };
  const alias = join(dir, 'map.json');
  symlinkSync(args.map, alias);
  expect(readRunInputs({ ...args, map: alias }).times.length).toBeGreaterThan(0);
  const folder = join(dir, 'folder');
  mkdirSync(folder);
  expect(() => readRunInputs({ ...args, map: folder, pose: folder, merge: folder, contactKeysFile: folder, clothTrackFile: folder }))
    .toThrow(/ARG_PATH: --map .*regular file[^\n]*\nARG_PATH: --pose .*regular file[^\n]*\nARG_PATH: --merge .*regular file[^\n]*\nARG_PATH: --contact-keys .*regular file[^\n]*\nARG_PATH: --cloth-track .*regular file/);
}));
