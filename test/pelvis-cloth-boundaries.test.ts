import { expect, test } from 'bun:test';
import { readModel, type CompiledDocument } from '@rig-c/core/core';
import { Plate } from '@rig-c/core/plate';
import { fitSkirtPhysics, type FitSkirtPhysicsOptions, type SkirtPhysicsGridEntry } from '../src/cloth.ts';
import { readMap } from '../src/map.ts';
import { readBelowCover, readPelvis, withPelvis } from '../src/pelvis.ts';
import { POSE_SPACE, POSE_SPEC, readPoseSequence, writePoseSequence, type Joint, type PoseSequence } from '../src/pose.ts';

const joint = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });
const hips = { r_hip: joint(16, 20), l_hip: joint(32, 20) };
const plate = new Plate(48, 64);
plate.rect(8, 12, 32, 17, [0, 0, 0, 255]);

test('only a complete forearm masks the reading, and an overflowing mask cannot expose a band', () => {
  const one = { ...hips, r_elbow: joint(-Number.MAX_VALUE, 12) };
  expect(readPelvis(plate, one, 'waistband')).toHaveProperty('tilt');
  for (const x of [Number.MAX_VALUE, Infinity, NaN]) {
    const both = { ...one, r_wrist: joint(x, 12) };
    expect(readPelvis(plate, both, 'waistband')).toMatchObject({
      kind: 'unreadable forearm', why: expect.stringContaining('r_elbow'),
    });
    expect(readBelowCover(plate, both)).toMatchObject({ reading: { kind: 'unreadable forearm' }, detail: null });
  }
});

test('only below-cover needs a safe knee scan, and a missing knee still allows two cues', () => {
  const one = { ...hips, r_knee: joint(16, 52) };
  expect(readBelowCover(plate, one).reading).toMatchObject({ cues: { roots: null } });
  // A blank control keeps the old reader out of its unbounded colour disc loop.
  const blank = new Plate(48, 64);
  for (const y of [Number.MAX_VALUE, Infinity, NaN]) {
    const both = { ...one, l_knee: joint(32, y) };
    expect(readPelvis(plate, both, 'waistband')).toHaveProperty('tilt');
    const result = readBelowCover(blank, both);
    expect(result).toMatchObject({ reading: { kind: 'unreadable thigh', why: expect.stringContaining('l_knee') }, detail: null });
    expect(readPelvis(blank, both, 'below-cover')).toEqual(result.reading);
  }
});

test('a non-finite thigh cannot leak into a successful cue detail', () => {
  const result = readBelowCover(plate, { ...hips, r_knee: joint(16, 52), l_knee: joint(32, NaN) });
  expect(result.detail?.roots.paths.flat(2).every(Number.isFinite) ?? true).toBe(true);
  expect(result.reading).toHaveProperty('kind', 'unreadable thigh');
});

test('hip keys are own, a blank frame declines and opposite finite extremes cannot expand the patch', () => {
  for (const name of ['constructor', '__proto__']) {
    const inherited = { [name]: hips.r_hip, l_hip: hips.l_hip };
    Object.setPrototypeOf(inherited, hips);
    expect(readPelvis(plate, inherited, 'silhouette')).toHaveProperty('kind', 'no hips');
    expect(readPelvis(plate, { ...inherited, ...hips }, 'silhouette')).toHaveProperty('tilt');
  }
  expect(readBelowCover(new Plate(48, 64), hips).reading).toHaveProperty('kind', 'no garment over the hips');
  expect(readBelowCover(plate, { r_hip: joint(16, -Number.MAX_VALUE), l_hip: joint(32, Number.MAX_VALUE) }))
    .toMatchObject({ reading: { kind: 'hips outside the frame' }, detail: null });
});

const seq: PoseSequence = {
  spec: POSE_SPEC, space: POSE_SPACE, width: 48, height: 64, source: 'band',
  frames: [{ t: 0, people: [] }, { t: 1, people: [{ id: '__proto__', joints: hips }] }],
};
const track = (frames: PoseSequence['frames'], tilt: (number | null)[]) =>
  withPelvis({ ...seq, frames }, '__proto__', tilt, 'waistband');

test('an empty person list and explicit declines survive, an empty sequence does not', () => {
  expect(track(seq.frames, [null, 180]).frames).toEqual([
    { ...seq.frames[0], pelvisTilt: null }, { ...seq.frames[1], pelvisTilt: 180 },
  ]);
  expect(() => track([], [])).toThrow(/PELVIS_TRACK.*0 frames/);
});

test('frame holes cannot be mapped away or supplied by the prototype', () => {
  const frames = seq.frames.slice();
  delete frames[0];
  expect(() => track(frames, [null, 0])).toThrow(/PELVIS_TRACK.*frame 0/);
  Object.setPrototypeOf(frames, seq.frames);
  expect(() => track(frames, [null, 0])).toThrow(/PELVIS_TRACK.*frame 0/);
});

test('a prototype cannot supply missing tilts', () => {
  const tilt = new Array<number>(2);
  Object.setPrototypeOf(tilt, [0, 1]);
  expect(() => track(seq.frames, tilt)).toThrow(/PELVIS_TRACK.*frame 0/);
});

test('finite angles must fit the sequence format', () => {
  for (const v of [Number.MAX_VALUE, -180]) expect(() => track(seq.frames, [null, v])).toThrow(/PELVIS_TRACK.*frame 1/);
});

test('rounding a valid pelvis tilt to a half turn writes the included endpoint', () => {
  const reread = (tilt: number) => readPoseSequence(writePoseSequence(track(seq.frames, [null, tilt])), 'track');
  expect(reread(180).frames[1]!.pelvisTilt).toBe(180);
  expect(reread(-179.9994).frames[1]!.pelvisTilt).toBe(-179.999);
  const invalid = track(seq.frames, [null, 0]);
  invalid.frames[1]!.pelvisTilt = -180;
  expect(() => readPoseSequence(writePoseSequence(invalid), 'track')).toThrow('POSE_PELVIS');
  expect(reread(-179.9999).frames.map(f => f.pelvisTilt)).toEqual([null, 180]);
});

const map = readMap(JSON.stringify({
  spec: 'rig-pose-map/1',
  chains: ['r', 'l'].map(side => ({ name: side, bones: [side], joints: [side + '_hip', side + '_knee'], bend: 'free' })),
}), 'map');

// One translating root, two hip origins and a single mesh on the constrained bone.
function skirt(): CompiledDocument {
  const panel = {
    kind: 'mesh', vertices: { weighted: false, xy: [-2, 0, 2, 0, 0, 4] },
    triangles: [0, 1, 2], uvs: [0, 0, 1, 0, 0.5, 1],
  };
  const doc = readModel(JSON.stringify({
    spec: 'rigc-compiled/1', spine: { sha256: '0'.repeat(64) }, referenceScale: 1,
    images: [], pageGrids: [], droppedStates: [], absentParts: [], meshBones: [], meshes: [],
    physics: [], deformTransforms: [], trackDerivations: [], rig: {}, animations: [], events: [],
    bones: [{ name: 'root' }, { name: 'r', parent: 'root', x: -2 }, { name: 'l', parent: 'root', x: 2 },
      { name: 'skirt', parent: 'root', length: 4 }],
    constraints: [{ name: 'sway', kind: 'physics', declaredIn: 'rig', bone: 'skirt', rotate: 1, fps: 60, damping: 0.85, strength: 100 }],
    slots: [{ name: 'skirt', bone: 'skirt', setup: 'panel' }],
    skins: [{ name: 'default', bones: [], constraints: {}, attachments: { skirt: { panel } } }],
  }), 'skirt');
  return { ...doc, animations: [{
    name: 'dance', slots: [], deforms: [],
    constraints: { ik: [], transform: [], path: [], physics: 0, slider: [] },
    timelines: {
      declared: 5, duration: 1, slots: [], later: [], attachments: [], drawOrder: [], events: [],
      bones: [{ name: 'root', timelines: [{ kind: 'translate', keys: [0, 4, -4, 4, 0].map((x, i) => ({
        time: i / 4, values: [x, 0], stated: { time: i / 4, values: [x, 0] }, curve: 'linear' as const,
      })) }] }],
    },
  }] };
}
const frames = Array.from({ length: 25 }, (_, i) => {
  const x = Math.sin(i * Math.PI / 6);
  return { i, t: i / 24, hip_x: x, hem_mid: x };
});
const fit = (opts: Partial<FitSkirtPhysicsOptions> = {}, doc = skirt(), rows = frames) =>
  fitSkirtPhysics(doc, map, 'map', JSON.stringify({
    spec: 'rig-c-cloth-track/0', fps: 24, hipWidth: { median: 4, unit: 'rig world units' },
    frames: rows, skirtSwing: { ['__proto__']: { t: [0, 1] }, constructor: { t: [0, 1] } },
  }), 'reference', { animation: 'dance', rigWhere: 'skirt', grid: [], ...opts }).report;

test('fit holds literal window names, rejects empty or missing reference frames and skips unused scales', () => {
  const report = fit({ windows: [], retargetScale: Infinity });
  expect(Object.keys(report.windows)).toEqual(['__proto__', 'constructor']);
  expect(report.checks).toBe(6);
  expect(report.evaluated).toBe(1);
  expect(Number.isFinite(report.score)).toBe(true);
  expect(() => fit({}, skirt(), [])).toThrow(/COMPARE_CLOTH.*non-empty/);
  const rows = frames.slice();
  delete rows[3];
  expect(() => fit({}, skirt(), rows)).toThrow(/COMPARE_CLOTH.*frames\[3\]/);
});

test('own prototype-like slots and attachments still contribute to the fold pass', () => {
  const doc = skirt();
  const skin = doc.skins[0]!;
  for (const name of ['__proto__', 'constructor']) {
    const renamed = {
      ...doc, slots: [{ ...doc.slots[0]!, name, setup: name }],
      skins: [{ ...skin, attachments: { [name]: { [name]: skin.attachments.skirt!.panel! } } }],
    };
    expect(fit({ skirtSlots: [name] }, renamed).slots).toEqual([name]);
  }
});

test('inherited skirt tables cannot introduce a physics fit', () => {
  const doc = skirt();
  const skin = doc.skins[0]!;
  const inherited = { ...skin.attachments };
  delete inherited.skirt;
  Object.setPrototypeOf(inherited, skin.attachments);
  expect(fit({}, doc).foldFree).toBe(1);
  expect(() => fit({}, { ...doc, skins: [{ ...skin, attachments: inherited }] })).toThrow('CLOTH_FIT_SLOTS');
});

const windowA = { name: 'A', from: 0, to: 1 };
test('fit refuses invalid or repeated windows before scoring or overwriting reports', () => {
  expect(fit({ windows: [windowA] }).checks).toBe(3);
  expect(() => fit({ windows: [windowA, windowA] })).toThrow(/CLOTH_FIT_WINDOWS.*A.*twice/);
  expect(() => fit({ windows: [{ ...windowA, to: Infinity }] })).toThrow(/CLOTH_FIT_WINDOWS.*A.*finite/);
  expect(() => fit({ windows: new Array<typeof windowA>(1) })).toThrow(/CLOTH_FIT_WINDOWS.*0/);
});

const params = { inertia: 0.5, strength: 100, damping: 0.98, mass: 1, mix: 1 };
const entry: SkirtPhysicsGridEntry = { family: 'uniform', root: params, lower: params };
test('a grid hole cannot quietly reduce the candidate count', () => {
  expect(fit({ grid: [entry] }).evaluated).toBe(2);
  expect(() => fit({ grid: new Array<SkirtPhysicsGridEntry>(1) })).toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1/);
});

test('the actual physics key needs finite strength and invertible mass after float conversion', () => {
  for (const strength of [Number.MAX_VALUE, NaN]) {
    expect(() => fit({ grid: [{ ...entry, root: { ...params, strength } }] }))
      .toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1.*sway.*strength/);
  }
  expect(() => fit({ grid: [{ ...entry, root: { ...params, mass: Number.MIN_VALUE } }] }))
    .toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1.*sway.*mass/);
});

test('a finite reference swing can overflow the relative scoring term', () => {
  const doc = skirt();
  expect(fit({}, doc).score).toBe(0);
  expect(() => fit({}, doc, frames.map(f => ({ ...f, hem_mid: f.hem_mid * 1e-310 }))))
    .toThrow(/CLOTH_GEOMETRY.*candidate #0.*score/);
});

test('the fold pass checks the duration of other animations but permits a setup-only pose', () => {
  const doc = skirt();
  const dance = doc.animations[0]!;
  const extra = (duration: number) => fit({}, { ...doc, animations: [
    dance, { ...dance, name: 'idle', timelines: { ...dance.timelines, duration } },
  ] });
  expect(extra(0).foldFree).toBe(1);
  expect(() => extra(-1)).toThrow(/CLOTH_ANIMATION.*idle.*-1/);
});

test('the border scan needs a complete plate with its own dimensions and pixels', () => {
  expect(readPelvis(plate, hips, 'waistband')).toHaveProperty('tilt');
  const short = Object.assign(new Plate(48, 64), { data: plate.data.subarray(0, -1) });
  for (const bad of [short, Object.create(plate), new Plate(48.5, 64)]) {
    const reading = readPelvis(bad, hips, 'waistband');
    expect(reading).toMatchObject({ kind: 'unreadable plate', why: expect.stringContaining('RGBA') });
    expect(readBelowCover(bad, hips)).toEqual({ reading, detail: null });
  }
});

test('a missing person entry cannot disappear or supply a figure through the prototype', () => {
  const frame = seq.frames[1]!;
  const people = frame.people.slice();
  expect(track([{ ...frame, people }], [0]).frames[0]!.people).toEqual(frame.people);
  delete people[0];
  expect(() => track([{ ...frame, people }], [0])).toThrow(/PELVIS_TRACK.*frame 0.*people\[0\]/);
  Object.setPrototypeOf(people, frame.people);
  expect(() => track([{ ...frame, people }], [0])).toThrow(/PELVIS_TRACK.*frame 0.*people\[0\]/);
  expect(() => track([{ ...frame, people: [Object.create(frame.people[0]!)] }], [0]))
    .toThrow(/PELVIS_TRACK.*frame 0.*people\[0\].*id/);
});

test('pelvis readings stay on explicit, finite, strictly increasing frame times', () => {
  const [first, second] = seq.frames;
  expect(track(seq.frames, [null, 0]).frames.map(f => f.t)).toEqual([0, 1]);
  for (const t of [0, -1, NaN, Infinity]) {
    expect(() => track([first!, { ...second!, t }], [null, 0])).toThrow(/PELVIS_TRACK.*frame 1.*time/);
  }
  expect(() => track([Object.create(first!)], [null])).toThrow(/PELVIS_TRACK.*frame 0.*time/);
});

test('fit window names and times must be declared on the interval itself', () => {
  expect(fit({ windows: [{ ...windowA, name: '__proto__' }] }).checks).toBe(3);
  for (const key of ['name', 'from', 'to'] as const) {
    const window = { ...windowA };
    Reflect.deleteProperty(window, key);
    Object.setPrototypeOf(window, windowA);
    expect(() => fit({ windows: [window] })).toThrow(new RegExp('CLOTH_FIT_WINDOWS.*index 0.*' + key));
  }
});

test('the fold walk selects by name, so a second animation cannot hide behind the first', () => {
  const doc = skirt();
  const dance = doc.animations[0]!;
  const idle = { ...dance, name: 'constructor' };
  expect(fit({}, { ...doc, animations: [dance, idle] }).foldFree).toBe(1);
  for (const duplicate of [dance, idle]) {
    expect(() => fit({}, { ...doc, animations: [dance, idle, duplicate] }))
      .toThrow(new RegExp('CLOTH_ANIMATION.*' + duplicate.name + '.*twice'));
  }
});

test('each scored grid candidate must also be representable in the emitted motion', () => {
  const evaluate = (root: typeof params) => fit({ grid: [{ ...entry, root }] });
  expect(evaluate({ ...params, strength: 0 }).evaluated).toBe(2);
  expect(() => evaluate({ ...params, strength: Number.MIN_VALUE }))
    .toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1.*sway.*strength.*underflow/);
  expect(() => evaluate({ ...params, mass: -1 }))
    .toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1.*sway.*mass.*positive/);
});

test('a grid cannot borrow a fitted parameter or an entire link from a prototype', () => {
  const root = { ...params };
  Reflect.deleteProperty(root, 'strength');
  Object.setPrototypeOf(root, params);
  expect(fit({ grid: [entry] }).evaluated).toBe(2);
  expect(() => fit({ grid: [{ ...entry, root }] })).toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1.*root.*strength/);
  const missing = { ...entry };
  Reflect.deleteProperty(missing, 'root');
  expect(() => fit({ grid: [missing] })).toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1.*root/);
  Object.setPrototypeOf(missing, entry);
  expect(() => fit({ grid: [missing] })).toThrow(/CLOTH_FIT_CONSTRAINTS.*candidate #1.*root/);
});
