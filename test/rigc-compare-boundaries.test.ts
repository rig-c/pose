import { expect, spyOn, test } from 'bun:test';
import * as child from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CompiledDocument } from '@rig-c/core/core';
import { compare, type CompareInput, type Frames } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
import { Refusal } from '../src/problems.ts';
import { attachmentBones, buildInto, folds, gate, readBuild, resolveRig, rigcVersion, runRigc, seamRender, slidersOf, slotsOf } from '../src/rigc.ts';

function refused(action: () => unknown, pattern: RegExp) {
  try {
    action();
  } catch (e) {
    expect(e).toBeInstanceOf(Refusal);
    expect((e as Refusal).message).toMatch(pattern);
    return;
  }
  throw new Error(`Expected refusal matching ${pattern}`);
}

function scratch(check: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'rigc-boundary-'));
  try { check(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('set names and slot keys survive JSON, including prototype names', () => scratch(dir => {
  writeFileSync(join(dir, 'rig.json'), '{"spec":"rigc-rig/1","name":"actor"}');
  expect(resolveRig(dir, undefined).sets.size).toBe(0);
  writeFileSync(join(dir, 'sets.json'), '{"spec":"rig-parts-sets/1","sets":{"constructor":{"slots":{"__proto__":"face","constructor":"body"}}}}');
  const slots = resolveRig(dir, undefined).sets.get('constructor')!.slots;
  expect(Object.entries(slots)).toContainEqual(['constructor', 'body']);
  expect(Object.hasOwn(slots, '__proto__')).toBe(true);
  expect(slots['__proto__']).toBe('face');
  expect(slots['toString']).toBeUndefined();
}));

test('a broken set cannot quietly lose a slot or hide', () => scratch(dir => {
  writeFileSync(join(dir, 'rig.json'), '{"spec":"rigc-rig/1","name":"actor"}');
  writeFileSync(join(dir, 'sets.json'), '{"spec":"rig-parts-sets/1","sets":[{"name":"turn","slots":{"arm":42},"hides":[null]}]}');
  refused(() => resolveRig(dir, undefined), /SETS_SPEC: .*turn.*arm.*42[\s\S]*hides/);
}));

test('directories posing as specs and missing build outputs have named paths', () => scratch(dir => {
  writeFileSync(join(dir, 'rig.json'), '{"spec":"rigc-rig/1","name":"actor"}');
  expect(resolveRig(dir, undefined).motion).toBeNull();
  mkdirSync(join(dir, 'motion.json'));
  refused(() => resolveRig(dir, undefined), /RIG_PATH: .*motion.json/);
  refused(() => resolveRig(dir, dir), /RIG_PATH: .*base-motion/);
  refused(() => readBuild(dir), /RIG_BUILD: .*skeleton.model.json/);
  refused(() => gate('rig', {}, join(dir, 'rig.json'), 'spine'), /RIG_PATH: .*rig.json/);
}));

test('only own slots and own attachment bindings count', () => {
  const mesh = { geometry: { kind: 'mesh', vertices: { weighted: true, bindings: [[{ bone: 'bound' }]] } } };
  const attachments = Object.create({ inherited: { mesh } });
  attachments.own = Object.create({ inherited: mesh });
  attachments.own.mesh = mesh;
  const doc = { slots: ['own', 'inherited'].map(name => ({ name, bone: 'rest' })), skins: [{ attachments }] } as unknown as CompiledDocument;
  expect(attachmentBones(doc, 'own', 'mesh')).toEqual(['bound']);
  expect(attachmentBones(doc, 'own', 'inherited')).toEqual(['rest']);
  expect(slotsOf(doc).get('inherited')!.attachments.size).toBe(0);
});

test('slider ranges stay ordered and finite through scaling and rounding', () => {
  const range = (duration: number, scale: number) => slidersOf({
    constraints: [{ name: 'dial', kind: 'slider', record: { kind: 'slider', bone: 'driver', scale, timelines: { duration } } }],
  } as unknown as CompiledDocument).get('dial')!.range;
  expect(range(1, -2)).toEqual([-0.5, 0]);
  expect(range(1e305, 1)).toEqual([0, 1e305]);
  refused(() => range(Number.MAX_VALUE, 0.5), /RIG_SLIDER: .*dial.*Infinity/);
});

// Intercept only this synchronous call. Check the named binding before invoking the launcher.
function withChild(result: Partial<child.SpawnSyncReturns<string>> | Error, check: () => void) {
  const spy = spyOn(child, 'spawnSync');
  try {
    if (result instanceof Error) spy.mockImplementation(() => { throw result; });
    else spy.mockReturnValue({ pid: 1, status: 0, signal: null, output: [], stdout: '', stderr: '', ...result });
    expect(Object.is(spawnSync, spy)).toBe(true);
    check();
  } finally { spy.mockRestore(); }
}

test('launch errors, signals and normal nonzero exits retain their diagnostic', () => {
  withChild({ status: 2, stderr: 'usage' }, () => expect(runRigc(['build'])).toEqual({ args: ['build'], status: 2, out: 'usage' }));
  withChild({ status: null, signal: 'SIGTERM' }, () => expect(runRigc(['build']).out).toContain('SIGTERM'));
  withChild(new Error('cannot launch'), () => expect(runRigc(['build']).out).toContain('cannot launch'));
  withChild({ error: new Error('buffer full') }, () => {
    const result = buildInto('rig', 'motion', 'out', 'spine');
    expect(result.green).toBe(false);
    expect(result.fails.join(' ')).toContain('buffer full');
  });
});

test('a failed version query cannot claim compiler provenance', () => {
  withChild({ stdout: '3.0.0\n', stderr: 'entry: cli.ts\n' }, () => expect(rigcVersion()).toEqual({ version: '3.0.0', entry: 'cli.ts' }));
  withChild({ status: 1, stderr: 'failure' }, () => refused(rigcVersion, /RIGC_VERSION: .*failure/));
});

test('render metadata and times must belong to this animation, otherwise folds are unread', () => scratch(dir => withChild({}, () => {
  const out = join(dir, 'render');
  const set = join(out, 'take');
  mkdirSync(set, { recursive: true });
  const read = () => folds('build', 'take', dir, 24);
  const frames = join(out, 'frames.json');
  writeFileSync(frames, '{"spec":"rigc-frames/1","sets":[{"animation":"take","dir":"take","fps":24,"sampled":2}]}');
  const write = (time: number | null, animation = 'take') => writeFileSync(join(set, 'folds.json'), JSON.stringify({
    spec: 'rigc-folds/1', animation, fps: 24, meshes: [{ slot: 'a', attachment: 'b', frames: [{ index: 0, time }] }],
  }));
  write(0);
  expect(read().meshes).toEqual([{ slot: 'a', attachment: 'b', times: [0] }]);
  write(null);
  expect(read().meshes).toBeNull();
  expect(read().run.out).toContain('time');
  write(0, 'another');
  expect(read().meshes).toBeNull();
  writeFileSync(frames, '{');
  expect(read().meshes).toBeNull();
  expect(seamRender('build', 'take', dir, 24, [['a', 'b']]).seam).toBeNull();
})));

test('render readers stay inside the output even through links', () => scratch(dir => withChild({}, () => {
  const out = join(dir, 'render');
  mkdirSync(out);
  const frames = (name: string) => writeFileSync(join(out, 'frames.json'), JSON.stringify({
    spec: 'rigc-frames/1', sets: [{ animation: 'take', fps: 24, sampled: 1, dir: name }],
  }));
  const read = () => seamRender('build', 'take', dir, 24, [['a', 'b']]);
  const seam = '{"spec":"rigc-seam/1","animation":"take","fps":24,"pairs":[]}';
  writeFileSync(join(dir, 'seam.json'), seam);
  mkdirSync(join(out, 'take'));
  writeFileSync(join(out, 'take', 'seam.json'), seam);
  frames('take');
  expect(read().seam?.text).toBe(seam);
  frames('..');
  expect(read().seam).toBeNull();
  symlinkSync(dir, join(out, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  frames('link');
  expect(read().seam).toBeNull();
  expect(read().run.out).toContain('rigc: ');
})));

const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [{ name: 'trunk', bones: ['chest'], joints: ['mid_hip', 'mid_shoulder'], aim: ['neck'] }] }), 'map');
function input(times: number[], frames: Frames = times.map(() => ({}))): CompareInput {
  return {
    reference: { where: 'ref', frames, times }, render: { where: 'ren', frames, times: [...times] },
    map, spans: null, hands: null, cloth: null, retargetScale: null,
  };
}
const point = (x: number, y: number) => ({ state: 'observed' as const, at: [x, y] as [number, number] });

test('empty, missing, sparse and inherited samples are distinct', () => {
  refused(() => compare(input([])), /COMPARE_FRAMES: .*0 frames/);
  expect(compare(input([0], [Object.create({ r_hip: point(0, 0), l_hip: point(1, 0) })])).hipWidth.reference).toBeNull();
  expect(compare(input([0])).duration).toBe(0);
  refused(() => compare(input([0], new Array(1))), /COMPARE_FRAMES: .*ref.*frame 0/);
  const times = new Array<number>(2);
  times[1] = 1;
  const data = input(times);
  data.render = { ...data.render, times: [0, 1] };
  refused(() => compare(data), /COMPARE_TIMES: .*ref.*frame 0/);
});

test('null hands are unmeasured, holes and infinite scores are invalid', () => {
  const data = input([0, 1]);
  const side = { where: 'hands', times: [0, 1], r: [null, null] as (number | null)[], l: [null, null] };
  data.hands = { reference: side, render: side };
  expect(compare(data).findings).toEqual([]);
  delete side.r[1];
  refused(() => compare(data), /COMPARE_HANDS.*hands.*frame 1/);
  side.r[1] = Infinity;
  refused(() => compare(data), /COMPARE_HANDS.*Infinity/);
});

test('the last frame interval does not make an infinite duration', () => {
  expect(compare(input([0, 0.075])).duration).toBe(0.15);
  expect(compare(input([0, 1e305])).duration).toBe(2e305);
  refused(() => compare(input([0, Number.MAX_VALUE])), /COMPARE_TIMES: .*duration/);
});

test('extreme coordinates cannot silently lose a measure or report an infinite speed', () => {
  const hips = { r_hip: point(0, 0), l_hip: point(0.1, 0) };
  expect(compare(input([0], [hips])).hipWidth.reference).toBe(0.1);
  refused(() => compare(input([0], [{ r_hip: point(-1e308, 0), l_hip: point(1e308, 0) }])), /COMPARE_.*hip/);
  refused(() => compare(input([0], [{ r_eye: point(-1e308, 0), l_eye: point(1e308, 0) }])), /COMPARE_.*eye/);
  refused(() => compare(input([0, 1], [{ ...hips, r_ankle: point(0, 0) }, { ...hips, r_ankle: point(1e308, 0) }])), /COMPARE_.*ankle/);
});

test('no adjacent ankle positions means foot plant was never measured', () => {
  const data = input([0], [{ r_hip: point(0, 0), l_hip: point(1, 0) }]);
  const plant = compare(data).units.flatMap(u => u.measures).find(m => m.measure === 'footPlant')!;
  expect(plant.overBar).toBe(0);
  expect(plant.notMeasured).toContain('ankle');
});

test('a sparse cloth track or non-finite carried stroke cannot be graded', () => {
  const times = Array.from({ length: 16 }, (_, i) => i / 16);
  const data = input(times);
  const track = { times, where: 'cloth', hipWidth: 1, hip: [...times], hem: [...times] };
  data.retargetScale = 1;
  data.cloth = { reference: { ...track, unit: 'picture px' }, render: { ...track, unit: 'rig world units' }, windows: [{ name: 'A', from: 0, to: 1 }] };
  expect(compare(data).cloth!.stroke.render).toBe(0.2);
  delete track.hem[1];
  refused(() => compare(data), /COMPARE_CLOTH.*hem.*frame 1/);
  track.hem[1] = times[1]!;
  data.cloth.render.hipWidth = Number.MIN_VALUE;
  refused(() => compare(data), /COMPARE_CLOTH.*stroke/);
});

test('success without a model is not a green build', () => scratch(dir => withChild({}, () => {
  const result = buildInto('rig', 'motion', dir, 'spine');
  expect(result.green).toBe(false);
  expect(result.fails.join(' ')).toContain('skeleton.model.json');
})));

test('the gate refuses non-finite motion values before JSON can substitute null', () => scratch(dir => withChild({}, () => {
  refused(() => gate('rig', { tracks: [{ angle: Infinity }] }, dir, 'spine'), /MOTION_JSON: .*angle.*Infinity/);
})));

test('a sparse reference clock cannot skip validation against a dense render', () => {
  const data = input([0, 1]);
  data.reference = { ...data.reference, times: new Array<number>(2) };
  refused(() => compare(data), /COMPARE_TIMES: .*ref.*frame 0/);
});

test('two non-overlapping sets of joints give no measured directions', () => {
  const data = input([0, 1], [{ r_shoulder: point(0, 0) }, { r_elbow: point(1, 1) }]);
  data.map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [{ name: 'arm', bones: ['arm'], joints: ['r_shoulder', 'r_elbow'], aim: ['tip'] }] }), 'map');
  expect(compare(data).units.find(u => u.unit === 'arms')!.measures[0]!.notMeasured).toContain('arm/arm');
});

test('an unavailable launcher blocks the base gate and leaves both optional renders unread', () => scratch(dir => {
  withChild(new Error('launcher unavailable'), () => {
    const built = gate('rig', {}, dir, 'spine');
    expect(built.green).toBe(false);
    expect(built.run.status).toBe(1);
    expect(built.fails.join(' ')).toContain('launcher unavailable');
    const f = folds('build', 'take', dir, 24);
    const s = seamRender('build', 'take', dir, 24, [['a', 'b']]);
    expect([f.meshes, s.seam, s.frames]).toEqual([null, null, null]);
    expect([f.run.status, s.run.status]).toEqual([1, 1]);
  });
  withChild({ stdout: '..  2 assertions: 2 measured\n' }, () => {
    mkdirSync(join(dir, 'build'));
    const model = join(dir, 'build', 'skeleton.model.json');
    writeFileSync(model, JSON.stringify({
      spec: 'rigc-compiled/1', spine: { sha256: '0'.repeat(64) }, referenceScale: 1,
      images: [], pageGrids: [], droppedStates: [], absentParts: [], meshBones: [], meshes: [],
      physics: [], deformTransforms: [], trackDerivations: [], rig: {},
      bones: [{ name: 'root' }], constraints: [], animations: [], events: [], slots: [], skins: [],
    }));
    const built = gate('rig', {}, dir, 'spine');
    expect(built.green).toBe(true);
    expect(built.summary).toBe('2 assertions: 2 measured');
    expect(readBuild(built.build).bones[0]!.name).toBe('root');
    writeFileSync(model, '{}');
    refused(() => readBuild(built.build), /RIG_BUILD: .*skeleton.model.json/);
  });
}));
