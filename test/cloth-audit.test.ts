import { expect, test } from 'bun:test';
import { readModel, type CompiledDocument } from '@rig-c/core/core';
import { Plate } from '@rig-c/core/plate';
import { buildClothTrack, discoverSkirtPhysics, fitSkirtPhysics, measureFramesCloth, measureRigCloth, measureSkirtTriangles, writeClothTrack } from '../src/cloth.ts';
import { pointAt, readMap } from '../src/map.ts';
import { readPoseSequence } from '../src/pose.ts';
import { Problems } from '../src/problems.ts';

type Pt = [number, number];

const ROOT = { name: 'root' };
const BONES = [ROOT, { name: 'hip_r', parent: 'root', x: -2 }, { name: 'hip_l', parent: 'root', x: 2 }, { name: 'skirt', parent: 'root', length: 4 }];
const PHYSICS = { kind: 'physics', name: 'sway', declaredIn: 'rig', bone: 'skirt', rotate: 1, fps: 60, damping: 0.85, strength: 100 };
const TRIANGLE: [Pt, Pt, Pt] = [[-2, 0], [2, 0], [0, 4]];
const MESH = { kind: 'mesh', vertices: { weighted: false, xy: TRIANGLE.flat() }, triangles: [0, 1, 2], uvs: [0, 0, 1, 0, 0.5, 1] };

function model(bones: readonly object[] = BONES, constraints: readonly object[] = [PHYSICS], mesh: object = MESH): CompiledDocument {
  return readModel(JSON.stringify({
    spec: 'rigc-compiled/1', spine: { sha256: '0'.repeat(64) }, referenceScale: 1,
    images: [], pageGrids: [], droppedStates: [], absentParts: [], meshBones: [], meshes: [],
    physics: [], deformTransforms: [], trackDerivations: [], rig: {},
    bones, constraints, animations: [], events: [],
    slots: [{ name: 'skirt', bone: 'skirt', setup: 'panel' }],
    skins: [{ name: 'default', bones: [], constraints: {}, attachments: { skirt: { panel: mesh } } }],
  }), 'cloth model');
}

function animated(doc: CompiledDocument): CompiledDocument {
  return { ...doc, animations: [{
    name: 'sway', slots: [], deforms: [],
    constraints: { ik: [], transform: [], path: [], physics: 0, slider: [] },
    timelines: {
      declared: 2, duration: 2,
      bones: [{ name: 'root', timelines: [{ kind: 'rotate', keys: [
        { time: 0, values: [0], stated: { time: 0, values: [0] }, curve: 'linear' },
        { time: 2, values: [0], stated: { time: 2, values: [0] }, curve: 'linear' },
      ] }] }],
      slots: [], later: [], attachments: [], drawOrder: [], events: [],
    },
  }] };
}

const MAP = readMap(JSON.stringify({
  spec: 'rig-pose-map/1',
  chains: [
    { name: 'right', bones: ['hip_r'], joints: ['r_hip', 'r_knee'], bend: 'free' },
    { name: 'left', bones: ['hip_l'], joints: ['l_hip', 'l_knee'], bend: 'free' },
  ],
}), 'cloth map');
const RIG_OPTIONS = { rigWhere: 'cloth model', animation: 'sway', skirtSlots: ['skirt'], fps: 24 };

test('skirt envelope survives flipped winding, collinear triangles and coincident signed-zero vertices', () => {
  const measure = measureSkirtTriangles([TRIANGLE], TRIANGLE);
  expect(measure?.skirtCx).toBe(0);
  expect(measure?.hemL).toBe(-1);
  expect(measure?.hemR).toBe(1);
  expect(measureSkirtTriangles([[TRIANGLE[2], TRIANGLE[1], TRIANGLE[0]]], TRIANGLE)).toEqual(measure);
  const flat: [Pt, Pt, Pt] = [[-2, -0], [0, -0], [2, -0]];
  expect(measureSkirtTriangles([flat], flat)).toMatchObject({ skirtCx: 0, hemL: -2, hemR: 2, hemBandCx: 0 });
  const point: [Pt, Pt, Pt] = [[4, 5], [4, 5], [4, 5]];
  expect(measureSkirtTriangles([point], point)).toMatchObject({ hemL: 4, hemR: 4, hemLY: 5, hemRY: 5 });
});

test.each([NaN, Infinity, -Infinity])('skirt geometry refuses vertex coordinate %f', (x) => {
  expect(() => measureSkirtTriangles([], [[0, 2], [x, 0]])).toThrow(/CLOTH_GEOMETRY.*vertex 1.*finite coordinates/);
});

test('skirt geometry refuses finite-coordinate moment overflow', () => {
  const huge: [Pt, Pt, Pt] = [[0, 0], [1e155, 0], [0, 1e155]];
  expect(() => measureSkirtTriangles([huge], huge)).toThrow(/CLOTH_GEOMETRY.*totalArea2 is Infinity/);
});

test('zero-length tips use the origin and an all-coincident hip track refuses', () => {
  const bones = new Map([['hip_r', { worldX: 4, worldY: 2, a: -1, c: 0 }]]);
  expect(pointAt(bones, new Map([['hip_r', -0]]), 'hip_r:tip')).toEqual([4, 2]);
  expect(pointAt(bones, new Map(), 'absent:tip')).toBeNull();
  const raw = { i: 0, t: 0, hipX: 0, hipY: 0, hipW: -0, tiltDeg: -0, hemL: -1, hemR: 1, hemLY: 2, hemRY: 2, hemBandCx: 0, skirtCx: 0, skirtTop: 1, skirtBottom: 2 };
  const meta = { subject: 'figure', method: 'synthetic', source: 'cloth track', fps: 24, unit: 'picture px' as const };
  expect(() => buildClothTrack([raw], meta, undefined, new Problems())).toThrow(/CLOTH_HIP.*no positive hip width/);
  const mixed = buildClothTrack([raw, { ...raw, i: 1, t: 1 / 24, hipW: 4 }], meta, undefined, new Problems()).doc;
  expect(() => buildClothTrack([raw, { ...raw, i: 1, t: 1e-7, hipW: 4 }], meta, undefined, new Problems())).toThrow(/CLOTH_STEP.*written times 0s and 0s/);
  expect(mixed.hipWidth.median).toBe(4);
  expect(JSON.parse(writeClothTrack(mixed)).frames[0].hip_w).toBe(0);
});

test('cloth normalization refuses a finite hem divided by a subnormal hip width', () => {
  const raw = { i: 0, t: 0, hipX: 0, hipY: 0, hipW: Number.MIN_VALUE, tiltDeg: 0, hemL: -1, hemR: 1, hemLY: 2, hemRY: 2, hemBandCx: 0, skirtCx: 0, skirtTop: 1, skirtBottom: 2 };
  const meta = { subject: 'figure', method: 'synthetic', source: 'cloth track', fps: 24, unit: 'picture px' as const };
  expect(() => buildClothTrack([raw], meta, undefined, new Problems())).toThrow(/CLOTH_GEOMETRY.*frame 0.*normalized hem_r is Infinity/);
});

test('frame cloth refuses a finite camera transform that overflows hip positions', () => {
  const plate = new Plate(8, 8);
  plate.set(4, 4, [10, 20, 30, 255]);
  const frame = (t: number) => ({ t, people: [{ id: 'figure', joints: {
    r_hip: { state: 'observed', at: [2, 2], score: 1 },
    l_hip: { state: 'observed', at: [4, 2], score: 1 },
  } }] });
  const measure = (s: number) => {
    const seq = readPoseSequence(JSON.stringify({
      spec: 'rig-pose-sequence/1', space: { units: 'picture-px', origin: 'top-left', y: 'down' },
      width: 8, height: 8, source: 'cloth pose', frames: [frame(0), frame(1 / 24)],
      camera: [{ s: 1, tx: 0, ty: 0, inliers: 2 }, { s, tx: 0, ty: 0, inliers: 2 }],
    }), 'cloth pose');
    return measureFramesCloth([{ name: 'first', plate }, { name: 'second', plate }], seq, 'cloth pose', 'cloth frames', { alphaMin: 16 });
  };
  expect(measure(1).doc.frames.map((f) => f.hip_w)).toEqual([1, 1]);
  expect(() => measure(Number.MAX_VALUE)).toThrow(/CLOTH_HIP.*frame 1.*hipX is Infinity/);
});

// A missing guard must fail the probe before core can enter a non-advancing loop.
function stopBeforePhysicsAdvances(dt: number): number {
  if (dt !== 0) throw new Error('unexpected advance');
  return 0;
}

test.each([0, -24, NaN, Infinity, Number.MIN_VALUE, 2 ** 32])('rig cloth refuses unsafe sampling rate %f before stepping', (fps) => {
  expect(() => measureRigCloth(animated(model()), MAP, 'cloth map', { ...RIG_OPTIONS, fps, plant: { clock: stopBeforePhysicsAdvances } })).toThrow(/CLOTH_STEP.*animation "sway".*dt/);
});

test.each([0, -60, 1e20])('rig cloth refuses unsafe fixed-step physics fps %f before advancing', (fps) => {
  const doc = animated(model(BONES, [{ ...PHYSICS, fps }]));
  expect(() => measureRigCloth(doc, MAP, 'cloth map', { ...RIG_OPTIONS, plant: { clock: stopBeforePhysicsAdvances } })).toThrow(/CLOTH_STEP.*"sway".*"skirt".*fixed step/);
});

test.each([
  { damping: -0.5, fps: 45, decay: 'NaN' },
  { damping: Number.MAX_VALUE, fps: 30, decay: 'Infinity' },
])('rig cloth refuses non-finite per-step decay for damping $damping', ({ damping, fps, decay }) => {
  const doc = animated(model(BONES, [{ ...PHYSICS, damping, fps }]));
  expect(() => measureRigCloth(doc, MAP, 'cloth map', RIG_OPTIONS)).toThrow(new RegExp(`CLOTH_STEP.*"sway".*damping .*decay ${decay}`));
});

test('fit refuses repeated reference times even when the median rate is usable', () => {
  const fit = (repeat: boolean) => fitSkirtPhysics(animated(model()), MAP, 'cloth map', JSON.stringify({
    spec: 'rig-c-cloth-track/0', fps: 24, hipWidth: { median: 4, unit: 'rig world units' },
    frames: Array.from({ length: 49 }, (_, i) => ({
      i, t: repeat && i === 1 ? 0 : i / 24, hip_x: Math.sin(i * Math.PI / 8), hem_mid: Math.sin(i * Math.PI / 8),
    })),
  }), 'cloth reference', { ...RIG_OPTIONS, windows: [{ name: 'sway', from: 0, to: 2 }], grid: [] });
  expect(fit(false).report.evaluated).toBe(1);
  expect(() => fit(true)).toThrow(/CLOTH_FIT_WINDOWS.*cloth reference.*frames 0 and 1.*positive finite interval/);
});

test('discovery excludes disconnected physics and measurement refuses duplicate physics identities', () => {
  const bones = [...BONES, { name: 'chain_end', parent: 'skirt' }, { name: 'other_root' }];
  const physics = [PHYSICS, { ...PHYSICS, name: 'lower', bone: 'chain_end' }, { ...PHYSICS, name: 'other', bone: 'other_root' }];
  const doc = model(bones, physics);
  expect(discoverSkirtPhysics(doc, MAP, undefined, 'cloth model').constraints.map(({ record, link }) => [record.name, link])).toEqual([['sway', 0], ['lower', 1]]);
  expect(measureRigCloth(animated(doc), MAP, 'cloth map', RIG_OPTIONS).doc.frames).toHaveLength(49);
  const duplicate = animated(model(bones, [...physics, { ...PHYSICS, bone: 'other_root' }]));
  expect(() => measureRigCloth(duplicate, MAP, 'cloth map', RIG_OPTIONS)).toThrow(/CLOTH_FIT_CONSTRAINTS.*"sway".*declared twice/);
});

test('the model reader names orphaned, cyclic and duplicate bones and absent physics targets', () => {
  expect(() => model([...BONES, { name: 'orphan', parent: 'absent' }])).toThrow(/"orphan".*parent "absent" is not declared before it/);
  expect(() => model([...BONES, { name: 'cycle_a', parent: 'cycle_b' }, { name: 'cycle_b', parent: 'cycle_a' }])).toThrow(/"cycle_a".*parent "cycle_b" is not declared before it/);
  expect(() => model([...BONES, ROOT])).toThrow(/"root".*name is declared twice/);
  expect(() => model(BONES, [{ ...PHYSICS, bone: 'missing_target' }])).toThrow(/"sway".*bone is "missing_target".*not a bone/);
});

test('the model reader names non-finite length, rotation, weight, damping and strength', () => {
  expect(() => model([{ ...ROOT, length: Infinity, rotation: NaN }, ...BONES.slice(1)])).toThrow(/"root".*length is null.*rotation is null|"root".*rotation is null.*length is null/);
  expect(() => model(BONES, [{ ...PHYSICS, damping: NaN, strength: -Infinity }])).toThrow(/"sway".*damping is null.*strength is null|"sway".*strength is null.*damping is null/);
  const mesh = { ...MESH, vertices: { weighted: true, bindings: TRIANGLE.map(([x, y], i) => [{ bone: 'skirt', x, y, weight: i === 1 ? NaN : 1 }]) } };
  expect(() => model(BONES, [PHYSICS], mesh)).toThrow(/"panel".*bindings\[1\]\[0\].*weight is null.*not a finite number/);
});
