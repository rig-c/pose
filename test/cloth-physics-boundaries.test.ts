import { expect, test } from 'bun:test';
import { readModel } from '@rig-c/core/core';
import { discoverSkirtPhysics, emitPhysicsTracks, FITTED_PHYSICS_PROPS } from '../src/cloth-physics.ts';
import type { FittedPhysicsConstraint } from '../src/cloth-types.ts';
import type { AlternateSet, JointMap } from '../src/map.ts';
import { bridgeFrame, bridgePicks, fillBridgeGaps, ownValue } from '../src/switch-bridge.ts';
import type { Switch, SwitchOptions } from '../src/switch-types.ts';

const fitted: FittedPhysicsConstraint = {
  name: 'constructor', bone: 'panel', link: 0, mass: 1, damping: 0.98, strength: 100, inertia: 0.5, mix: 1,
};
const wind = { physics: fitted.name, property: 'wind', keys: [{ t: 0, v: [2] }] };
const motion = { animations: { dance: { tracks: [wind] } } };

test('emission replaces only fitted properties and preserves the stated value before float32 playback', () => {
  const idle = { tracks: [wind, { ...wind, property: 'mix' }] };
  const result = emitPhysicsTracks({ animations: { idle, constructor: idle } }, [fitted]);
  for (const animation of Object.values(result.animations)) {
    expect(animation.tracks).toEqual([wind, ...FITTED_PHYSICS_PROPS.map(property => ({
      physics: fitted.name, property, keys: [{ t: 0, v: [fitted[property]] }],
    }))]);
  }
  expect(idle.tracks).toHaveLength(2);
});

test('emission keeps an own __proto__ animation in JSON', () => {
  const result = emitPhysicsTracks({ animations: { ['__proto__']: motion.animations.dance } }, [fitted]);
  expect(Object.keys(result.animations)).toEqual(['__proto__']);
  expect(Object.getPrototypeOf(result.animations)).toBe(Object.prototype);
  expect(JSON.parse(JSON.stringify(result)).animations.__proto__.tracks).toHaveLength(6);
});

for (const value of [NaN, Infinity, -Infinity, 2 ** 128, Number.MIN_VALUE]) {
  test(`emission refuses a strength lost at float32 precision: ${value}`, () => {
    expect(() => emitPhysicsTracks(motion, [{ ...fitted, strength: value }])).toThrow(/CLOTH_FIT_CONSTRAINTS: .*"constructor".*strength.*float32/);
  });
}

test('emission accepts the smallest positive float32 mass but refuses zero', () => {
  expect(emitPhysicsTracks(motion, [{ ...fitted, mass: 2 ** -149 }]).animations.dance.tracks).toHaveLength(6);
  expect(() => emitPhysicsTracks(motion, [{ ...fitted, mass: 0 }])).toThrow(/CLOTH_FIT_CONSTRAINTS: .*mass.*positive/);
});

test('emission refuses sparse fitted links', () => {
  expect(() => emitPhysicsTracks(motion, new Array<FittedPhysicsConstraint>(1))).toThrow(/CLOTH_FIT_CONSTRAINTS: .*constraint 0/);
});

test('emission refuses duplicate fitted links', () => {
  expect(() => emitPhysicsTracks(motion, [fitted, fitted])).toThrow(/CLOTH_FIT_CONSTRAINTS: .*"constructor".*twice/);
});

test('emission preserves a global key and refuses to fit the global target by name', () => {
  const global = { ...wind, physics: '*', property: 'mix' };
  const input = { animations: { idle: { tracks: [global] } } };
  expect(emitPhysicsTracks(input, [fitted]).animations.idle.tracks[0]).toEqual(global);
  expect(() => emitPhysicsTracks(input, [{ ...fitted, name: '*' }])).toThrow(/CLOTH_FIT_CONSTRAINTS: .*"\*"/);
});

for (const dance of [null, { tracks: {} }, { tracks: new Array(1) }]) {
  test(`emission cannot silently skip or replace malformed tracks in ${JSON.stringify(dance)}`, () => {
    expect(() => emitPhysicsTracks({ animations: { dance } }, [fitted])).toThrow(/MOTION_SPEC: .*"dance"/);
  });
}

function model(mass = 1, strength = 100) {
  const mesh = { kind: 'mesh', vertices: { weighted: false, xy: [0, 0, 1, 0, 0, 1] }, triangles: [0, 1, 2], uvs: [0, 0, 1, 0, 0, 1] };
  return readModel(JSON.stringify({
    spec: 'rigc-compiled/1', spine: { sha256: '0'.repeat(64) }, referenceScale: 1,
    images: [], pageGrids: [], droppedStates: [], absentParts: [], meshBones: [], meshes: [],
    physics: [], deformTransforms: [], trackDerivations: [], rig: {}, animations: [], events: [],
    bones: [{ name: 'panel' }], slots: [{ name: 'skirt', bone: 'panel', setup: 'cloth' }],
    skins: [{ name: 'default', bones: [], constraints: {}, attachments: { skirt: { cloth: mesh } } }],
    constraints: [{ kind: 'physics', name: 'sway', bone: 'panel', declaredIn: 'rig', rotate: 1, mass, strength }],
  }), 'test rig');
}

function discover(doc: ReturnType<typeof model>, slots?: string[]) {
  return discoverSkirtPhysics(doc, { translate: null, chains: [], alternates: [] }, slots, 'test rig');
}

test('automatic and explicit mesh selection agree on the single root link', () => {
  expect(discover(model()).constraints.map(x => [x.record.name, x.link])).toEqual([['sway', 0]]);
  expect(discover(model(), ['skirt']).slots).toEqual(['skirt']);
});

test('discovery ignores inherited mesh slots', () => {
  const doc = model();
  const skins = doc.skins.map(skin => ({ ...skin, attachments: Object.create(skin.attachments) }));
  expect(() => discover({ ...doc, skins })).toThrow(/CLOTH_FIT_SLOTS: .*test rig/);
});

test('discovery refuses holes beside a valid slot', () => {
  expect(() => discover(model(), ['skirt'].concat(new Array<string>(1)))).toThrow(/CLOTH_FIT_SLOTS: .*slot 1/);
});

test('discovery refuses holes beside a valid constraint', () => {
  const doc = model();
  expect(() => discover({ ...doc, constraints: doc.constraints.concat(new Array(1)) })).toThrow(/CLOTH_FIT_CONSTRAINTS: .*constraint 1/);
});

test('discovery checks candidate zero after five-decimal mass rounding', () => {
  expect(discover(model(0.00001)).constraints).toHaveLength(1);
  expect(() => discover(model(0.000001))).toThrow(/CLOTH_FIT_CONSTRAINTS: .*"sway".*mass.*positive/);
});

test('discovery checks candidate zero for float32 overflow', () => {
  expect(() => discover(model(1, 2 ** 128))).toThrow(/CLOTH_FIT_CONSTRAINTS: .*"sway".*strength.*float32/);
});

test('a nonfinite rotation cannot qualify as positive', () => {
  const doc = model();
  const constraints = doc.constraints.map(c => c.record?.kind === 'physics' ? { ...c, record: { ...c.record, rotate: Infinity } } : c);
  expect(() => discover({ ...doc, constraints })).toThrow(/CLOTH_FIT_CONSTRAINTS: .*"sway".*rotate/);
});

function bridge() {
  const bone = '__proto__', cn = 'constructor';
  const drawing = (name: string, angle: number): AlternateSet => ({
    name, slots: {}, hides: [], chains: [cn], pose: { r_shoulder: [0, 0], r_wrist: [1, 0] },
    drawn: { [bone]: angle }, offsets: {}, turn: {}, frames: null,
  });
  const set0 = drawing('a', 0), set1 = drawing('b', 90);
  const group = [set0, set1];
  const map: JointMap = { translate: null, alternates: group, chains: [{
    name: cn, bones: [bone], joints: ['r_shoulder', 'r_wrist'], aim: ['x'], bend: 'free', reach: false, range: {},
  }] };
  const opts: SwitchOptions = { switchTolerance: 25, switchMin: 0, switchAt: 'first' };
  const times = [0, 1, 2, 3], targets = new Map([[bone, [0, 20, 45, 90]]]);
  const distances = new Map([['a', [0, 20, 45, 90]], ['b', [90, 70, 45, 0]]]);
  const byChain = new Map([...distances].map(([name, values]) => [name, new Map([[cn, values]])]));
  const input = { map, targets, times, opts, byChain, distances, hyst: 15, n: times.length };
  const clamps: Array<AlternateSet | null> = [set0, null, null, set1];
  const gap = { set0, set1, g0: 1, g1: 2, chains: [cn], heldSetFor: () => null, cClamp: new Map([[cn, clamps]]) };
  const span = (a: AlternateSet, i: number): Switch => ({
    set: a.name, chains: a.chains, slots: a.slots, hides: a.hides, offsets: a.offsets,
    from: i, to: i, frames: [i, i], distance: { max: 0, median: 0 },
    artTurn: {}, moved: { on: null, off: null },
  });
  const picks = () => bridgePicks(gap, input, span(set0, 0), span(set1, 3)).cPick;
  const crossing = () => bridgeFrame(gap, input, [cn]);
  const fill = (rows: ReturnType<typeof picks>) => fillBridgeGaps(gap, input, rows, group, { isFront: () => false });
  return { bone, cn, set0, set1, gap, input, clamps, picks, crossing, fill };
}

test('bridge uses own angles, inclusive halfway crossing, and the nearer pose on an unclaimed tie', () => {
  const { bone, cn, set0, set1, picks, crossing, fill } = bridge();
  expect(ownValue({}, bone)).toBeUndefined();
  expect(ownValue({}, cn)).toBeUndefined();
  expect(ownValue(set0.drawn, bone)).toBe(0);
  const rows = picks();
  expect(rows.get(cn)).toEqual([set0, set0, null, set1]);
  expect(crossing()).toBe(2);
  fill(rows);
  expect(rows.get(cn)?.[2]).toBe(set0);
});

test('a bridge needs a nonempty interior gap and ordered finite frame times', () => {
  const { gap, picks } = bridge();
  gap.g1 = 0;
  expect(picks).toThrow(/POSE_TIME: .*gap/);
});

test('an own tight turn holds through the leave threshold, then releases', () => {
  const { bone, clamps, set0, input, picks } = bridge();
  set0.turn = { [bone]: [-5, 5] };
  input.targets.set(bone, [0, 40, 41, 90]);
  picks();
  expect(clamps.slice(1, 3)).toEqual([set0, null]);
});

test('a bridge refuses overflow of the leave threshold', () => {
  const { input, picks } = bridge();
  input.opts.switchTolerance = Number.MAX_VALUE;
  input.hyst = Number.MAX_VALUE;
  expect(picks).toThrow(/POSE_LANDS: .*leaveTolerance.*Infinity/);
});

for (const times of [new Array<number>(4), [0, 1, 1, 3], [0, 1, Infinity, 3], [-1e308, -9e307, 0, 1e308]]) {
  test(`bridge refuses invalid time span ${JSON.stringify(times)}`, () => {
    const { input, picks } = bridge();
    input.times = times;
    expect(picks).toThrow(/POSE_TIME: .*frame/);
  });
}

test('missing chain distances cannot select the opposite drawing', () => {
  const { cn, input, picks } = bridge();
  input.byChain.get('a')!.set(cn, new Array(4));
  expect(picks).toThrow(/POSE_LANDS: .*"a".*"constructor".*frame 1/);
});

test('a missing paired drawing uses set distances, but a hole is not a tie at infinity', () => {
  const { set0, input, crossing } = bridge();
  set0.drawn = {};
  expect(crossing()).toBe(2);
  input.distances.clear();
  expect(crossing).toThrow(/POSE_LANDS: .*"a".*frame 1/);
});

test('a bridge refuses holes in targets', () => {
  const { bone, input, crossing } = bridge();
  input.targets.set(bone, new Array(4));
  expect(crossing).toThrow(/POSE_LANDS: .*"__proto__".*frame 1/);
});

test('a bridge refuses holes in clamps', () => {
  const { gap, cn, crossing } = bridge();
  gap.cClamp.set(cn, new Array(4));
  expect(crossing).toThrow(/POSE_LANDS: .*"constructor".*frame 1/);
});

test('a missing fraction series is optional, a supplied series needs a reading at the crossing', () => {
  const { clamps, set0, input, bone, crossing } = bridge();
  clamps[1] = set0;
  input.opts.shortInfo = { cutoff: 0.35, fractions: new Map() };
  expect(crossing()).toBe(2);
  input.opts.shortInfo = { cutoff: 0.35, fractions: new Map([[bone, [1, 1, NaN, 1]]]) };
  expect(crossing).toThrow(/POSE_LANDS: .*"__proto__".*frame 2.*fraction/);
});

test('overflow in a finite angle difference cannot suppress a crossing', () => {
  const { bone, set0, set1, crossing } = bridge();
  set0.drawn[bone] = -1e308;
  set1.drawn[bone] = 1e308;
  expect(crossing).toThrow(/POSE_LANDS: .*"__proto__".*angle/);
});

test('a tight hold needs a finite target difference', () => {
  const { bone, set0, picks, input } = bridge();
  set0.drawn[bone] = -1e308;
  set0.turn = { [bone]: [-1, 1] };
  input.targets.set(bone, [0, 1e308, 0, 0]);
  expect(picks).toThrow(/POSE_LANDS: .*"__proto__".*frame 1/);
});

test('a finite turn range cannot silently overflow into a loose hold', () => {
  const { bone, set0, picks } = bridge();
  set0.turn = { [bone]: [-1e308, 1e308] };
  expect(picks).toThrow(/POSE_LANDS: .*"__proto__".*turn/);
});

test('a front candidate with invalid distance cannot silently yield the gap', () => {
  const { gap, input, cn, set0, picks } = bridge();
  const front = { ...set0, name: 'front' };
  input.byChain.set(front.name, new Map([[cn, [0, 0, NaN, 0]]]));
  expect(() => fillBridgeGaps(gap, input, picks(), [front], { isFront: () => true })).toThrow(/POSE_LANDS: .*"front".*frame 2/);
});

test('a sparse pick row cannot skip gap filling', () => {
  const { cn, fill } = bridge();
  expect(() => fill(new Map([[cn, new Array(4)]]))).toThrow(/POSE_LANDS: .*"constructor".*frame 1/);
});

test('hand offsets decide a tie only with finite distances', () => {
  const { cn, input, picks, fill, set1 } = bridge();
  set1.pose.r_wrist = [0, 1];
  const hand = (v: number): Array<[number, number]> => [[0, 0], [0, 0], [v, v], [0, 0]];
  input.opts.handOffsets = new Map([[cn, hand(Number.MAX_VALUE)]]);
  expect(() => fill(picks())).toThrow(/POSE_LANDS: .*"constructor".*frame 2.*hand/);
  input.opts.handOffsets = new Map([[cn, [[0, 0], [0, 0], [0, 1], [0, 0]]]]);
  const rows = picks();
  fill(rows);
  expect(rows.get(cn)?.[2]).toBe(set1);
});
