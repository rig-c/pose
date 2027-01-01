import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { knownSetsOf, MAP_SPEC, readMap, resolveMap, type RestBone, type RigSlider } from '../src/map.ts';
import { TRAVEL_IN_PLACE, type Joint } from '../src/pose.ts';
import { Refusal } from '../src/problems.ts';
import { retarget } from '../src/retarget.ts';
import { prepareInput } from '../src/retarget-input.ts';
import { directTargets } from '../src/retarget-targets.ts';
import { poseWorld } from '../src/retarget-world.ts';

const upper = { name: 'arm', bones: ['upper'], joints: ['r_shoulder', 'r_elbow'] };
const read = (fields: object) => readMap(JSON.stringify({ spec: MAP_SPEC, chains: [upper], ...fields }), 'map');
const bone = (name: string, overrides: Partial<RestBone> = {}): RestBone => ({
  name, parent: null, active: true, length: 1, rotationX: 0, rotationY: 90,
  scaleX: 1, scaleY: 1, worldX: 0, worldY: 0, a: 1, b: 0, c: 0, d: 1, ...overrides,
});
const bones = (...entries: RestBone[]) => new Map(entries.map(entry => [entry.name, entry]));
const point = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });
const opts = {
  minScore: 0.3, bends: 'refuse', bendTolerance: 0, flip: 'off', short: 'off',
  switchTolerance: 25, switchMin: 0, switchAt: 'first',
} as const;
const slider: RigSlider = {
  name: 'look', animation: 'turn', duration: 2, bone: null, property: null, from: 0, to: 1, scale: 1, range: [-10, 10],
};

function problemsOf(run: () => void) {
  try {
    run();
  } catch (error) {
    if (error instanceof Refusal) return error.problems;
    throw error;
  }
  throw new Error('Expected a named refusal');
}

test('setup x axes preserve collapse refusals and name nonfinite components', () => {
  expect(() => resolveMap(read({}), bones(bone('upper')), 'map')).not.toThrow();
  expect(() => resolveMap(read({}), bones(bone('upper', { a: 0 })), 'map')).toThrow(
    'MAP_AIM_LENGTH: chain "arm" — bone "upper" has a collapsed x axis at setup (scale 0); aim it at a descendant',
  );
  for (const a of [NaN, Infinity]) {
    const rest = bones(bone('upper', { a }), bone('dial', { a }));
    const map = read({ face: { yaw: { bone: 'dial', range: [-10, 10] } } });
    expect(problemsOf(() => resolveMap(map, rest, 'map'))).toEqual([
      { code: 'MAP_RESOLVES', text: 'map does not resolve against the rig' },
      { code: 'MAP_AIM_LENGTH', text: expect.stringMatching(/"upper".*finite/) },
      { code: 'MAP_AIM_LENGTH', text: expect.stringMatching(/"dial".*finite/) },
    ]);
  }
});

test('aim and translation resolve setup-point overflow, including a midpoint', () => {
  const map = read({
    chains: [{ ...upper, aim: ['left+right'] }],
    translate: { bone: 'root', joint: 'r_shoulder', scale: { pose: ['r_shoulder', 'r_elbow'], rig: ['root', 'left+right'] } },
  });
  const rest = (x: number) => bones(
    bone('root'), bone('upper', { parent: 'root' }),
    bone('left', { parent: 'upper', worldX: x }), bone('right', { parent: 'upper', worldX: x }),
  );
  resolveMap(map, rest(3), 'map');
  expect(problemsOf(() => resolveMap(map, rest(1e308), 'map'))).toEqual([
    { code: 'MAP_RESOLVES', text: 'map does not resolve against the rig' },
    { code: 'MAP_AIM_LENGTH', text: expect.stringMatching(/"upper".*"left[+]right".*finite/) },
    { code: 'MAP_TRANSLATE_SCALE', text: expect.stringMatching(/"left[+]right".*finite/) },
  ]);
});

test('named aim endpoints distinguish a missing bone from a collapsed setup direction', () => {
  const map = read({ chains: [{ ...upper, aim: ['upper>tip:tip'] }] });
  expect(() => resolveMap(map, bones(bone('upper')), 'map')).toThrow(/MAP_AIM_EXISTS: .*"tip:tip"/);
  expect(() => resolveMap(map, bones(bone('upper'), bone('tip', { parent: 'upper', length: 0 })), 'map'))
    .toThrow(/MAP_AIM_LENGTH: .*"upper" to "tip:tip".*same point/);
  expect(() => resolveMap(map, bones(bone('upper'), bone('tip', { parent: 'upper' })), 'map')).not.toThrow();
});

test('literal prototype names resolve while inherited slot declarations are ignored', () => {
  const map = read({
    chains: [{ ...upper, bones: ['constructor'] }],
    alternates: [{
      name: '__proto__', slots: { ['__proto__']: 'turn' }, chains: ['arm'],
      pose: { r_shoulder: [0, 0], r_elbow: [1, 0] },
    }],
    body: { sets: [{ set: '__proto__', above: 30 }] },
  });
  const rest = bones(bone('constructor'));
  const slots = new Map([['__proto__', { setup: null, attachments: new Set(['turn', 'rig-turn']) }]]);
  const inheritedSlots = { ['__proto__']: 'rig-turn' };
  Object.setPrototypeOf(inheritedSlots, { inherited: 'absent' });
  const rigDef = { slots: inheritedSlots, hides: [] };
  const sets = new Map([['__proto__', rigDef]]);
  expect(() => resolveMap(map, rest, 'map', slots, sets)).not.toThrow();
  expect(knownSetsOf(map, sets).get('__proto__')).toBe(rigDef);
  expect(knownSetsOf(map).get('__proto__')?.slots['__proto__']).toBe('turn');
  expect(() => resolveMap(map, rest, 'map', new Map([['__proto__', { setup: null, attachments: new Set() }]]), sets))
    .toThrow(/MAP_ALT_ATTACHMENT: set "__proto__" — slot "__proto__" has no attachment "rig-turn"/);
});

test('time-slider ownership does not collide with a literal bone name', () => {
  const rest = bones(bone('slider:look'));
  const sliders = new Map([[slider.name, slider]]);
  const map = read({ chains: [{ ...upper, bones: ['slider:look'] }], face: { yaw: { slider: 'look' } } });
  expect(() => resolveMap(map, rest, 'map', undefined, undefined, sliders)).not.toThrow();
  expect(map.face?.yaw).toMatchObject({ sliderTrack: 'look', sliderWindow: [0, 2], range: [-16, 16] });
  expect(() => resolveMap(
    read({ chains: [{ ...upper, bones: ['slider:look'] }], face: { yaw: { slider: 'look' }, pitch: { slider: 'look' } } }),
    rest, 'map', undefined, undefined, sliders,
  )).toThrow(/MAP_BONE_ONCE: slider "look" is in "face.yaw" and in "face.pitch"/);
});

test('readers and resolver distinguish malformed, disjoint, and narrowed slider ranges', () => {
  expect(() => read({ body: { yaw: { slider: 'look', range: new Array<number>(2) } } })).toThrow('MAP_BODY_RANGE');
  const rest = bones(bone('upper'), bone('dial'));
  const resolve = (range: [number, number], stated?: [number, number]) => {
    const map = read({ body: { yaw: { slider: 'dial', range: stated } } });
    resolveMap(map, rest, 'map', undefined, undefined, new Map([['look', { ...slider, bone: 'dial', range }]]));
    return map.body?.yaw;
  };
  expect(resolve([-10, 10], [-5, 6])).toMatchObject({ slider: 'look', bone: 'dial', range: [-5, 6] });
  expect(() => resolve([2, 9], [-5, 1])).toThrow(/MAP_BODY_RANGE: .*"look".*\[2, 1\]/);
  expect(() => resolve([NaN, Infinity])).toThrow(/MAP_BODY_RANGE: .*"look".*finite/);
  const timeAxis = () => read({ face: { yaw: { slider: 'look' } } });
  expect(() => resolveMap(
    timeAxis(), rest, 'map', undefined, undefined, new Map([['look', { ...slider, duration: Infinity }]]),
  )).toThrow(/MAP_FACE_RANGE: .*"look".*duration Infinity/);
});

function reachCase(neck: ReadonlyArray<readonly [number, number]>) {
  const rest = bones(
    bone('hip'), bone('scale', { parent: 'hip', worldX: 1 }),
    bone('chest', { parent: 'hip', worldY: 2 }), bone('neck', { parent: 'chest', worldX: 3, worldY: 2 }),
  );
  const map = read({
    chains: [{ name: 'reach', bones: ['chest'], joints: ['mid_hip', 'neck'], aim: ['neck'], reach: true }],
    translate: { bone: 'hip', joint: 'mid_hip', scale: { pose: ['mid_hip', 'l_hip'], rig: ['hip', 'scale'] } },
  });
  const frames = neck.map(([x, y]) => ({ r_hip: point(-1, 0), l_hip: point(1, 0), neck: point(x, y) }));
  const times = frames.map((_, i) => i);
  resolveMap(map, rest, 'map');
  return { rest, map, frames, times };
}

test('reach keeps the zero-distance hold and the exact rounded animation bytes', () => {
  const { rest, map, frames, times } = reachCase([[0, -2], [3, -2], [0, -2], [0, -5]]);
  const result = retarget(rest, map, frames, times, opts);
  expect(JSON.stringify(result.animation)).toBe(
    '{"duration":3,"tracks":[{"bone":"chest","property":"rotate","keys":[{"t":0,"v":[0]},{"t":1,"v":[0]},{"t":2,"v":[0]},{"t":3,"v":[90]}]},{"bone":"hip","property":"translate","keys":[{"t":0,"v":[0,0]},{"t":1,"v":[0,0]},{"t":2,"v":[0,0]},{"t":3,"v":[0,0]}]}]}',
  );
  expect(result.reachOrigin[0]?.posed).toEqual({ max: 2, frame: 0 });
  const zero = reachCase([[0, -2], [0, -2]]);
  expect(() => retarget(zero.rest, zero.map, zero.frames, zero.times, opts)).toThrow(
    /POSE_SEGMENT_ZERO: chain "reach" — bone "chest" .*posed origin on every frame/,
  );
});

test('reach refuses a nonfinite distance before returning motion or reach readings', () => {
  const { rest, map, frames, times } = reachCase([[3, -2], [1.4e308, -1.4e308]]);
  expect(problemsOf(() => retarget(rest, map, frames, times, opts))).toEqual([
    { code: 'POSE_LANDS', text: expect.stringMatching(/chain "reach" .*bone "chest" frame 1.*Infinity.*finite/) },
  ]);
});

for (const kind of ['prototype-provided', 'sparse', 'null', 'non-pair']) {
  test(`reach refuses a ${kind} travel sample`, () => {
    const { rest, map, frames, times } = reachCase([[3, -2], [3, -2]]);
    const input = prepareInput(rest, map, frames, times, opts, new Map(), new Map());
    const travel = new Array<[number, number]>(2);
    travel[0] = [0, 0];
    if (kind === 'prototype-provided') Object.setPrototypeOf(travel, Object.assign(Object.create(Array.prototype) as object, { 1: [0, 0] }));
    if (kind === 'null') travel[1] = null as unknown as [number, number];
    if (kind === 'non-pair') travel[1] = [0, 0, 0] as unknown as [number, number];
    expect(() => poseWorld({ ...input, travel }, directTargets(input))).toThrow(
      /POSE_LANDS: chain "reach" .*bone "chest" frame 1.*travel.*finite/,
    );
  });
}

function torsoCase(d: number) {
  const rest = bones(
    bone('hip', { d }), bone('spine', { parent: 'hip', worldY: 2 }),
    bone('neck', { parent: 'spine', worldY: 4 }),
  );
  const map = read({ chains: [
    { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'] },
    { name: 'trunk', bones: ['spine'], joints: ['mid_hip', 'neck'], aim: ['neck'] },
  ] });
  const frames = [0, 1].map(() => ({ r_hip: point(-1, 0), l_hip: point(1, 0), neck: point(1, -4) }));
  resolveMap(map, rest, 'map');
  return retarget(rest, map, frames, [0, 1], { ...opts, gait: 'walk', travel: TRAVEL_IN_PLACE });
}

test('torso anchoring writes finite local keys and refuses a singular pelvis by name', () => {
  const result = torsoCase(1);
  expect(result.pelvis?.anchor).toEqual({ gait: 'walk', bone: 'spine', point: 'neck', joint: 'neck', x: 0, factor: 1, neck: 0, sway: 0 });
  expect(result.animation.tracks.at(-1)).toEqual({ bone: 'spine', property: 'translate', keys: [{ t: 0, v: [-0.485, 0] }, { t: 1, v: [-0.485, 0] }] });
  expect(() => torsoCase(0)).toThrow(/POSE_LANDS: torso anchor bone "spine".*pelvis "hip".*determinant 0/);
});

test('the pelvis mutant site is unique and the live origin follows the parent turn', () => {
  const source = readFileSync(new URL('../src/retarget-world.ts', import.meta.url), 'utf8');
  expect(source.split('const r = turnAbove(parent, i) / DEG;')).toHaveLength(2);

  const { rest, map, frames, times } = reachCase([[3, -2], [3, -2]]);
  const input = prepareInput(rest, map, frames, times, opts, new Map(), new Map());
  const direct = directTargets(input);
  const world = poseWorld(input, direct);
  expect(world.posedOrigin('chest', 1)).toEqual([0, 2]);
  direct.restOf.set('hip', 0);
  direct.targets.set('hip', [0, 90]);
  const origin = world.posedOrigin('chest', 1);
  expect(origin[0]).toBeCloseTo(-2, 12);
  expect(origin[1]).toBeCloseTo(0, 12);
  world.aimReach!(map.chains[0]!);
  expect(world.reachAims.get('reach')?.aim[1]).toBeCloseTo(Math.atan2(2, 5) * (180 / Math.PI), 12);
});
