import { expect, test } from 'bun:test';
import { boneIdentity, keyedBy, loopTrack, mergeProblems, readIdle, type RigcTrack } from '../src/idle.ts';
import { keyGroups } from '../src/layout.ts';
import { bridgeGestures } from '../src/retarget-bridges.ts';

const names = ['constructor', '__proto__', 'toString'];
const rotate = (bone: string, times = [0, 1]): RigcTrack => ({
  bone, property: 'rotate', keys: times.map((t) => ({ t, v: [t] })),
});
const loop = (times: number[], d = 1, t = 2) => loopTrack(rotate('arm', times), d, t, {}, () => [0]);

test('an idle needs a positive finite period and a finite cut, including a cut at zero', () => {
  expect(loop([0, 1], 1, 0)).toHaveProperty('track.keys', [{ t: 0, v: [0] }]);
  for (const d of [0, -1, NaN, Infinity, -Infinity]) expect(loop([0], d)).toHaveProperty('reason');
  for (const t of [-1, NaN, Infinity, -Infinity]) expect(loop([0], 1, t)).toHaveProperty('reason');
});

test('only nonempty tracks with strictly increasing times inside the cycle can loop', () => {
  expect(loop([0, 0.5, 1])).toHaveProperty('track');
  for (const times of [[], [0, 0], [1, 0], [NaN], [-1], [0, 1.1]]) expect(loop(times)).toHaveProperty('reason');
});

test('a rejected loop is recorded and never carried', () => {
  const carry = (times: number[]) => readIdle('idle', 'dance', { duration: 1, tracks: [rotate('arm', times)] },
    [], 2, { groups: {}, easings: {} }, () => [0], true);
  expect(carry([0, 1]).carriedTracks).toHaveLength(1);
  const invalid = carry([0, 0]);
  expect(invalid.carriedTracks).toHaveLength(0);
  expect(invalid.dropped[0]!.notCarried).toContain('keys[1]');
});

test('only own group names resolve to bones, even when both names exist on Object.prototype', () => {
  for (const name of names) {
    const group = { group: name, property: 'rotate', keys: [{ t: 0, v: [0] }] };
    const groups = { [name]: [name] };
    expect(keyedBy([group], {}).size).toBe(0);
    expect(mergeProblems([rotate(name)], 'fragment', 'dance', [group], 1, groups).map((p) => p.code)).toEqual(['MERGE_CONFLICT']);
    expect(mergeProblems([rotate('other')], 'fragment', 'dance', [group], 1, groups)).toEqual([]);
  }
});

test('inherited property names have no numeric setup identity or implicit channels', () => {
  expect(boneIdentity('scale', 2)).toEqual([1, 1]);
  for (const property of names) {
    expect(boneIdentity(property, 1)).toBeUndefined();
    expect([...keyedBy([{ ...rotate('arm'), property }], {}).keys()]).toEqual([`bone:arm:${property}`]);
  }
});

test('RGB on the same slot preserves idle alpha and names the overlapping channel', () => {
  for (const slot of [...names, 'face:highlight']) {
    const rgba = { slot, property: 'rgba', keys: [{ t: 0, v: [1, 1, 1, 0.25] }] };
    const rgb = { slot, property: 'rgb', keys: [{ t: 0, v: [0, 0, 0] }] };
    const result = readIdle('idle', 'dance', { duration: 1, tracks: [rgba] }, [rgb], 1, { groups: {}, easings: {} }, () => undefined, true);
    expect(result.carriedTracks[0]).toMatchObject({ slot, property: 'alpha' });
    expect(result.carriedTracks[0]!.keys[0]!.v).toEqual([0.25]);
    expect(mergeProblems([rgba], 'fragment', 'dance', [rgb], 1, {})[0]!.text).toContain('channel "rgb"');
    expect(mergeProblems([rgba], 'fragment', 'dance', [{ ...rgb, slot: 'other' }], 1, {})).toEqual([]);
  }
});

// Only the short-span pass runs. No alternate set is shown or solved.
function bridge(frames: [number, number], covered: boolean[]) {
  type Args = Parameters<typeof bridgeGestures>;
  const angles = [170, 0, -170];
  const chain = 'constructor';
  const bone = '__proto__';
  const input = { n: angles.length, opts: { short: 0.2 }, map: { chains: [{ name: chain, bones: [bone] }] } };
  const direct = { targets: new Map([[bone, angles]]), short: [{ chain, bone, frames, step: 0 }] };
  const alternates = { covered: new Map([[chain, covered]]), sw: { switches: [] } };
  bridgeGestures(input as Args[0], direct as Args[1], {} as Args[2], alternates as unknown as Args[3], {} as Args[4]);
  return angles;
}

test('gesture bridges need two endpoints and one covered neighbour to take the short arc', () => {
  const covered = [true, false, false];
  expect(Math.abs(bridge([1, 1], covered)[1]!)).toBe(180);
  for (const span of [[0, 1], [1, 2]] as const) expect(bridge([...span], covered)).toEqual([170, 0, -170]);
  expect(bridge([1, 1], [false, false, false])).toEqual([170, 0, -170]);
  expect(bridge([1, 1], [true, false, true])).toEqual([170, 0, -170]);
});

function forearm(slot: string, ratio: number, sign: -1 | 0 | 1, missing = false) {
  return keyGroups({ pairs: [], keys: [], spans: [] }, [{
    group: { limb: 'arm', parts: [slot], depth: 'r_forearm', against: 'trunk', setup: 'before',
      slots: [slot], target: ['chest'], keyed: true, tie: null },
    front: [{ slot, offset: 1 }], back: [], lo: 0, hi: 1,
  }], [{ r_elbow: { state: 'observed', at: [0, 0] }, r_wrist: missing ? { state: 'missing' } : { state: 'observed', at: [95, 0] } }],
  [{ r_forearm: { ratio, sign, source: 'measured' } }], [0], [{ name: slot }, { name: 'chest' }]);
}

test('the forearm moves at the positive tie but stays at setup just below it or behind', () => {
  for (const slot of names) {
    const atTie = forearm(slot, 0.95, 1);
    expect(atTie.groups[0]!.depthPx[0]).toBe(atTie.groups[0]!.tie);
    expect(atTie.reading.keys[0]!.offsets).toEqual([{ slot, offset: 1 }]);
    expect(forearm(slot, 0.951, 1).reading.keys).toEqual([]);
    expect(forearm(slot, 0.95, -1).reading.keys).toEqual([]);
  }
});

test('a missing wrist or unreadable rest length cannot supply a front key', () => {
  expect(forearm('arm', 0.8, 1).groups[0]!.frames.front).toBe(1);
  for (const unread of [forearm('arm', 0.8, 1, true), forearm('arm', 0, 0)]) {
    expect(unread.groups[0]!.frames.unread).toBe(1);
    expect(unread.reading.keys).toEqual([]);
  }
});
