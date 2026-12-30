import { expect, test } from 'bun:test';
import { CONTACT_KEYS_SPEC, readContactKeys } from '../src/contacts.ts';
import { mapFaceAxis, readFace, selectYawSets } from '../src/face.ts';
import { legScaleOf } from '../src/legs.ts';
import { MAP_SPEC, readMap, resolveMap, type RigSlider } from '../src/map.ts';
import { BASE, poseDoc, readPoseSequence } from './retarget-fixture.ts';

const chain = { name: 'leg', bones: ['thigh'], joints: ['r_hip', 'r_knee'] };
const json = (value: unknown) => JSON.stringify(value).replaceAll('"overflow"', '1e999');
const read = (face: object, alternates?: object[]) =>
  readMap(json({ spec: MAP_SPEC, chains: [chain], face, alternates }), 'map');
const bone = (name: string) => ({
  name, parent: null, active: true, length: 1, rotationX: 0, rotationY: 90,
  scaleX: 1, scaleY: 1, worldX: 0, worldY: 0, a: 1, b: 0, c: 0, d: 1,
});

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`face bone, alternate slot and time slider require explicit declarations for ${name}`, () => {
    const alt = { name: 'turn', slots: { [name]: 'art' }, chains: ['leg'], pose: { r_hip: [0, 0], r_knee: [0, 1] } };
    const face = { yaw: { bone: name, range: [-10, 10] }, pitch: { slider: name } };
    const rest = new Map([['thigh', bone('thigh')]]);
    const slots = new Map([[name, { setup: null, attachments: new Set(['art']) }]]);
    const slider: RigSlider = {
      name, animation: name, duration: 2, bone: null, property: null, from: 0, to: 1, scale: 1, range: [-1, 1],
    };
    const sliders = new Map([[name, slider]]);
    const fresh = () => read(face, [alt]);
    expect(() => resolveMap(fresh(), rest, 'map', slots, undefined, sliders)).toThrow('MAP_BONE_EXISTS');
    rest.set(name, bone(name));
    expect(() => resolveMap(fresh(), rest, 'map', slots)).toThrow('MAP_SLIDER_EXISTS');
    expect(() => resolveMap(fresh(), rest, 'map', undefined, undefined, sliders)).toThrow('MAP_ALT_SLOT');
    const map = fresh();
    resolveMap(map, rest, 'map', slots, undefined, sliders);
    expect(Object.entries(map.alternates[0]!.slots)).toEqual([[name, 'art']]);
    expect(mapFaceAxis([-10, 10], map.face!.yaw!).bone).toBe(name);
    const pitch = mapFaceAxis([-16, 0, 16], map.face!.pitch!);
    expect(pitch.sliderTrack).toBe(name);
    expect(pitch.keys).toEqual([0, 1, 2]);
  });
}

test('only declared face channels map, with finite ranges spanning zero', () => {
  const yaw = { bone: 'turn', range: [-10, 10] };
  const pitch = { bone: 'nod', range: [-5, 5] };
  const face = read({ yaw, pitch }).face!;
  const result = readFace(face, [[0, 1]], [[-1, 0]], [[1, 0]], null, null);
  expect(result.yaw!.keys).toEqual([0]);
  expect(result.pitch!.keys).toEqual([0]);
  for (const key of ['blink', 'expression']) {
    expect(() => read({ yaw, pitch, [key]: { slider: key } })).toThrow('MAP_KEYS');
  }
  for (const axis of ['yaw', 'pitch']) {
    for (const range of [[0, 0], [-1, 'overflow'], [1, -1]]) {
      expect(() => read({ [axis]: { bone: axis, range } })).toThrow('MAP_FACE_RANGE');
    }
  }
});

test('yaw selection uses increasing frame times and includes the exact minimum duration', () => {
  const doc = poseDoc({ ...BASE, n: 1 });
  const frame = (doc.frames as object[])[0]!;
  const sequence = (times: unknown[]) =>
    readPoseSequence(json({ ...doc, frames: times.map(t => ({ ...frame, t })) }), 'pose');
  expect(() => sequence([])).toThrow('POSE_FRAMES');
  for (const t of [0.1, 0.05, 'overflow']) expect(() => sequence([0, 0.1, t])).toThrow('POSE_TIME');
  const times = sequence([0, 0.1, 0.2]).frames.map(f => f.t);
  const spans = (min: number) => selectYawSets([20, 0, 0], [{ set: 'turn', above: 20 }], times, min)[0]!.spans;
  expect(spans(0.1)).toEqual([[0, 0]]);
  expect(spans(0.101)).toEqual([]);
});

test('leg scale clamps only outside the endpoints and needs a positive straight length', () => {
  const scale = (lengths: number[], straight = 10) => legScaleOf(lengths, [0.5, 1], straight);
  expect(scale([5, 10]).clamped).toBeUndefined();
  expect(scale([0, 5, 10, 11]).clamped?.map(c => c.frames)).toEqual([[0, 0], [3, 3]]);
  for (const lengths of [[], [-1], [NaN], [Infinity]]) expect(() => scale(lengths)).toThrow('LEGS_MAP');
  for (const straight of [0, -1, Infinity]) expect(() => scale([5], straight)).toThrow('LEGS_MAP');
});

test('planted contacts include the last frame and take effect after fractional boundaries', () => {
  const contacts = (frames: unknown[]) => readContactKeys(json({
    spec: CONTACT_KEYS_SPEC, keys: frames.map((frame, i) => ({ frame, side: i ? 'l' : 'r' })),
  }), 'contacts', 3);
  expect(contacts([0, 2]).key).toEqual(['r', 'r', 'l']);
  expect(contacts([0.5, 2]).key).toEqual([null, 'r', 'l']);
  for (const frames of [[], [-0.1], [2.1], [1, 1], [1, 0], ['overflow']]) {
    expect(() => contacts(frames)).toThrow('CONTACT_KEYS');
  }
});
