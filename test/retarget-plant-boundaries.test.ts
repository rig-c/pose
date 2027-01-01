import { expect, test } from 'bun:test';
import type { JointMap, RestBone } from '../src/map.ts';
import { Problems, Refusal } from '../src/problems.ts';
import { finalLegPose, plantLegs } from '../src/retarget-plant.ts';
import {
  artRangeLine, bindFrames, bindProblems, boundMasks, median, phaseLines, runsOf, spanOf,
  switchBindLines, switchBinds, switchLine, switchMinLines, switchTurnLines,
} from '../src/switch-report.ts';
import type { ArtRange, FrameRun, Switch } from '../src/switch-types.ts';

const max = Number.MAX_VALUE;
function refuses(run: () => unknown, pattern: RegExp) {
  try { run(); } catch (error) {
    expect(error).toBeInstanceOf(Refusal);
    expect((error as Refusal).message).toMatch(pattern);
    return;
  }
  throw new Error(`expected refusal matching ${pattern}`);
}

function fixture() {
  const bone = (name: string, parent: string | null): RestBone => ({
    name, parent, active: true, a: 1, b: 0, c: 0, d: 1, worldX: 0, worldY: 0,
    rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 3,
  });
  const root = bone('constructor', null);
  const hip = bone('__proto__', root.name);
  const rest = new Map([[hip.name, hip], [root.name, root]]);
  const map: JointMap = { chains: [], alternates: [], translate: {
    bone: hip.name, joint: 'r_hip', scale: { pose: ['r_hip', 'l_hip'], rig: [root.name, hip.name] },
  } };
  const [input, direct, measured]: Parameters<typeof plantLegs> = [{
    rest, map, opts: { minScore: 0, bends: 'refuse', bendTolerance: 0, flip: 'off', short: 'off',
      switchMin: 0, switchTolerance: 1, switchAt: 'first' },
    slots: new Map(), rigSets: new Map(), p: new Problems(), n: 2, t0: 0, keyTimes: [0, 1],
    endOf: i => i + 1, secondsOf: ([i, j]) => j - i + 1, head: null, hips: null, headAnchorBone: null,
    series: new Map(), good: new Map(), holds: [], heldOf: () => ({ never: 'unused' }), heldPt: () => null,
    turns: [], turnsUnread: [], t: map.translate, scale: { factor: 1, pose: 1, rig: 1 }, scaleLengths: [1, 1],
    travel: [[0, 0], [2, 1]], poseTravel: [[0, 0], [2, 1]],
  }, {
    targets: new Map(), restOf: new Map(), pelvisChain: null, track: null, fromTrack: null, anchorOf: null,
    short: [], endOn: [], fractions: new Map(), flips: [], bends: [],
  }, {
    legScaleOn: false, plantOn: false, inPlace: true, legs: { problems: [] }, feet: null, legPath: null, legTop: null,
    aimX: new Map(), continuousScale: [1, 1], poseScale: null, legScale: [], scales: new Map(), segments: [],
    figureScale: { maxStep: { step: 0, frame: 0, t: 0 }, endOverStart: 1, frames: [] },
    trunkScaleBone: null, trunkScale: null,
  }];
  const plant = () => plantLegs(input, direct, measured);
  return { input, measured, root, hip, plant };
}

function withLegs() {
  const f = fixture();
  const { input, measured, hip } = f;
  const leg = (side: 'r' | 'l') => {
    const ankleBone = side + '_leg';
    input.series.set(side + '_hip', [[0, 0], [0, 0]]);
    input.series.set(side + '_ankle', [[0, 3], [0, 3]]);
    const chain = { name: side, bones: [ankleBone], aim: ['x'], joints: [side + '_hip', side + '_ankle'],
      bend: 'free' as const, reach: false, range: {} };
    input.map.chains.push(chain);
    return { side, ankleBone, chain };
  };
  const legs = { r: leg('r'), l: leg('l') };
  const right = { ...hip, name: legs.r.ankleBone, parent: hip.name };
  const left = { ...right, name: legs.l.ankleBone };
  input.rest = new Map([...input.rest, [right.name, right], [left.name, left]]);
  measured.legs = { legs };
  measured.legPath = [hip.name, right.name, left.name];
  measured.legTop = hip.name;
  measured.feet = { legLength: { r: 3, l: 3 }, support: [null, null], supports: [], jumps: [], steps: [], changes: [] };
  return { ...f, right, final: () => finalLegPose(input, measured, f.plant()) };
}

test('a reflected parent and prototype-like bone names preserve the local key and world origin', () => {
  const { root, plant } = fixture();
  root.a = -2;
  expect(plant().translateTrack?.keys[1]).toEqual({ t: 1, v: [-1, 1] });
  expect(plant().origin?.at[1]).toEqual([2, 1]);
  expect(plant().openDrift).toBe(2);
});

test('a singular or overflowing parent cannot collapse a translation', () => {
  const { root, plant } = fixture();
  root.d = 0;
  refuses(plant, /MAP_TRANSLATE_PARENT:.*constructor.*determinant 0/);
  root.a = root.d = max;
  refuses(plant, /MAP_TRANSLATE_PARENT:.*determinant Infinity/);
});

test('finite large keys and open drift survive rounding without manufacturing infinity', () => {
  const { input, plant } = fixture();
  input.travel[1] = [max, -0.0001];
  expect(plant().translateTrack?.keys[1]?.v).toEqual([max, 0]);
  expect(plant().openDrift).toBe(max);
});

test('a world origin or local coordinate that overflows refuses by bone and frame', () => {
  const { hip, root, input, plant } = fixture();
  input.travel[1] = [max, 0];
  hip.worldX = max;
  refuses(plant, /POSE_SCALE:.*__proto__.*frame 1.*Infinity/);
  hip.worldX = 0;
  root.a = 0.5;
  refuses(plant, /POSE_SCALE:.*__proto__.*frame 1.*Infinity/);
});

test('empty, sparse and nonfinite motion inputs do not produce keys', () => {
  const { input, plant } = fixture();
  input.n = 0;
  refuses(plant, /POSE_TIME:.*0 frames/);
  input.n = 2;
  delete input.keyTimes[1];
  refuses(plant, /POSE_TIME:.*frame 1/);
  input.keyTimes[1] = 1;
  delete input.travel[1];
  refuses(plant, /POSE_SCALE:.*frame 1/);
  input.travel[1] = [NaN, 0];
  refuses(plant, /POSE_SCALE:.*frame 1.*NaN/);
});

test('no scale track leaves setup intact and a path error keeps its diagnostic', () => {
  const { plant, measured, right } = withLegs();
  expect(plant().poseLegs(1).m.get(right.name)).toEqual([1, 0, 0, 1]);
  measured.legPath!.push('not-a-bone');
  refuses(() => plant().poseLegs(1), /LEGS_MAP:.*not-a-bone.*missing/);
});

test('a hole inside a scale track cannot silently become unit scale', () => {
  const { plant, measured, hip } = withLegs();
  measured.scales.set(hip.name, [1, 0.5]);
  expect(plant().poseLegs(1).m.get(hip.name)?.[0]).toBe(0.5);
  measured.scales.set(hip.name, new Array<number>(2));
  refuses(() => plant().poseLegs(1), /LEGS_MAP:.*__proto__.*frame/);
});

test('a missing ankle sample is not dropped by the straight-length percentile', () => {
  const { input, plant } = withLegs();
  expect(plant().legStraight).toEqual({ r: 3, l: 3 });
  delete input.series.get('r_ankle')![1];
  refuses(plant, /LEGS_MAP:.*r.*frame 1/);
});

test('support holes and tracked frames beyond the clip refuse before the plant', () => {
  const { measured, plant } = withLegs();
  measured.plantOn = true;
  expect(plant().floor).toBeNull();
  delete measured.feet!.support[1];
  refuses(plant, /LEGS_MAP:.*support.*frame 1/);
  measured.feet!.support[1] = null;
  measured.feet!.tracked = [{ side: 'r', frames: [1, 2] }];
  refuses(plant, /LEGS_MAP:.*tracked.*2/);
});

test('setup length and final ankle addition are checked independently', () => {
  const { input, measured, right, plant, final } = withLegs();
  measured.legScaleOn = true;
  expect(final().ankles?.at.r[1]).toEqual([5, 1]);
  right.length = max;
  right.a = 2;
  refuses(plant, /LEGS_MAP:.*r_leg.*Infinity/);
  right.a = 1;
  input.travel[1] = [max, 1];
  refuses(final, /LEGS_MAP:.*r_leg.*frame 1.*Infinity/);
});

const sw: Switch = {
  set: '__proto__', chains: ['arm'], slots: { ['__proto__']: 'drawing' }, hides: [], offsets: { constructor: [1, 2] as [number, number] },
  frames: [0, 1], from: 0, to: 1, distance: { max: 2, median: 1 }, artTurn: {}, moved: { on: null, off: null },
};
const map: JointMap = { translate: null, chains: [], alternates: [{
  name: sw.set, slots: sw.slots, hides: [], offsets: {}, chains: [], pose: {}, drawn: {}, turn: {}, frames: null,
  bind: { cycle: 3, at: [[2, 3]] },
}] };
const run: FrameRun = { frames: [0, 1], count: 2, seconds: 0.2 };
const art: ArtRange = { set: sw.set, bone: 'arm', chain: 'arm', frames: [0, 1], seconds: 1,
  turn: 3, limits: [-2, 2], maxOverflow: 1, clamped: false };

test('runs keep their gap semantics, cycle tails clip and own names survive formatting', () => {
  expect(runsOf([], 0)).toEqual([]);
  expect(runsOf([true, false, true], 1)).toEqual([[0, 2]]);
  expect(boundMasks(map.alternates, 4).get(sw.set)).toEqual([true, false, true, true]);
  expect(bindFrames({ cycle: null, at: [[2, 9]] }, 3)).toEqual([[2, 2]]);
  expect(switchLine(sw, [0, 1])).toContain('"__proto__" = "drawing"');
  expect(switchLine(sw, [0, 1])).toContain('"constructor" (1, 2)');
  expect(spanOf([0, 1], [0, 1])).toBe('frames 0–1 (t=0.000–1.000s)');
  expect(artRangeLine(art, [0, 1])).toContain('turned +3.0°');
  expect(phaseLines(map, [])).toEqual([]);
});

test('median is finite at the extremes and rejects missing or invalid observations', () => {
  expect(median([max, max])).toBe(max);
  expect(median([-max, max])).toBe(0);
  for (const values of [[], new Array<number>(3), [1, 2, Infinity], [NaN]]) {
    refuses(() => median(values), /SWITCH_REPORT:.*median/);
  }
});

test('flag holes and invalid gaps cannot silently change a run', () => {
  refuses(() => runsOf(new Array<boolean>(2), 1), /SWITCH_REPORT:.*frame 0/);
  refuses(() => runsOf([true, false, true], Infinity), /SWITCH_REPORT:.*gap/);
});

test('invalid cycle arithmetic and sparse ranges are refused, including in the collecting reader', () => {
  refuses(() => bindFrames({ cycle: NaN, at: [[0, 1]] }, 3), /SET_BIND_FRAMES:.*cycle/);
  refuses(() => bindFrames({ cycle: null, at: new Array(1) }, 2), /SET_BIND_FRAMES:.*range/);
  refuses(() => bindFrames({ cycle: null, at: [[0, 1]] }, -1), /SET_BIND_FRAMES:.*-1/);
  const bad = { ...map.alternates[0]!, bind: { cycle: null, at: [] } };
  expect(bindProblems({ ...map, alternates: [bad] }, 2).frames[0]).toMatch(/__proto__.*range/);
});

test('bind evidence counts distinct shown frames and names a missing source bind', () => {
  const binds = switchBinds(map, 4);
  expect(switchBindLines(map, binds, [sw])[0]).toContain('shown on 1/3');
  expect(switchBindLines(map, binds, [sw, sw])[0]).toContain('shown on 1/3');
  refuses(() => switchBindLines({ ...map, alternates: [] }, binds, []), /SET_BIND_FRAMES:.*__proto__/);
});

test('time, offset and angle formatting refuse invalid readings by name', () => {
  refuses(() => spanOf([0, 1], [0]), /SWITCH_REPORT:.*frame 1/);
  refuses(() => switchLine(sw, [0, Infinity]), /SWITCH_REPORT:.*frame 1/);
  refuses(() => switchLine({ ...sw, offsets: { arm: [0, NaN] } }, [0, 1]), /SWITCH_REPORT:.*arm.*NaN/);
  refuses(() => artRangeLine({ ...art, shortfall: Infinity }, [0, 1]), /SWITCH_REPORT:.*shortfall.*Infinity/);
  refuses(() => artRangeLine({ ...art, turn: NaN }, [0, 1]), /SWITCH_REPORT:.*turn.*NaN/);
});

test('suppressed runs require nearest evidence and summaries validate even unlisted runs', () => {
  const row = { set: sw.set, nearest: [run], suppressed: [run], turned: [run] };
  expect(switchMinLines([row], 1)[0]).toContain('the longest frames 0–1 (2 frames, 0.200s)');
  expect(switchTurnLines([row], 2)[0]).toContain('not shown on 2 frame(s)');
  refuses(() => switchMinLines([{ ...row, nearest: [] }], 1), /SWITCH_REPORT:.*__proto__.*nearest/);
  refuses(() => switchTurnLines([{ ...row, turned: [run, run, run, run, { ...run, seconds: NaN }] }], 2), /SWITCH_REPORT:.*seconds.*NaN/);
  refuses(() => switchMinLines([{ ...row, suppressed: new Array(1) }], 1), /SWITCH_REPORT:.*suppressed/);
});

test('pose travel and tracked support must remain finite when planting', () => {
  const { measured, input, plant } = withLegs();
  measured.plantOn = true;
  input.poseTravel[1] = [Infinity, 0];
  refuses(plant, /POSE_SCALE:.*frame 1.*Infinity/);
});

test('a support span must begin on its stated side', () => {
  const { measured, plant } = withLegs();
  measured.plantOn = true;
  measured.feet!.supports = [{ side: 'r', frames: [0, 1] }];
  refuses(plant, /LEGS_MAP:.*support.*frame 0/);
});

test('a missing chain does not become an empty list of bound bones', () => {
  const bad = { ...map.alternates[0]!, chains: ['missing'] };
  expect(bindProblems({ ...map, alternates: [bad] }, 4).frames[0]).toMatch(/__proto__.*missing/);
});

test('phase and switch readings do not silently skip holes or print nonfinite speeds', () => {
  const phase = { ...map.alternates[0]!, bind: undefined, phase: 'left-step' as const };
  const phased = { ...map, alternates: [phase] };
  expect(phaseLines(phased, [])[0]).toContain('no r support span');
  refuses(() => phaseLines(phased, new Array(1)), /SWITCH_REPORT:.*switch/);
  const on = { frame: [0, 1] as [number, number], frames: 1, seconds: 1,
    window: [0, 1] as [number, number], speed: { old: 0, new: Infinity } };
  refuses(() => switchLine({ ...sw, moved: { on, off: null } }, [0, 1]), /SWITCH_REPORT:.*speed.*Infinity/);
});

test('the ankle must occur on the final leg path before tip lookup', () => {
  const { measured, final } = withLegs();
  measured.legScaleOn = true;
  measured.legPath!.pop();
  refuses(final, /LEGS_MAP:.*l_leg.*path/);
});

test('a partial support span cannot erase a floor reading', () => {
  const { measured, plant } = withLegs();
  measured.plantOn = true;
  measured.feet!.support = ['r', 'r'];
  measured.feet!.supports = [{ side: 'r', frames: [0, 1] }];
  expect(plant().floor?.y).toBe(0);
  measured.feet!.supports[0]!.frames = [0, 0];
  refuses(plant, /LEGS_MAP:.*support.*frame 1/);
});

test('cycle expansion handles a single-frame cycle, empty clip and invalid period', () => {
  expect(bindFrames({ cycle: 1, at: [[0, 0]] }, 4)).toEqual([[0, 3]]);
  expect(bindFrames({ cycle: 1, at: [[0, 0]] }, 0)).toEqual([]);
  refuses(() => bindFrames({ cycle: 0, at: [[0, 0]] }, 1), /SET_BIND_FRAMES:.*cycle/);
});
