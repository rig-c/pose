import { expect, test } from 'bun:test';
import type { CompiledDocument } from '@rig-c/core/core';
import type { RestBone } from '../src/map.ts';
import type { PoseSequence } from '../src/pose.ts';
import {
  readShoulderConfig, readShoulderSignal, shoulderOrigin, shoulderRigGuard, type ShoulderConfig,
} from '../src/shoulderlift.ts';
import {
  frameRuns, overFloor, projectSeams, readSeamDoc, readSeamPairs, seamLines,
} from '../src/seams.ts';

function config(): ShoulderConfig {
  const sampling = { resolutionPx: 1, pointErrorPx: 0 };
  const scale = { value: 1, absoluteError: 0, source: 'identity' };
  const hash = '0'.repeat(64);
  return {
    spec: 'rig-pose-shoulder-lift/1', sequenceSHA256: hash, rigSHA256: hash, person: '__proto__',
    camera: { mode: 'fixed', domain: 'picture', source: 'tripod', residualPx: 0 }, sampling,
    rest: { ...sampling, sequence: { path: 'rest', sha256: hash }, person: '__proto__', frames: [0], armsDown: true },
    painting: { ...sampling, path: 'art', sha256: hash, width: 32, height: 32, armsDown: true, points: {
      r_shoulder: [4, 8], l_shoulder: [12, 8], r_hip: [4, 16], l_hip: [12, 16], r_ear: [4, 0], l_ear: [12, 0],
    } },
    calibration: { cameraToPainting: { ...scale }, paintingToRig: { ...scale } },
    target: { bone: 'constructor', shoulders: { r: '__proto__', l: 'left' }, hips: { r: 'hip', l: 'hip' }, ears: { r: 'ear', l: 'ear' }, idle: 'add' },
  };
}

function sequence(): PoseSequence {
  return {
    spec: 'rig-pose-sequence/1', space: { units: 'picture-px', origin: 'top-left', y: 'down' },
    width: 32, height: 32, source: 'unit grid',
    cleaned: { spec: 'rig-pose-clean/1', params: { loop: false, legs: 1, rest: 1 }, spikes: { found: [], untested: [] }, jitter: { before: null, after: null } },
    frames: [0, 1].map(t => ({
      t, people: [{ id: '__proto__', joints: Object.fromEntries(Object.entries(config().painting.points)
        .map(([name, at]) => [name, { state: 'observed', at }])) }],
    })),
  };
}

test('own names, zero lift and an origin exactly on the bound remain valid', () => {
  const c = readShoulderConfig(JSON.stringify(config()), 'control');
  const result = readShoulderSignal(c, sequence(), sequence(), 0);
  expect(result.status).toBe('read');
  if (result.status === 'read') expect(result.frames.map(f => f.worldUnits)).toEqual([0, 0]);
  expect(() => shoulderOrigin('constructor', [8192, -8192], 1)).not.toThrow();
});

test('a JSON object shadowing toString still names both invalid fields', () => {
  const bad = { toString: 1 };
  expect(() => readShoulderConfig(JSON.stringify({ ...config(), spec: bad, camera: { ...config().camera, residualPx: bad } }), 'cfg'))
    .toThrow(/SHOULDER_LIFT_CONFIG: .*spec[\s\S]*camera.residualPx/);
});

type Plant = (active: PoseSequence, rest: PoseSequence, c: ShoulderConfig) => void;
const plants: [string, string, Plant][] = [
  ['empty track', 'SHOULDER_LIFT_INPUT', s => { s.frames = []; }],
  ['active hole', 'SHOULDER_LIFT_INPUT', s => { delete s.frames[1]; }],
  ['rest hole', 'SHOULDER_LIFT_INPUT', (_, r) => { delete r.frames[0]; }],
  ['sparse selection', 'SHOULDER_LIFT_CONFIG', (_, _r, c) => { c.rest.frames.length = 2; }],
  ['negative selection', 'SHOULDER_LIFT_CONFIG', (_, _r, c) => { c.rest.frames = [-1]; }],
  ['empty selection', 'SHOULDER_LIFT_CONFIG', (_, _r, c) => { c.rest.frames = []; }],
  ['nonfinite rest time', 'POSE_TIME', (_, r) => { r.frames[0]!.t = Infinity; }],
  ['overflowing microseconds', 'POSE_TIME', s => { s.frames[1]!.t = Number.MAX_VALUE; }],
  ['sparse x', 'SHOULDER_LIFT_JOINT', s => {
    const at = new Array(2) as [number, number];
    at[1] = 0;
    s.frames[0]!.people[0]!.joints.r_ear!.at = at;
  }],
  ['sparse people', 'SHOULDER_LIFT_INPUT', s => { s.frames[0]!.people.length = 2; }],
  ['inherited joints', 'SHOULDER_LIFT_JOINT', s => { const person = s.frames[1]!.people[0]!; person.joints = Object.create(person.joints); }],
  ['resolution halved to zero', 'SHOULDER_LIFT_CALIBRATION', (_, _r, c) => { c.sampling.resolutionPx = Number.MIN_VALUE; }],
  ['negative declared error', 'SHOULDER_LIFT_CONFIG', (_, _r, c) => { c.sampling.pointErrorPx = -1; }],
  ['sparse camera', 'SHOULDER_LIFT_CALIBRATION', (s, r, c) => {
    c.camera.mode = 'normalised';
    for (const seq of [s, r]) { seq.camera = new Array(2); seq.cameraSource = 'input'; }
  }],
];
for (const [label, code, plant] of plants) test('shoulder unknown for ' + label, () => {
  const s = sequence(), r = sequence(), c = config();
  plant(s, r, c);
  const result = readShoulderSignal(c, s, r, 0.3);
  expect(result.status === 'unknown' && result.problems.some(p => p.code === code)).toBe(true);
});

test('a nonfinite score threshold cannot silently accept a low score', () => {
  const s = sequence();
  s.frames[1]!.people[0]!.joints.r_ear!.score = 0;
  expect(readShoulderSignal(config(), s, sequence(), NaN)).toMatchObject({ status: 'unknown', problems: [{ code: 'SHOULDER_LIFT_INPUT' }] });
});

test('missing origin component cannot pass the magnitude guard', () => {
  expect(() => shoulderOrigin('control', new Array(2) as [number, number], 4)).toThrow(/SHOULDER_LIFT_RIG: .*control.*frame 4/);
});

test('a nonfinite shoulder rig point fails even when hip and ear calibration is exact', () => {
  const rest = new Map<string, RestBone>();
  for (const name of ['constructor', '__proto__', 'left', 'hip', 'ear']) {
    rest.set(name, { name, parent: ['__proto__', 'left'].includes(name) ? 'constructor' : null,
      active: true, length: 1, a: 1, b: 0, c: 0, d: 1, worldX: 0, worldY: name === 'ear' ? 16 : 0,
      rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1 });
  }
  const guard = () => shoulderRigGuard(config(), rest, { chains: [], translate: null, alternates: [] }, { constraints: [] } as unknown as CompiledDocument);
  expect(guard).not.toThrow();
  rest.set('__proto__', { ...rest.get('__proto__')!, worldX: Infinity });
  expect(guard).toThrow(/SHOULDER_LIFT_RIG: .*__proto__/);
});

const hit = { index: 0, time: 0, px: 4, cell: 1, box: [0, 0, 2, 2] };
const pair = { a: '__proto__', b: 'constructor', status: 'read' as const, opens: [0], gap: { frames: [hit] }, ghost: { frames: [] } };
const declared = readSeamPairs(JSON.stringify({ parts: [pair.a, pair.b].map((name, segment) => ({ name, limb: { name: 'toString', segment } })) }), 'parts');
const doc = (...pairs: unknown[]) => JSON.stringify({ spec: 'rigc-seam/1', pairs });
const read = (text: string) => readSeamDoc(text, 'seam.json');

test('valid sparse hit indices, shared kinds, empty readings, skip and unread remain distinct', () => {
  const line = { ...hit, index: 2, time: .2, px: 2 };
  const rows = read(doc({ ...pair, opens: [0, 2], gap: { frames: [hit, line] }, ghost: { frames: [hit] } }));
  const result = projectSeams(declared, rows, new Map());
  expect(result.seamPairs[0]).toMatchObject({ pair: '__proto__|constructor', status: 'read', opens: [0], underFloor: [2] });
  expect(result.seams.map(s => s.kind)).toEqual(['gap', 'ghost']);
  expect(seamLines(result, 10)[0]).toContain('0.000–0.000s');
  for (const status of ['read', 'skip'] as const) {
    const empty = read(doc({ ...pair, status, opens: [], gap: { frames: [] } }));
    expect(projectSeams(declared, empty, new Map()).seamPairs[0]?.status).toBe(status);
  }
  expect(projectSeams(declared, read(doc()), new Map()).seamPairs[0]?.status).toBe('unread');
  expect(projectSeams(declared, [], new Map([['__proto__|constructor', 'source failed']])).seamPairs[0]?.reason).toBe('source failed');
  expect(frameRuns([0, 1, 3])).toBe('[0-1, 3]');
  expect(frameRuns([])).toBe('[]');
});

for (const [field, value] of [['time', 0], ['cell', 1], ['box', [0, 0, 2, 2]]] as const) {
  test('JSON exponent overflow in seam ' + field, () => {
    const raw = doc(pair).replace('"' + field + '":' + JSON.stringify(value), '"' + field + '":' + (field === 'box' ? '[0,0,1e999,2]' : '1e999'));
    expect(() => read(raw)).toThrow(/SEAM_JSON: seam.json: pairs\[0\].gap.frames\[0\]/);
  });
}
for (const [label, bad] of Object.entries({
  'reversed box': { box: [3, 0, 2, 2] }, 'subtraction overflow': { box: [-1e308, 0, 1e308, 2] },
  'division overflow': { cell: Number.MIN_VALUE }, 'negative index': { index: -1 },
  'negative time': { time: -1 }, 'zero cells': { px: 0 },
})) test('seam hit refuses ' + label, () => {
  expect(() => read(doc({ ...pair, gap: { frames: [{ ...hit, ...bad }] } }))).toThrow(/SEAM_JSON: .*gap.frames\[0\]/);
});
for (const [label, bad] of Object.entries({
  'silently filtered opens': { opens: [0, '1'] }, 'extra opening': { opens: [0, 1] }, 'missing opening': { opens: [] },
  'duplicate opening': { opens: [0, 0] }, 'skip with hits': { status: 'skip' }, 'duplicate hits': { gap: { frames: [hit, hit] } },
  'time conflict': { ghost: { frames: [{ ...hit, time: 1 }] } },
})) test('seam pair refuses ' + label, () => {
  expect(() => read(doc({ ...pair, ...bad }))).toThrow(/SEAM_JSON: .*pairs\[0\]/);
});

test('a duplicate rendered pair cannot hide behind the first match', () => {
  expect(() => read(doc(pair, pair))).toThrow(/SEAM_JSON: .*pairs\[1\]/);
});

test('direct projection refuses sparse frames instead of filtering them away', () => {
  const rows = read(doc(pair));
  delete rows[0]!.gap.frames[0];
  expect(() => projectSeams(declared, rows, new Map())).toThrow(/SEAM_JSON: .*gap.frames\[0\]/);
});

test('floor refuses a sparse box', () => {
  expect(overFloor(hit)).toBe(true);
  expect(() => overFloor({ ...hit, box: new Array(4) })).toThrow('SEAM_JSON');
});
test('frame runs refuse sparse lists', () => {
  expect(() => frameRuns(new Array(1))).toThrow('SEAM_JSON');
});
test('seam lines refuse nonfinite rates', () => {
  expect(() => seamLines({ seamPairs: [], seams: [] }, Infinity)).toThrow('SEAM_JSON');
});
test('seam lines refuse nonfinite times', () => {
  const result = projectSeams(declared, [pair], new Map());
  result.seams[0]!.times[1] = NaN;
  expect(() => seamLines(result, 10)).toThrow('SEAM_JSON');
});

test('inherited seam measurements cannot supply a missing own hit', () => {
  const rows = read(doc(pair));
  rows[0]!.gap.frames[0] = Object.create(hit);
  expect(() => projectSeams(declared, rows, new Map())).toThrow(/SEAM_JSON: .*gap.frames\[0\]/);
});

test('an inherited person id cannot supply the configured track', () => {
  const s = sequence(), who = s.frames[0]!.people[0]!;
  s.frames[0]!.people[0] = Object.assign(Object.create({ id: who.id }), { joints: who.joints });
  const result = readShoulderSignal(config(), s, sequence(), 0);
  expect(result.status === 'unknown' && result.problems[0]?.code).toBe('SHOULDER_LIFT_INPUT');
});
