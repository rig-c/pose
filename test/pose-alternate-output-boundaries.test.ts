import { expect, test } from 'bun:test';
import { readAlternates } from '../src/map-alternates.ts';
import type { Chain } from '../src/map-model.ts';
import { POSE_SPACE, POSE_SPEC_DEPTH } from '../src/pose-model.ts';
import { readPoseSequence } from '../src/pose-reader.ts';
import { writePoseSequence } from '../src/pose-writer.ts';
import { Problems } from '../src/problems.ts';
import { bendGroupLine, bendGroups, type BendEvent } from '../src/retarget.ts';

const frame = { t: 0, people: [] };
const sequence = { spec: POSE_SPEC_DEPTH, space: POSE_SPACE, source: 'test', width: 1, height: 1, frames: [frame] };
const read = (text: string) => readPoseSequence(text, 'sequence');
const atFrame = (fields: Record<string, unknown>) => read(JSON.stringify({ ...sequence, frames: [{ ...frame, ...fields }] }));

test('a complete document parses, a truncated one names the JSON failure', () => {
  const text = JSON.stringify(sequence);
  expect(read(text).frames).toEqual([frame]);
  expect(() => read(text.slice(0, -1))).toThrow('POSE_JSON');
});

test('bones and layers are outside the frame schema even with depth', () => {
  expect(atFrame({ depth: {} }).frames[0]!.depth).toEqual({});
  for (const key of ['bones', 'layers']) {
    expect(() => atFrame({ depth: {}, [key]: [] })).toThrow(new RegExp('POSE_KEYS:.*' + key));
  }
});

test('times must increase even at zero and stay finite after JSON parsing', () => {
  const pair = (t: number) => JSON.stringify({ ...sequence, frames: [frame, { ...frame, t }] });
  expect(read(pair(Number.MIN_VALUE)).frames[1]!.t).toBe(Number.MIN_VALUE);
  expect(() => read(pair(0))).toThrow('POSE_TIME');
  expect(() => read(pair(1).replace('"t":1', '"t":1e400'))).toThrow('POSE_TIME');
});

test('depth rounds once at output and rejects a negative ratio', () => {
  const depth = (ratio: number) => atFrame({ depth: { r_thigh: { ratio, sign: 0, source: 'measured' } } });
  expect(() => depth(-Number.MIN_VALUE)).toThrow('POSE_DEPTH');
  const text = writePoseSequence(depth(0.0006));
  expect(read(text).frames[0]!.depth!.r_thigh!.ratio).toBe(0.001);
  expect(writePoseSequence(read(text))).toBe(text);
});

const arm: Chain = {
  name: 'arm', bones: ['upper', 'lower'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'],
  aim: ['x', 'x'], bend: 'free', reach: false, range: {},
};
const pose = { r_shoulder: [0, 0], r_elbow: [1, 0], r_wrist: [2, 0] };
const set = { name: 'hand', chains: [arm.name], slots: { hand: 'open' }, pose, drawn: { upper: 0, lower: 90 } };

function sets(raw: unknown[], chain = arm) {
  const p = new Problems();
  const result = readAlternates(p, 'map', raw, [chain], null);
  p.throwIfAny();
  return result;
}

for (const key of ['constructor', '__proto__', 'toString']) {
  test(`${key} is a person ID but not a joint or depth segment`, () => {
    const person = (joint: string) => atFrame({ people: [{ id: key, joints: { [joint]: { state: 'missing' } } }] });
    expect(person('neck').frames[0]!.people[0]!.id).toBe(key);
    expect(() => person(key)).toThrow('POSE_JOINT_NAME');
    const segment = (name: string) => atFrame({ depth: { [name]: { ratio: 0, sign: 1, source: 'measured' } } });
    expect(segment('r_thigh').frames[0]!.depth!.r_thigh!.ratio).toBe(0);
    expect(() => segment(key)).toThrow('POSE_DEPTH');
  });

  test(`${key} must be an own drawn bone to anchor a chain or limit a turn`, () => {
    const chain = { ...arm, bones: [key, 'lower'] };
    const alt = { ...set, slots: { [key]: 'open' }, drawn: { [key]: 0, lower: 90 }, anchor: 'arm', turn: { [key]: [0, 0] } };
    const [result] = sets([alt], chain);
    expect(Object.hasOwn(result!.slots, key)).toBe(true);
    expect(result!.turn[key]).toEqual([0, 0]);
    expect(result!.anchor).toEqual(['arm']);
    expect(() => sets([{ ...alt, drawn: { lower: 90 } }], chain)).toThrow('MAP_ALT_TURN');
    expect(() => sets([{ ...alt, drawn: { lower: 90 }, turn: {} }], chain)).toThrow('MAP_ALT_ANCHOR');
  });
}

test('set names and anchor lists reject duplicates', () => {
  const anchored = { ...set, anchor: ['arm'] };
  expect(sets([anchored, { ...set, name: 'other' }])).toHaveLength(2);
  expect(() => sets([anchored, set])).toThrow('MAP_ALT_NAME');
  expect(() => sets([{ ...set, anchor: ['arm', 'arm'] }])).toThrow('MAP_ALT_ANCHOR');
});

test('a cyclic bind can wrap once and span exactly the cycle', () => {
  const bind = (last: number) => sets([{ ...set, bind: { cycle: 3, at: [[2, last]] } }]);
  expect(bind(4)[0]!.bind!.at).toEqual([[2, 4]]);
  expect(() => bind(5)).toThrow('MAP_ALT_BIND');
  expect(() => bind(1)).toThrow('MAP_ALT_BIND');
});

test('a wrist exactly one hip width away qualifies, a collapsed hip does not', () => {
  const place = (x: number) => sets([{ ...set, place: 'by-hip', pose: { ...pose, r_hip: [-1, 0], l_hip: [x, 0] } }]);
  expect(place(1)[0]!.place!.chains).toEqual(['arm']);
  expect(() => place(-1)).toThrow('MAP_ALT_PLACE');
});

test('a single refusal names one frame and the remedy, a clamp omits the remedy', () => {
  const event: BendEvent = { chain: 'constructor', joint: 'r_elbow', frame: 0, t: 0, angle: -1, side: 1, rest: 10 };
  const [group] = bendGroups([event]);
  const refusal = bendGroupLine(group!, 'refuse');
  expect(refusal).toContain('1 frame(s) in 1 run(s), frame 0 (t=0.000s)');
  expect(refusal).toContain('state "bend": "free" on chain "constructor"');
  const clamp = bendGroupLine(group!, 'clamp');
  expect(clamp).toContain('clamped straight');
  expect(clamp).not.toContain('state "bend": "free"');
});
