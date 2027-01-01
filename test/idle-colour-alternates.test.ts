import { expect, test } from 'bun:test';
import { foldRgbIntoTwoColour, sliceTrackChannels } from '../src/idle-colour.ts';
import { readIdle, type RigcKey, type RigcTrack } from '../src/idle.ts';
import { byHipChains, readAlternates } from '../src/map-alternates.ts';
import type { Chain } from '../src/map-model.ts';
import { Problems } from '../src/problems.ts';

const black = [0, 0, 0];
const white = [1, 1, 1];
const track = (property: string, keys: RigcKey[]): RigcTrack => ({ slot: 'constructor', property, keys });
const rgb = track('rgb', [{ t: 0, v: black }, { t: 1, v: white }]);
const two = track('rgb2', [{ t: 0, v: [...white, ...black] }, { t: 1, v: [...black, ...white] }]);
const fold = (keys: RigcKey[]) => foldRgbIntoTwoColour(two, track('rgb', keys), {});

test('slice takes the matching four handles per channel and refuses a truncated or empty window', () => {
  const curve = Array.from({ length: 16 }, (_, i) => i / 16);
  const rgba = track('rgba', [{ t: 0, v: [...white, 0.5], curve }, { t: 1, v: [...white, 1] }]);
  const alpha = (start: number, end: number, source = rgba) => sliceTrackChannels(source, 'alpha', start, end);
  expect(alpha(3, 4).keys[0]).toEqual({ t: 0, v: [0.5], curve: curve.slice(12) });
  for (const [a, b] of [[-1, 0], [3, 3], [2.5, 4], [3, 5], [NaN, 4]]) {
    expect(() => alpha(a!, b!)).toThrow(/IDLE_COLOUR/);
  }
  expect(() => alpha(3, 4, track('rgba', [{ t: 0, v: [...white, 1], curve: curve.slice(1) }, rgba.keys[1]!]))).toThrow(/IDLE_COLOUR/);
});

test('fold requires a nonempty, dense, ordered pair of colour tracks', () => {
  expect(fold(rgb.keys)).toHaveProperty('track.keys.1.v', [...white, ...white]);
  for (const keys of [[], Array<RigcKey>(1), rgb.keys.slice().reverse(), [rgb.keys[0]!, rgb.keys[0]!]]) {
    expect(fold(keys)).toHaveProperty('reason');
    expect(foldRgbIntoTwoColour(track('rgb2', keys), rgb, {})).toHaveProperty('reason');
  }
  for (const t of [-1, Infinity, NaN, Number.MAX_VALUE]) expect(fold([{ t, v: white }])).toHaveProperty('reason');
  expect(foldRgbIntoTwoColour({ ...two, property: 'rgba2' }, rgb, {})).toHaveProperty('reason');
  expect(foldRgbIntoTwoColour(two, { ...rgb, slot: 'other' }, {})).toHaveProperty('reason');
});

test('fold requires matching own nonempty slot names on both tracks', () => {
  const pair = (slot: unknown) => foldRgbIntoTwoColour({ ...two, slot }, { ...rgb, slot }, {});
  expect(pair('__proto__')).toHaveProperty('track.slot', '__proto__');
  const bare = ({ property, keys }: RigcTrack) => ({ property, keys });
  expect(foldRgbIntoTwoColour(bare(two), bare(rgb), {})).toHaveProperty('reason');
  for (const slot of ['', 1, null, undefined, {}]) expect(pair(slot)).toHaveProperty('reason');
  const inherit = (tr: RigcTrack): RigcTrack => Object.assign(Object.create({ slot: tr.slot }), bare(tr));
  expect(foldRgbIntoTwoColour(inherit(two), rgb, {})).toHaveProperty('reason');
  expect(foldRgbIntoTwoColour(two, inherit(rgb), {})).toHaveProperty('reason');
});

test('track property and keys must survive own-field copying', () => {
  expect(foldRgbIntoTwoColour(two, rgb, {})).toHaveProperty('track');
  for (const field of ['property', 'keys'] as const) {
    const inherit = (tr: RigcTrack): RigcTrack => Object.assign(Object.create({ [field]: tr[field] }),
      { slot: tr.slot }, field === 'property' ? { keys: tr.keys } : { property: tr.property });
    expect(foldRgbIntoTwoColour(inherit(two), rgb, {})).toHaveProperty('reason');
    expect(foldRgbIntoTwoColour(two, inherit(rgb), {})).toHaveProperty('reason');
  }
});

test('inherited interpolation is refused before a spread can silently make it linear', () => {
  const flat = track('rgb2', [two.keys[0]!, { ...two.keys[0]!, t: 1 }]);
  const merge = (key: RigcKey) => foldRgbIntoTwoColour(flat, track('rgb', [key, rgb.keys[1]!]), {});
  for (const shape of [{ ease: 'stepped' }, { curve: Array(12).fill(0) }]) {
    const field = 'ease' in shape ? 'ease' : 'curve';
    expect(merge({ ...rgb.keys[0]!, ...shape })).toHaveProperty(`track.keys.0.${field}`);
    const inherited: RigcKey = Object.assign(Object.create(shape), rgb.keys[0]);
    expect(merge(inherited)).toHaveProperty('reason', expect.stringContaining(field));
    expect(() => sliceTrackChannels(track('rgb', [inherited, rgb.keys[1]!]), 'rgb', 0, 3)).toThrow('IDLE_COLOUR');
  }
});

test('a single track must still increase after six-decimal rounding', () => {
  const pair = (t: number) => [rgb.keys[0]!, { t, v: white }];
  expect(fold(pair(0.0000005))).toHaveProperty('track');
  const matching = track('rgb2', [two.keys[0]!, { ...two.keys[1]!, t: 0.0000004 }]);
  expect(foldRgbIntoTwoColour(matching, track('rgb', pair(0.0000004)), {})).toHaveProperty('reason');
  expect(fold(pair(0.0000004))).toHaveProperty('reason', expect.stringContaining('motion precision'));
  expect(() => sliceTrackChannels(track('rgb', pair(0.0000004)), 'rgb', 0, 3)).toThrow('motion precision');
});

test('an invalid RGB key reaches notCarried and leaves the original track in place', () => {
  const carry = (v: unknown) => readIdle('idle', 'dance', { duration: 1, tracks: [two] },
    [track('rgb', [{ t: 0, v }])], 1, { groups: {}, easings: {} }, () => undefined, true);
  expect(carry(black).ownTracks).toEqual([]);
  for (const v of [null, [], [0, 1], [1, 1, 1, 1], Array(3), [0, Infinity, 0], [0, 1, NaN]]) {
    const result = carry(v);
    expect(result.dropped[0]!.notCarried).toContain('keys[0]');
    expect(result.carriedTracks).toEqual([]);
    expect(result.ownTracks).toHaveLength(1);
  }
});

test('coincident and split easing handles must be own finite tuples and stay finite after expansion', () => {
  for (const ease of ['constructor', '__proto__']) {
    for (const t of [0.5, 1]) {
      const source = track('rgb', [{ t: 0, v: black, ease }, { t: 1, v: white }]);
      const idle = track('rgb2', [two.keys[0]!, { ...two.keys[1]!, t }]);
      const merge = (h: number[]) => foldRgbIntoTwoColour(idle, source, { [ease]: h });
      expect(merge([0, 0, 1, 1])).toHaveProperty('track.keys.0.curve.length', 24);
      expect(foldRgbIntoTwoColour(idle, source, {})).toHaveProperty('reason', expect.stringContaining(ease));
      for (const h of [Array<number>(4), [0, 0, 1, Infinity], [0, Number.MAX_VALUE, 1, 1]]) {
        expect(merge(h)).toHaveProperty('reason');
      }
    }
  }
});

test('a split preserves raw stepped holds and refuses malformed curves and interpolated overflow', () => {
  const end = { t: 1, v: white };
  const merge = (curve: unknown) => fold([{ t: 0, v: black, curve } as RigcKey, end]);
  expect(merge(Array(12).fill(0))).toHaveProperty('track');
  for (const curve of [[], Array(12), Array(12).fill(NaN), 'invalid', 'stepped']) expect(merge(curve)).toHaveProperty('reason');
  const middle = track('rgb2', [{ t: 0.5, v: [...white, ...black] }]);
  const split = (n: number) => foldRgbIntoTwoColour(middle, track('rgb', [{ t: 0, v: [n, 0, 0] }, { t: 1, v: [-n, 0, 0] }]), {});
  expect(split(0)).toHaveProperty('track.keys.1.v', [...black, ...black]);
  expect(split(Number.MAX_VALUE)).toHaveProperty('reason');
  const stepped = track('rgb', [{ t: 0, v: black, curve: 'stepped' } as unknown as RigcKey, end]);
  expect(foldRgbIntoTwoColour(middle, stepped, {})).toHaveProperty('track.keys.1.ease', 'stepped');
});

test('coincident sub-microsecond inputs do not create extra keys or lose either endpoint', () => {
  const t = 1 / 3;
  const union = foldRgbIntoTwoColour(track('rgb2', [{ ...two.keys[0]!, t }]), track('rgb', [{ t, v: black }]), {});
  expect(union).toHaveProperty('track.keys', [{ t, v: [...black, ...black] }]);
  const rounded = foldRgbIntoTwoColour(track('rgb2', [{ ...two.keys[0]!, t: 0.333333 }]), track('rgb', [{ t, v: black }]), {});
  expect(rounded).toHaveProperty('track.keys', [{ t: 0.333333, v: [...black, ...black] }]);
});

const arm: Chain = {
  name: '__proto__', bones: ['constructor', '__proto__'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'],
  aim: ['x', 'x'], bend: 'free', reach: false, range: {},
};
const pose = { r_shoulder: [0, 0], r_elbow: [1, 0], r_wrist: [2, 0] };
const set = { name: 'hand', chains: [arm.name], slots: { ['__proto__']: 'open' }, pose, drawn: { constructor: 0, ['__proto__']: 0 } };
function read(raw: unknown[]) {
  const p = new Problems();
  const result = readAlternates(p, 'map', raw, [arm], null);
  return { codes: p.list.map(x => x.code), result };
}

test('collector keeps good siblings and never returns a bad set as an unrestricted alternate', () => {
  expect(read([])).toEqual({ codes: [], result: [] });
  const { codes, result } = read([{ ...set, frames: [], place: 'other', hides: ['__proto__'] }, { ...set, name: 'next' }]);
  expect(codes).toEqual(['MAP_ALT_HIDES', 'MAP_ALT_FRAMES', 'MAP_ALT_PLACE']);
  expect(result.map(x => x.name)).toEqual(['next']);
  expect(read(Array(1)).codes).toEqual(['MAP_ALT_SHAPE']);
  const swing = { ...set, phase: 'right-step', swing: 'forward' };
  expect(read([swing, { ...swing, name: 'other', place: false }]).codes).toEqual(['MAP_ALT_PLACE', 'MAP_SWING_OVERLAP']);
  expect(read([{ ...set, bind: [], phase: 'left-step', frames: [] }]).codes).toEqual([
    'MAP_ALT_FRAMES', 'MAP_ALT_BIND', 'MAP_ALT_BIND', 'MAP_ALT_BIND',
  ]);
});

test('frame windows and cycle-relative binds require dense safe integer pairs', () => {
  const max = Number.MAX_SAFE_INTEGER;
  expect(read([{ ...set, frames: [[0, max]] }]).codes).toEqual([]);
  expect(read([{ ...set, bind: { cycle: 2, at: [[1, 2]] } }]).codes).toEqual([]);
  for (const windows of [Array(1), [[0, max + 1]], [[0, Infinity]], [Array(2)]]) {
    expect(read([{ ...set, frames: windows }])).toEqual({ codes: ['MAP_ALT_FRAMES'], result: [] });
    for (const bind of [windows, { cycle: 2, at: windows }]) {
      expect(read([{ ...set, bind }])).toEqual({ codes: ['MAP_ALT_BIND'], result: [] });
    }
  }
  expect(read([{ ...set, bind: { cycle: max + 1, at: [[0, 0]] } }]).codes).toEqual(['MAP_ALT_BIND']);
});

test('only own declarations count, including prototype names as slots, chains and drawn bones', () => {
  const valid = read([{ ...set, support: arm.name, hides: ['constructor'] }]);
  expect(valid.codes).toEqual([]);
  expect(valid.result[0]!.slots['__proto__']).toBe('open');
  expect(valid.result[0]!.support).toEqual([arm.name]);
  expect(read([Object.create(set)]).codes).toContain('MAP_ALT_NAME');
  expect(read([{ ...set, bind: Object.create({ cycle: 2, at: [[1, 1]] }) }]).codes).toContain('MAP_ALT_BIND');
  expect(read([{ ...set, anchor: arm.name, drawn: Object.create(set.drawn) }]).codes).toContain('MAP_ALT_ANCHOR');
  for (const key of ['hides', 'chains', 'support', 'anchor']) {
    expect(read([{ ...set, [key]: Array(1) }]).result).toEqual([]);
  }
});

test('missing pair elements and overflowing segment lengths never reach alternate art', () => {
  const pair = Array(2);
  expect(read([set]).codes).toEqual([]);
  const bad = read([{ ...set, pose: { ...pose, r_elbow: pair }, offsets: { constructor: pair }, turn: { constructor: pair } }]);
  expect(bad.codes).toEqual(['MAP_ALT_POSE', 'MAP_ALT_OFFSET', 'MAP_ALT_TURN']);
  expect(bad.result).toEqual([]);
  const n = Number.MAX_VALUE;
  expect(read([{ ...set, pose: { ...pose, r_shoulder: [-n, 0], r_elbow: [n, 0] } }]).codes).toContain('MAP_ALT_POSE');
});

test('hip placement distinguishes a wrist at the boundary from inherited or overflowing geometry', () => {
  const hips = { r_hip: [-1, 0], l_hip: [1, 0], r_wrist: [2, 0] } as const;
  expect(byHipChains(hips, [arm])).toHaveProperty('chains', [arm.name]);
  expect(byHipChains(Object.create(hips), [arm])).toHaveProperty('problem');
  const n = Number.MAX_VALUE;
  expect(byHipChains({ ...hips, r_hip: [-n, 0], l_hip: [n, 0] }, [arm])).toHaveProperty('problem');
  expect(byHipChains({ ...hips, r_hip: [n, 0], l_hip: [n, 1] }, [arm])).toHaveProperty('problem');
  expect(byHipChains({ ...hips, r_hip: [0, 0], l_hip: [0, 0.5], r_wrist: [n, 0] }, [arm])).toHaveProperty('problem');
  const sparse = Array<Chain>(1);
  expect(byHipChains(hips, sparse)).toHaveProperty('problem');
  const p = new Problems();
  expect(readAlternates(p, 'map', [set], sparse, null)).toEqual([]);
  expect(p.list[0]!.code).toBe('MAP_ALT_CHAIN');
});
