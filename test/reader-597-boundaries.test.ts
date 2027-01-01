import { expect, test } from 'bun:test';
import { depthShadeTracks, readDepthShade, selectShadeChains, shadeReconstruction, shadeSlots, type ShadeCleanParams } from '../src/depthshade.ts';
import type { Limb } from '../src/depth.ts';
import { readMap } from '../src/map.ts';
import { CLEAN_SPEC, POSE_SPACE, POSE_SPEC, POSE_SPEC_DEPTH, POSE_SPEC_FRAMES0, personTrack, readPoseSequence, writePoseSequence, type FrameDepth, type Joint } from '../src/pose.ts';
import { Refusal } from '../src/problems.ts';

const read = (text: string) => readPoseSequence(text, 'fixture');
const frame = { t: 0, people: [] };
const pose = { spec: POSE_SPEC, space: POSE_SPACE, width: 1, height: 1, source: 'control', frames: [frame] };
const point = (y: number): Joint => ({ state: 'observed', at: [0, y] });
const points = (y: number) => ({ r_hip: point(0), r_knee: point(y) });
const depth = (sign: -1 | 0 | 1, ratio = .6): FrameDepth => ({ r_thigh: { ratio, sign, source: 'derived' } });
const params: ShadeCleanParams = { loop: false, legs: 1, rest: 1, depth: { gait: 'run' } };
const slots = new Map<Limb, readonly string[]>([['r_leg', ['thigh']]]);

function problems(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof Refusal) return error.problems;
    throw error;
  }
  return [];
}

test('legacy space and fps normalize to canonical bytes; newer minors keep their unknown-key note', () => {
  const canonical = `${JSON.stringify(pose, null, 2)}\n`;
  const legacy = { ...pose, spec: POSE_SPEC_FRAMES0, space: { ...POSE_SPACE, units: 'painting-px' }, fps: 30 };
  expect(writePoseSequence(read(JSON.stringify(legacy)))).toBe(canonical);
  expect(writePoseSequence(read(canonical))).toBe(canonical);
  const newer = { ...pose, spec: 'rig-pose-sequence/1.3' };
  expect(writePoseSequence(read(JSON.stringify(newer)))).toBe(canonical);
  expect(problems(() => read(JSON.stringify({ ...newer, frames: [{ ...frame, future: 1 }] })))).toEqual([
    { code: 'POSE_KEYS', text: 'fixture frames[0] has a key this reader does not know: "future"; the keys it reads are t, people, pelvisTilt, depth; the file says it was written as "rig-pose-sequence/1.3", a newer minor than this reader\'s "rig-pose-sequence/1.2" — read it with a rig-pose that reads that minor' },
  ]);
});

test('the pose reader collects overflow, shape and vocabulary problems in order', () => {
  const text = '{"spec":"rig-pose-sequence/1.2","space":{"units":"picture-px","origin":"top-left","y":"down"},"width":1e999,"height":1,"source":"control","frames":[{"t":1e999,"people":[{"id":"constructor","joints":{"__proto__":{},"neck":{"state":"observed","at":[0,1e999]}}}],"depth":{"constructor":{},"r_thigh":{"ratio":1e999,"sign":-1,"source":"measured"}}}],"camera":[{"s":1e999,"tx":0,"ty":0,"inliers":0}]}';
  expect(problems(() => read(text)).map(p => p.code)).toEqual(['POSE_SIZE', 'POSE_DEPTH', 'POSE_DEPTH', 'POSE_TIME', 'POSE_JOINT_NAME', 'POSE_JOINT_AT', 'POSE_CAMERA']);
  expect(() => read(JSON.stringify(pose).replace('"frames":[', '"frames":[, '))).toThrow('POSE_JSON');
  const { source: _, ...noSource } = pose;
  expect(() => read(JSON.stringify({ ...noSource, ['__proto__']: { source: 'inherited' } }))).toThrow('has no "source"');
});

test('deep malformed metadata yields named problems and the reader still checks frames', () => {
  const nested = `${'['.repeat(40_000)}null${']'.repeat(40_000)}`;
  const malformed = JSON.stringify({ ...pose, frames: [{ t: -1, people: [] }] }).replace(JSON.stringify(POSE_SPACE), nested);
  const spaceProblems = problems(() => read(malformed));
  expect(spaceProblems.map(p => p.code)).toEqual(['POSE_SPACE', 'POSE_TIME']);
  expect(spaceProblems[0]!.text).toContain('"space" is an array;');
  const badSpec = JSON.stringify({ ...pose, pelvisSource: 'keys' }).replace(JSON.stringify(POSE_SPEC), nested);
  const specProblems = problems(() => read(badSpec));
  expect(specProblems.map(p => p.code)).toEqual(['POSE_SPEC', 'POSE_SPEC']);
  expect(specProblems[0]!.text).toContain('the file says an array;');
  const simple = problems(() => read(JSON.stringify({ ...pose, space: { units: 'feet' } })));
  expect(simple[0]!.text).toContain('"space" is {"units":"feet"};');
});

test('the retarget shade input path preserves run segment selection, hold and RGB bytes', () => {
  const source = read(JSON.stringify({ ...pose, spec: POSE_SPEC_DEPTH, cleaned: {
    spec: CLEAN_SPEC, params, spikes: { found: [], untested: [] }, jitter: { before: null, after: null },
  }, frames: [6, 3].map((y, t) => ({ t, depth: depth(t === 0 ? -1 : 0), people: [{ id: '__proto__', joints: points(y) }] })) }));
  const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [{ name: 'constructor', bones: ['bone'], joints: ['r_hip', 'r_knee'] }] }), 'fixture');
  const selection = selectShadeChains(map, ['constructor', 'constructor']);
  const limbSlots = shadeSlots(map, [{ name: 'thigh', bone: 'bone' }, { name: 'other', bone: 'unmapped' }], selection);
  const cleaned = source.cleaned!.params;
  const rows = readDepthShade(personTrack(source, '__proto__', 'fixture'), source.frames.map(f => f.depth), cleaned, .812345678, limbSlots);
  expect(rows[0]!.depth).toEqual([-8, -4]);
  expect(rows[0]!.farness).toEqual([1, .5]);
  expect(shadeReconstruction(rows, cleaned, selection).limbs[0]!.segments[0]!.held).toEqual([
    { frames: [1, 1], sign: -1, seedFrame: 0, reason: 'side-on-or-unread' },
  ]);
  expect(JSON.stringify(depthShadeTracks(rows, .812345678, [0, 1, 2], 3, true, new Map([['thigh', '80402080']])))).toBe(
    '[{"slot":"thigh","property":"rgb","keys":[{"t":0,"v":[0.407766,0.203883,0.101941]},{"t":1,"v":[0.454863,0.227432,0.113716]},{"t":2,"v":[0.501961,0.25098,0.12549]},{"t":3,"v":[0.407766,0.203883,0.101941]}]}]',
  );
});

test('shade requires recorded own depth samples, including at sparse frame indices', () => {
  const inheritedSegment = Object.create(depth(-1)) as FrameDepth;
  const inheritedSource = { r_thigh: Object.create(depth(-1).r_thigh!) } as FrameDepth;
  const malformed = { r_thigh: null } as unknown as FrameDepth;
  const sparse = new Array<FrameDepth | undefined>(1);
  for (const samples of [[inheritedSegment], [inheritedSource], [malformed], sparse]) {
    expect(() => readDepthShade([points(6)], samples, params, .8, slots)).toThrow(/DEPTH_SHADE_SOURCE:.*limb "r_leg" frame 0 segment "r_thigh"/);
  }
  expect(readDepthShade([points(6)], [depth(-1)], params, .8, slots)[0]!.depth).toEqual([-8]);
  expect(readDepthShade([points(6)], [{}], params, .8, new Map())).toEqual([]);
  const badGait = { ...params, depth: { gait: 'skip' } } as unknown as ShadeCleanParams;
  expect(() => readDepthShade([points(6)], [depth(-1)], badGait, .8, slots)).toThrow('DEPTH_SHADE_SOURCE');
});

test('missing, sparse and malformed positions retain a dense unread geometry record', () => {
  const sparseFrame = new Array<ReturnType<typeof points>>(1);
  const malformed: ReturnType<typeof points>[] = [
    { r_hip: point(0), r_knee: Object.create(point(6)) as Joint },
    { r_hip: point(0), r_knee: { state: 'observed', at: new Array<number>(2) as [number, number] } },
    { r_hip: point(0), r_knee: { state: 'observed', at: null as unknown as [number, number] } },
    { r_hip: point(0), r_knee: point(NaN) },
  ];
  for (const track of [sparseFrame, ...malformed.map(p => [p])]) {
    const row = readDepthShade(track, [depth(-1)], params, .8, slots)[0]!;
    expect(row).toMatchObject({ status: 'unread', depth: [null], smoothedDepth: [null], farness: [null], unreadFrames: [0] });
    expect(row.unreadSpans).toEqual([{ frames: [0, 0], reason: 'geometry-unread', objects: track === sparseFrame ? ['r_hip', 'r_knee'] : ['r_knee'] }]);
    expect(depthShadeTracks([row], .8, [0], 1, false)[0]!.keys[0]!.v).toEqual([1, 1, 1]);
  }
  expect(() => readDepthShade([points(6)], [depth(-1, 0)], params, .8, slots)).toThrow('DEPTH_SHADE_GEOMETRY');
  const collapsed = readDepthShade([points(0)], [depth(-1)], params, .8, slots)[0]!;
  expect(collapsed.status).toBe('no-far');
  expect(depthShadeTracks([collapsed], .8, [0], 1, false)).toEqual([]);
});

test('walk ankle and arm mean use their existing geometry and their respective windows', () => {
  const sample = {
    ...points(6), r_ankle: point(14), r_shoulder: point(0), r_elbow: point(6), r_wrist: point(14),
  };
  const upper = { ratio: .6, sign: -1, source: 'derived' } as const;
  const lower = { ratio: .8, sign: -1, source: 'derived' } as const;
  const samples = [{ r_thigh: upper, r_shin: lower, r_upper_arm: upper, r_forearm: lower }];
  const armAndLeg = new Map<Limb, readonly string[]>([['r_arm', ['arm']], ['r_leg', ['leg']]]);
  const [arm, leg] = readDepthShade([sample], samples, { ...params, depth: { gait: 'walk' }, rest: 5 }, .8, armAndLeg);
  expect([arm!.window, leg!.window]).toEqual([5, 1]);
  expect(arm!.depth[0]).toBeCloseTo(-11, 12);
  expect(leg!.depth[0]).toBeCloseTo(-14, 12);
  expect(samples[0]!.r_shin).toEqual(lower);
});

test('shade refuses nonfinite smoothing of finite reconstructed samples', () => {
  const track = Array.from({ length: 5 }, () => points(1.05e308));
  const signs = [depth(1), depth(-1), depth(-1), depth(-1), depth(1)];
  const unsmoothed = readDepthShade(track, signs, params, .8, slots)[0]!;
  expect(unsmoothed.depth.every(z => z !== null && Number.isFinite(z))).toBe(true);
  expect(unsmoothed.farness).toEqual([0, 1, 1, 1, 0]);
  expect(() => readDepthShade(track, signs, { ...params, legs: 5 }, .8, slots)).toThrow(/DEPTH_SHADE_GEOMETRY:.*limb "r_leg" frame 2.*5-frame/);
  const control = readDepthShade(track.map(() => points(6)), signs, { ...params, legs: 5 }, .8, slots)[0]!;
  expect(control.smoothedDepth[2]).toBeCloseTo(-8 * 47 / 35, 12);
});
