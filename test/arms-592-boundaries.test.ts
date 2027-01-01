import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readMap, resolveMap, type RigSlots } from '../src/map.ts';
import type { Body18 } from '../src/joints.ts';
import type { Joint } from '../src/pose.ts';
import { HEAD_ANCHOR_FRAME, HELD_MISS, retarget } from '../src/retarget.ts';
import { restOf } from '../src/rigc.ts';

const right = { name: 'right', bones: ['constructor', '__proto__'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'], bend: 'free' };
const left = { name: 'left', bones: ['upper_l', 'fore_l'], joints: ['l_shoulder', 'l_elbow', 'l_wrist'], bend: 'free' };
const key = {
  r_shoulder: [-5, -6], r_elbow: [-8, -10], r_wrist: [-1, -13],
  l_shoulder: [5, -6], l_elbow: [8, -10], l_wrist: [1, -13],
  r_hip: [-2, 0], l_hip: [2, 0], r_knee: [-2, 4], l_knee: [2, 4],
  r_eye: [-2, -12], l_eye: [2, -12],
} satisfies Partial<Record<Body18, [number, number]>>;
const drawn = { constructor: 126, ['__proto__']: 23, upper_l: 54, fore_l: 157 };
const slots: RigSlots = new Map([['__proto__', { bone: '__proto__', setup: 'base', attachments: new Set(['base', 'gesture']) }]]);

function scene(
  mode: 'symmetric' | 'support' | 'anchor' | 'hip',
  { fore = 5, upper = 5, through = false, wristX, drawing = drawn, raisedByHead = false, wristTurn }: {
    fore?: number; upper?: number; through?: boolean; wristX?: number; drawing?: Record<string, number>; raisedByHead?: boolean; wristTurn?: [number, number];
  } = {},
) {
  const hip = mode === 'hip';
  const chain = { ...right, ...(through ? { aim: ['x', '__proto__>__proto__:tip'] } : {}) };
  const map = readMap(JSON.stringify({
    spec: 'rig-pose-map/1',
    chains: [
      chain,
      ...(hip ? [
        { name: 'hip-r', bones: ['hip_r'], joints: ['r_hip', 'r_knee'], bend: 'free' },
        { name: 'hip-l', bones: ['hip_l'], joints: ['l_hip', 'l_knee'], bend: 'free' },
      ] : [
        left,
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'], bend: 'free' },
      ]),
    ],
    alternates: [{
      name: 'constructor', slots: { ['__proto__']: 'gesture' }, chains: hip ? ['right'] : ['right', 'left'],
      bind: [[0, 1]],
      pose: hip ? { ...key, r_wrist: [-1, 0] } : key,
      ...(hip ? {
        place: 'by-hip',
        ...(wristTurn === undefined ? {} : { drawn: { ['__proto__']: 30 }, turn: { ['__proto__']: wristTurn } }),
      } : {
        drawn: drawing, ...(mode === 'symmetric' ? { symmetric: true }
          : mode === 'support' ? { support: 'right' } : { anchor: 'right' }),
      }),
    }],
  }), 'map');
  const rest = restOf({
    spec: 'rigc-compiled/1', skin: 'all', referenceScale: 1,
    bones: [
      { name: 'root' }, { name: 'hip_r', parent: 'root', x: -2 }, { name: 'hip_l', parent: 'root', x: 2 },
      { name: 'constructor', parent: 'root', x: -5, y: 6, length: 5 },
      { name: '__proto__', parent: 'constructor', x: upper, length: fore },
      { name: 'upper_l', parent: 'root', x: 5, y: 6, length: 5 },
      { name: 'fore_l', parent: 'upper_l', x: 5, length: 5 },
      { name: 'head', parent: 'root', y: 12 },
      { name: 'eye_r', parent: 'head', x: -2 }, { name: 'eye_l', parent: 'head', x: 2 },
    ],
    slots: [], skins: [], constraints: [], animations: [], spine: { sha256: '0'.repeat(64) }, pages: null, stated: null,
  });
  resolveMap(map, rest, 'map', slots);
  const point = (at: [number, number]): Joint => ({ state: 'observed', at, score: 1 });
  const track = [0, 1].map((i): Partial<Record<Body18, Joint>> => {
    const points: Partial<Record<Body18, [number, number]>> = { ...key };
    if (hip) points.r_wrist = [i === 0 ? -1 : (wristX ?? -1), 0];
    if (i === 1) delete points.l_wrist;
    return Object.fromEntries(Object.entries(points).map(([j, at]) => [j, point(at)]));
  });
  return retarget(rest, map, track, [0, 1 / 24], {
    minScore: 0.3, bends: 'refuse', bendTolerance: 0, flip: 'off', short: 'off',
    switchTolerance: 25, switchMin: 0, switchAt: 'first', raisedByHead,
  }, slots);
}

// Both frames of each control at f328061 have the same world angles. Compare
// these unrounded solves numerically and keep the animation and reports byte-exact.
const targetAngles = {
  symmetric: [126.13048464753145, 30.8, 53.8695153532871, 149.2, 0],
  support: [126, 23, 53.13010235415595, 156.80140948635176, 0],
  anchor: [126, 23, 53.13010235415595, 156.80140948635176, 0],
  hip: [-100.16370952688415, -12.456153580234677, -90, -90],
};

test('finite controls keep target angles, prototype-named bones, held points and output bytes', () => {
  expect(HEAD_ANCHOR_FRAME).toBe('head-local');
  expect(HELD_MISS).toBe(0.01);
  const outputs = (['symmetric', 'support', 'anchor', 'hip'] as const).map((mode) => {
    const result = scene(mode);
    expect(result.shown.get('__proto__')).toEqual(['gesture', 'gesture']);
    const bones = mode === 'hip' ? [...right.bones, 'hip_r', 'hip_l'] : [...right.bones, ...left.bones, 'head'];
    expect([...result.targets.keys()]).toEqual(bones);
    for (const [i, bone] of bones.entries()) {
      const angles = result.targets.get(bone)!;
      expect(angles).toHaveLength(2);
      for (const angle of angles) expect(angle).toBeCloseTo(targetAngles[mode][i]!, 9);
    }
    if (mode === 'hip') expect(result.byHip[0]?.reference).toEqual([[-0.25, 0], [-0.25, 0]]);
    else {
      expect(result.holds.some((hold) => hold.point === 'l_wrist')).toBe(true);
      expect(Object.keys(result.switches[0]!.artTurn)).toContain('__proto__');
    }
    return [result.animation, result.switches, result.artRange, result.raised, result.byHip];
  });
  const sha = createHash('sha256').update(JSON.stringify(outputs)).digest('hex');
  expect(sha).toBe('dbe1a9b4a2c2ccfbfa1b83500ee89cccc12c99ac7b83ad56cc10686e453fc151');
});

test('symmetric setup names a collapsed link', () => {
  expect(() => { scene('symmetric', { fore: 0 }); }).toThrow(/MAP_ALT_SYMMETRIC:.*constructor.*right.*__proto__.*0/);
});

test('symmetric setup names an unsupported through-point wrist aim', () => {
  expect(() => scene('symmetric', { through: true })).toThrow(/MAP_ALT_SYMMETRIC:.*constructor.*right.*__proto__>__proto__:tip/);
});

test('symmetric solve refuses overflow from finite drawn angles', () => {
  expect(() => { scene('symmetric', { drawing: { ...drawn, constructor: Number.MAX_VALUE, upper_l: Number.MAX_VALUE } }); })
    .toThrow(/MAP_ALT_SYMMETRIC:.*constructor.*frame 0.*finite/);
});

test('wrist placement scales large finite lengths without overflowing two-bone solve', () => {
  const scaled = scene('hip', { upper: 1e154, fore: 1e154, wristX: 1e154 });
  expect(scaled.targets.get('constructor')?.every(Number.isFinite)).toBe(true);
  expect(scaled.targets.get('__proto__')?.every(Number.isFinite)).toBe(true);
});

test('placed forearm turn demand must stay finite at report precision', () => {
  const control = scene('hip', { wristTurn: [0, 0] });
  expect(control.artRange.some((row) => row.bone === '__proto__' && row.maxOverflow > 0)).toBe(true);
  expect(() => { scene('hip', { wristTurn: [-1e308, -1e308] }); })
    .toThrow(/MAP_ALT_TURN:.*constructor.*right.*__proto__.*frame 0.*finite/);
});

test('head placement and active support keep their finite controls', () => {
  const anchored = scene('anchor', { raisedByHead: true });
  expect(anchored.raised.map((row) => row.chain)).toEqual(['right', 'left']);
  expect(anchored.raised[0]!.reference).toEqual([[-0.25, 0.25], [-0.25, 0.25]]);
  expect(anchored.raised[0]!.saturated).toEqual([]);
  const support = scene('support', { drawing: { ...drawn, upper_l: 75 } });
  expect(support.targets.get('constructor')?.[0]).toBeCloseTo(126, 12);
  expect(support.targets.get('upper_l')?.[0]).toBeLessThan(75);
});

test.each([false, true])('head-local anchor keeps finite angles at 1e154 with raised-by-head=%s', (raisedByHead) => {
  const scaled = scene('anchor', { upper: 1e154, fore: 1e154, raisedByHead });
  expect(scaled.targets.get('constructor')?.every(Number.isFinite)).toBe(true);
  expect(scaled.targets.get('__proto__')?.every(Number.isFinite)).toBe(true);
});

test('literal mutation targets occur once in their original source files', () => {
  const anchors = {
    'retarget-gestures.ts': [
      "export const HEAD_ANCHOR_FRAME: 'head-local' | 'world-fixed' | 'off' = 'head-local';",
      'const nodY = headNodReading.clampedY[i] ?? 0;',
      'if (c.bones.length < 2 || c.joints.length < 3) return null;',
      'const solveSupportChainFrame = (set: (typeof map.alternates)[number], c: Chain, i: number): void => {',
      'if (set.chains.length !== 2) return null;',
      'if (Math.abs(wrap(drawnR0 + drawnL0 - 180)) > 1 && (hc0[0] - erDrawnX > lR1 || elDrawnX - hc0[0] > lL1)) {',
      'const eyr = SR0[1] + lR0 * Math.sin((ar + dR0) / DEG);\n        const eyl = SL0[1] + lL0 * Math.sin((al + dL0) / DEG);',
      'const carry = 0.35 * chestTurn;',
    ],
    'retarget-placement.ts': [
      'const up = isChainHeadPlaced(set, c, drawn);',
      'const target: Pt = [h.centre[0] + ref[0] * rigEye, h.centre[1] + ref[1] * rigEye];',
      '          t0[i] = a0;\n          t1[i] = a1;\n',
    ],
  };
  for (const [file, entries] of Object.entries(anchors)) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    for (const entry of entries) expect(source.split(entry)).toHaveLength(2);
  }
});
