import { mapFaceAxis, selectYawSets } from '../src/face.ts';
import { readMap } from '../src/map.ts';
import { wrap } from '../src/retarget-angles.ts';
import { wrap as wrapArt } from '../src/switch-angles.ts';
import {
  afterEach, BASE, SLOW, baseChains, baseMap, existsSync, expect, fails, made,
  poseDoc, readPoseSequence, retarget, rmSync, setup, test,
} from './retarget-fixture.ts';
import { ALT_RIG, altMap, keySkeleton, up } from './retarget-2-alternates-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

// JSON.parse reads a number beyond the finite range as Infinity. JSON.stringify(Infinity) would test null.
const json = (doc: unknown) => JSON.stringify(doc).replaceAll('"overflow"', '1e999');
const read = (doc: unknown) => readMap(json(doc), 'map');

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`alternate slots, pitch sliders and yaw sets resolve ${name} only by declaration`, () => {
    const set = up({ name, slots: { [name]: 'seg_up' } });
    const parsed = read(altMap(set)).alternates[0]!;
    expect(Object.entries(parsed.slots)).toEqual([[name, 'seg_up']]);
    expect(parsed.name).toBe(name);
    expect(() => read(altMap(set, set))).toThrow('MAP_ALT_NAME');
    const c = setup({ rig: ALT_RIG, map: {
      ...altMap(up({ slots: { [name]: 'seg_up' } })),
      face: { pitch: { slider: name } },
      body: { sets: [{ set: name, above: 10 }] },
    } });
    const r = retarget(c);
    expect(r.status).toBe(1);
    for (const code of ['MAP_ALT_SLOT', 'MAP_SLIDER_EXISTS', 'MAP_SET_EXISTS']) {
      expect(fails(r).some(line => line.startsWith(`FAIL  ${code}:`) && line.includes(`"${name}"`))).toBe(true);
    }
    expect(existsSync(c.out)).toBe(false);
  }, SLOW);
}

test('alternate windows, skeletons and art limits distinguish a point window from invalid bounds', () => {
  const parse = (fields: Record<string, unknown>) => read(altMap(up(fields))).alternates[0]!;
  expect(parse({ frames: [[0, 0]] }).frames).toEqual([[0, 0]]);
  for (const frames of [[], [[1]], [[2, 1]], [[0, 'overflow']]]) {
    expect(() => parse({ frames })).toThrow('MAP_ALT_FRAMES');
  }
  const pose = keySkeleton();
  expect(() => parse({ pose: { ...pose, r_elbow: pose.r_shoulder } })).toThrow('MAP_ALT_POSE');
  expect(() => parse({ drawn: { sleeve_r0: 'overflow' } })).toThrow('MAP_ALT_DRAWN');
  const turn: Record<string, [number, number]> = { sleeve_r0: [-720, 720] };
  expect(() => parse({ turn })).toThrow('MAP_ALT_TURN');
  const drawn = { sleeve_r0: 180 };
  expect(parse({ drawn, turn }).turn).toEqual(turn);
  expect(() => parse({ drawn, turn: { sleeve_r0: [1, -1] } })).toThrow('MAP_ALT_TURN');
});

test('nod belongs to an eye line and pitch needs a finite nondegenerate range', () => {
  const head = { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'] };
  const chain = (nod: unknown) => read({ ...baseMap(), chains: [...baseChains(), { ...head, nod }] });
  expect(chain(false).chains.at(-1)!.nod).toBe(false);
  expect(() => chain('false')).toThrow('MAP_NOD');
  expect(() => read({ ...baseMap(), chains: baseChains().map(c => ({ ...c, nod: true })) })).toThrow('MAP_NOD');
  const pitch = (range: unknown) => read({ ...baseMap(), face: { pitch: { bone: 'dial', range } } });
  expect(pitch([-1, 1]).face?.pitch?.range).toEqual([-1, 1]);
  for (const range of [undefined, [0, 0], [-1, 'overflow']]) expect(() => pitch(range)).toThrow('MAP_FACE_RANGE');
});

test('frame times for nod and yaw must be present, finite and strictly increasing', () => {
  const doc = poseDoc({ ...BASE, n: 1 });
  const [frame] = doc.frames as Record<string, unknown>[];
  const sequence = (frames: unknown[]) => readPoseSequence(json({ ...doc, frames }), 'pose');
  expect(() => sequence([frame])).not.toThrow();
  expect(() => sequence([])).toThrow('POSE_FRAMES');
  for (const t of [undefined, 0, 'overflow']) expect(() => sequence([frame, { ...frame, t }])).toThrow('POSE_TIME');
});

test('yaw thresholds reject duplicate and missing entries and use actual single-frame duration', () => {
  const entry = { set: 'profile', above: 10 };
  const body = (sets: unknown[]) => read({ ...baseMap(), body: { sets } });
  expect(() => body([entry, entry])).toThrow('MAP_SET_NAME');
  for (const above of [undefined, 0, 'overflow']) expect(() => body([{ ...entry, above }])).toThrow('MAP_SET_ABOVE');
  const sets = body([entry]).body!.sets;
  expect(selectYawSets([], sets, [], 0)).toEqual([]);
  expect(selectYawSets([10], sets, [0], 0)[0]!.spans).toEqual([[0, 0]]);
  expect(selectYawSets([10], sets, [0], 0.01)[0]!.spans).toEqual([]);
  expect(selectYawSets([9], sets, [0], 0)[0]!.spans).toEqual([]);
});

test('art and nod wrap at the positive half-turn and yaw saturates on either side', () => {
  for (const angle of [wrap, wrapArt]) {
    expect([-3600181, -540, 180, 3600181].map(angle)).toEqual([179, 180, 180, -179]);
  }
  expect(mapFaceAxis([-3600, 0, 3600], { bone: 'dial', range: [-15, 20] }).keys).toEqual([-15, 0, 20]);
});
