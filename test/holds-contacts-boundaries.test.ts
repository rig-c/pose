import { expect, test } from 'bun:test';
import { holdRegions, holdStill } from '../src/clean-holds.ts';
import type { Body18 } from '../src/joints.ts';
import type { Series } from '../src/clean-model.ts';
import { CONTACT_KEYS_SPEC, contactKeysLines, contactKeysOf, readContactKeys, type ContactKeys } from '../src/contacts.ts';
import type { Feet, SupportSignal } from '../src/legs-model.ts';

function read(keys: ContactKeys['keys'], frames = 3) {
  return readContactKeys(JSON.stringify({ spec: CONTACT_KEYS_SPEC, keys }), 'sheet', frames);
}

function feet(support: Feet['support'] = [null, null, null]): Feet {
  return { support, legLength: { l: 1, r: 1 }, supports: [], changes: [], steps: [], jumps: [] };
}

test('#338: a single-foot key between sampled both frames starts a new landing even when unreached', () => {
  const landing = (middle: ContactKeys['keys']) => contactKeysOf(feet(), read([
    { frame: 0, side: 'l' }, { frame: 1, side: 'both' }, ...middle, { frame: 1.2, side: 'both' },
  ]));
  expect(landing([]).support).toEqual(['l', 'r', 'r']);
  const split = landing([{ frame: 1.1, side: 'r' }]);
  expect(split.contactKeys!.unreached).toEqual([1.1]);
  expect(split.support).toEqual(['l', 'r', 'l']);
  expect(split.changes.at(-1)).toEqual({ frame: 2, from: 'r', to: 'l' });
  expect(contactKeysLines(split).at(-1)).toContain('stride l 2:');
  expect(landing([{ frame: 1.1, side: 'none' }]).contactKeys!.kept).toEqual([2]);
});

test('the key reader requires a whole frame count before expanding the sheet', () => {
  const one = (n: number) => read([{ frame: 0, side: 'l' }], n);
  expect(one(1).key).toEqual(['l']);
  expect(() => one(1.5)).toThrow(/CONTACT_KEYS: sheet.*1\.5/);
  for (const n of [0, NaN]) expect(() => one(n)).toThrow(/CONTACT_KEYS: sheet.*frame count/);
});

test('contact overrides distinguish explicit null from holes and inherited support', () => {
  const sheet = read([{ frame: 1, side: 'both' }]);
  expect(contactKeysOf(feet(['r', null, null]), sheet).support).toEqual(['r', 'r', 'r']);
  expect(contactKeysOf(feet(), sheet).contactKeys!.kept).toEqual([1, 2]);
  const inherited = Object.create({ support: ['r', null, null] }) as Feet;
  expect(() => contactKeysOf(feet(new Array(3)), sheet)).toThrow(/CONTACT_KEYS: .*support.*0/);
  expect(() => contactKeysOf(inherited, sheet)).toThrow(/CONTACT_KEYS: .*support/);
});

test('a partial, sparse or contradictory projection cannot silently remove a contact', () => {
  const sheet = read([{ frame: 1, side: 'none' }]);
  const apply = (input: ContactKeys) => contactKeysOf(feet(['r', 'r', 'r']), input);
  expect(apply(sheet).support).toEqual(['r', null, null]);
  for (const key of [[null, 'none'], new Array(3), [null, 'none', 'l']] as ContactKeys['key'][]) {
    expect(() => apply({ ...sheet, key })).toThrow(/CONTACT_KEYS: .*key/);
  }
  for (const keys of [[], new Array(1), [Object.create(sheet.keys[0]!)]]) {
    expect(() => apply({ ...sheet, keys })).toThrow(/CONTACT_KEYS: .*keys/);
  }
});

test('stride lines distinguish optional height fallback from invalid signal names and spans', () => {
  const f = contactKeysOf(feet(['r', null, null]), read([{ frame: 1, side: 'none' }]));
  expect(contactKeysLines(f)[1]).toContain('ankle height 1');
  const lines = (value: string) => contactKeysLines({ ...f, signal: { by: [value] } as SupportSignal });
  expect(lines('speed')[1]).toContain('ankle vertical speed 1');
  for (const value of ['__proto__', 'constructor', 'unknown']) expect(() => lines(value)).toThrow(/CONTACT_KEYS: .*signal.*0/);
  expect(() => contactKeysLines({ ...f, supports: [{ side: 'r', frames: [0, 3] }] })).toThrow(/CONTACT_KEYS: .*support/);
});

test('contact run clipping preserves the prefix and refuses holes or reversed endpoints', () => {
  const sheet = read([{ frame: 1, side: 'l' }]);
  const apply = (tracked: Feet['tracked']) => contactKeysOf({ ...feet(), tracked }, sheet);
  expect(apply([{ side: 'r', frames: [0, 2] }]).tracked).toEqual([{ side: 'r', frames: [0, 0] }]);
  expect(() => apply(new Array(1))).toThrow(/CONTACT_KEYS: .*tracked/);
  expect(() => apply([{ side: 'r', frames: [2, 1] }])).toThrow(/CONTACT_KEYS: .*tracked/);
});

const pair: Series = [[0, 0], [0, 0]];
function hold(xs: Series, times = [0, .25], trunk = 1, speed = 1, reach = 1, seconds = .5) {
  return holdStill(new Map<Body18, Series>([['neck', xs]]), times, trunk, speed, reach, false, seconds);
}

test('empty holds, missing positions and unknown singleton speeds remain distinct', () => {
  expect(hold([], []).holds).toEqual([]);
  expect(hold([null, null]).held.get('neck')).toEqual([null, null]);
  expect(hold([[0, 0]], [0], 1, 1, 1, 0).holds).toEqual([]);
  expect(hold(pair).holds[0]!.seconds).toBe(.5);
});

test('holds require aligned own positions and strictly increasing finite times', () => {
  for (const xs of [new Array(2), [[0, 0]], [[NaN, 0], null], [Object.create([1, 2]), null]] as Series[]) {
    expect(() => hold(xs)).toThrow(/CLEAN_HOLD: .*neck/);
  }
  for (const times of [new Array(2), [1, 1], [0, Infinity], [-1, 0]]) {
    expect(() => hold(pair, times)).toThrow(/CLEAN_HOLD: .*time/);
  }
  expect(hold(pair, [1, 1.25]).holds).toHaveLength(1);
});

test('hold parameters refuse nonfinite or degenerate divisors and thresholds', () => {
  for (const bad of [0, -1, Infinity, NaN]) {
    expect(() => hold(pair, undefined, bad)).toThrow('CLEAN_TRUNK');
    expect(() => hold(pair, undefined, 1, bad)).toThrow(/CLEAN_HOLD: .*speed/);
    expect(() => hold(pair, undefined, 1, 1, bad)).toThrow(/CLEAN_HOLD: .*reach/);
  }
  expect(() => hold(pair, undefined, 1, 1, 1, NaN)).toThrow(/CLEAN_HOLD: .*minSeconds/);
  expect(hold(pair, undefined, 1, 1, 1, 0).holds).toHaveLength(1);
});

test('finite speed inputs cannot overflow silently', () => {
  expect(hold([[1e100, 0], [1e100, 0]]).holds[0]!.reach).toBe(0);
  expect(() => hold([[0, 0], [1, 0]], undefined, Number.MIN_VALUE)).toThrow(/CLEAN_HOLD: .*neck.*speed/);
});

test('a finite pair can overflow the even span median', () => {
  expect(() => hold([[1e308, 0], [1e308, 0]])).toThrow(/CLEAN_HOLD: .*neck.*reach/);
});

test('the last interval must stay finite at microsecond precision', () => {
  expect(() => hold(pair, [0, 1e305])).toThrow(/CLEAN_HOLD: .*seconds/);
});

test('overflow in the second difference cannot become a null jitter reading', () => {
  const shake = (y: number) => hold([[0, 0], [0, y], [0, 0]], [0, .25, .5], 1e308, 2, 2);
  expect(shake(1e100).holds[0]!.jitter.before).toBe(2e100);
  expect(() => shake(1e308)).toThrow(/CLEAN_HOLD: .*neck.*jitter/);
});

test('hold regions merge touching spans, never holes, inherited or reversed bounds', () => {
  expect(holdRegions([])).toEqual([]);
  expect(holdRegions([{ frames: [2, 3] }, { frames: [0, 1] }])).toEqual([[0, 3]]);
  expect(() => holdRegions(new Array(1))).toThrow('CLEAN_HOLD');
  expect(() => holdRegions([Object.create({ frames: [0, 1] })])).toThrow('CLEAN_HOLD');
  for (const frames of [[2, 1], [0, Infinity], [-1, 2], [0, 1.5]] as [number, number][]) {
    expect(() => holdRegions([{ frames }])).toThrow('CLEAN_HOLD');
  }
});

test('seams skip missing positions but refuse an overflowing step across the gap', () => {
  const seam = (trunk: number) => hold([[8e307, 0], [8e307, 0], null, [-8e307, 0], [-8e307, 0]], [0, 1, 2, 3, 4], trunk);
  expect(seam(2).held.get('neck')![2]).toBeNull();
  expect(seam(2).seams[0]!.step).toBe(8e307);
  expect(() => seam(.1)).toThrow(/CLEAN_HOLD: .*neck.*step/);
});

test('a blend across a gap refuses a nonfinite position', () => {
  const blend = (x: number) => hold([[8e307, 0], [8e307, 0], null, null, null, [x, 0]], [0, 1, 2, 3, 4, 5]);
  expect(blend(8e307).held.get('neck')![5]).toEqual([8e307, 0]);
  expect(() => blend(-1.1e308)).toThrow(/CLEAN_HOLD: .*neck.*frame 5/);
});

test('a replant inside the cover is cut and invalid replant frames are refused', () => {
  const apply = (replant: number | null) => contactKeysOf({
    ...feet(), steps: [{ side: 'r', frames: [0, 0], replant, to: null }],
  }, read([{ frame: 1, side: 'l' }]));
  expect(apply(1).steps[0]!.replant).toBeNull();
  expect(apply(null).steps[0]!.replant).toBeNull();
  for (const bad of [NaN, Infinity, .5, 3]) expect(() => apply(bad)).toThrow(/CONTACT_KEYS: .*replant/);
});

test('missing report samples cannot claim a signal or invent flight on a supporting frame', () => {
  const f = contactKeysOf(feet(['r', null, null]), read([{ frame: 1, side: 'l' }]));
  const c = f.contactKeys!;
  expect(contactKeysLines(f)[1]).toContain('the reading without keys names the same');
  expect(() => contactKeysLines({ ...f, contactKeys: { ...c, keyed: new Array<boolean>(3) } })).toThrow(/CONTACT_KEYS: .*keyed/);
  expect(() => contactKeysLines({ ...f, contactKeys: { ...c, before: new Array<null>(3) } })).toThrow(/CONTACT_KEYS: .*before/);
});

test('the face group stays unheld without its peers and ignores prototype names in a map', () => {
  const series = new Map<Body18, Series>([['nose', pair], ['neck', pair]]);
  for (const name of ['__proto__', 'constructor']) series.set(name as Body18, pair);
  const result = holdStill(series, [0, .25], 1, 1, 1, false);
  expect([...result.held.keys()]).toEqual(['nose', 'neck']);
  expect(result.holds.map(h => h.joint)).toEqual(['neck']);
  expect(result.unheld).toEqual([{ joint: 'nose', frames: [0, 1], test: 'span', value: 0 }]);
});
