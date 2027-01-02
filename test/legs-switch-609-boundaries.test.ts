import { describe, expect, test } from 'bun:test';
import {
  closeHeights, closeLoop, figureScaleOf, plantHip, poseNoScale, speedSignalOf, stanceOf,
  stanceRangeOf, supportsOf, type Feet, type StancePosed,
} from '../src/legs.ts';
import { projectFigureScale } from '../src/legs-figure-scale.ts';
import { artShows, clampArt, selectSwitches, type SwitchOptions } from '../src/switch.ts';
import { switchReadings, switchSpan } from '../src/switch-readings.ts';
import type { AlternateSet, JointMap, RigSlots } from '../src/map.ts';

type Pt = [number, number];
const seconds = ([a, b]: [number, number]) => (b - a + 1) / 24;
const same = (r: Pt[]) => ({ r, l: r });
const posed = (root: number, ankle: number): StancePosed => ({
  root: { r: [0, root], l: [1, root] },
  ankle: { r: [0, 0], l: [1, ankle] },
});

function oneSupport(): Feet {
  return { legLength: { r: 10, l: 10 }, support: ['r', 'r'], supports: [{ side: 'r', frames: [0, 1] }], jumps: [], steps: [], changes: [] };
}

function inheritedFrame<T>(samples: T[], frame: number): T[] {
  const value = samples[frame]!;
  delete samples[frame];
  Object.setPrototypeOf(samples, Object.create(Array.prototype, { [frame]: { value } }));
  return samples;
}

describe('#609 legs boundary guards', () => {
  test('supportsOf preserves finite ground median across opposite extreme ankle y values', () => {
    const ankles: Record<'r' | 'l', Pt[]> = { r: [[0, 0], [0, -1e308], [0, 0]], l: [[0, 0], [0, 1e308], [0, 0]] };
    const hips: Record<'r' | 'l', Pt[]> = { r: [[1, 0], [1, -1e308], [1, 0]], l: [[1, 0], [1, 1e308], [1, 0]] };
    expect(supportsOf(ankles, hips, [0, 1, 2], seconds).signal?.ground).toEqual({ r: 0, l: 0 });
  });

  test('speedSignalOf validates direct caller inputs', () => {
    const ankles = same([[0, 10], [0, 10]]);
    expect(speedSignalOf(ankles, { legLength: { r: 10, l: 10 }, jumps: [] }).read).toBe(2);
    expect(() => speedSignalOf(ankles, { legLength: { r: 0, l: 10 }, jumps: [] })).toThrow(/LEGS_MAP: .*leg length/);
    expect(() => speedSignalOf(ankles, { legLength: { r: NaN, l: 10 }, jumps: [] })).toThrow(/LEGS_MAP: .*leg length/);
    expect(() => speedSignalOf(ankles, { legLength: { r: 1e308, l: 1e308 }, jumps: [] })).toThrow(/LEGS_MAP: .*mean leg length/);
    expect(() => speedSignalOf(ankles, { legLength: { r: 10, l: 10 }, jumps: [[0, 5]] })).toThrow(/LEGS_MAP: jump span/);
  });

  test('stanceOf refuses non-finite and negative tolerance', () => {
    const feet = oneSupport();
    const ankles = same([[0, 10], [0, 10]]);
    expect(stanceOf(feet, ankles, 0.07, () => posed(10, 0), seconds).tolerance).toBe(0.07);
    for (const tol of [NaN, Infinity, -Infinity, -0.01]) {
      expect(() => stanceOf(feet, ankles, tol, () => posed(10, 0), seconds)).toThrow(/LEGS_STRETCH: stance tolerance/);
    }
  });

  test('figureScaleOf and projectFigureScale refuse invalid maxStep', () => {
    expect(figureScaleOf([2, 2], 0.01)).toEqual([1, 1]);
    for (const step of [NaN, Infinity, -0.01, -1]) {
      expect(() => figureScaleOf([2, 2], step)).toThrow(/LEGS_MAP: figure scale maxStep/);
      expect(() => projectFigureScale([2, 2], step)).toThrow(/LEGS_MAP: figure scale maxStep/);
    }
  });

  test('stanceRangeOf refuses short, sparse, or non-positive external figureScale', () => {
    const n = 26;
    const ankles = same(Array.from({ length: n }, () => [0, 10] as Pt));
    const hips = same(Array.from({ length: n }, () => [0, 0] as Pt));
    expect(stanceRangeOf(ankles, hips, false, Array.from({ length: n }, () => 1)).r.length).toBe(n);
    expect(() => stanceRangeOf(ankles, hips, false, [1])).toThrow(/LEGS_MAP: figure scale has 1 frames/);
    expect(() => stanceRangeOf(ankles, hips, false, inheritedFrame(Array.from({ length: n }, () => 1), 3))).toThrow(/LEGS_MAP: figure scale on frame 3/);
    expect(() => stanceRangeOf(ankles, hips, false, Array.from({ length: n }, (_, i) => (i === 2 ? -1 : 1)))).toThrow(/LEGS_MAP: figure scale on frame 2/);
  });

  test('plantHip refuses non-finite explicit floor and invalid support bounds', () => {
    const feet = oneSupport();
    expect(() => plantHip(feet, () => [0, 0], () => [0, 0], [0, 0], NaN)).toThrow(/LEGS_MAP: floor NaN/);
    expect(() => plantHip({ ...feet, supports: [{ side: 'r', frames: [0, 5] }] }, () => [0, 0], () => [0, 0], [0, 0])).toThrow(/LEGS_MAP: support span/);
  });

  test('closeLoop refuses inherited holes and non-finite coordinates', () => {
    expect(() => closeLoop(inheritedFrame<Pt>([[0, 0], [1, 0]], 1))).toThrow(/LEGS_MAP: invalid hip/);
    expect(() => closeLoop([[0, 0], [1, Infinity]])).toThrow(/LEGS_MAP: invalid hip/);
  });

  test('closeHeights refuses mismatched lengths and non-increasing starts', () => {
    const supports: Feet['supports'] = [
      { side: 'r', frames: [1, 2] },
      { side: 'r', frames: [1, 2] },
    ];
    expect(() => closeHeights([0], supports)).toThrow(/counts must match/);
    expect(() => closeHeights([0, 1], supports)).toThrow(/strictly increasing starts/);
    expect(() => closeHeights([1e308, -1e308], [{ side: 'r', frames: [1, 1] }, { side: 'r', frames: [2, 2] }])).toThrow(/finite slope/);
  });

  test('poseNoScale refuses degenerate rest matrices directly', () => {
    expect(() => poseNoScale([1, 0, 0, 1], [0, 0, 0, 0], [1, 0, 0, 1], 'noScale', 0, 1)).toThrow(/invertible parent rest matrix/);
    expect(() => poseNoScale([1, 0, 0, 1], [1, 0, 0, 1], [0, 0, 0, 0], 'noScale', 0, 1)).toThrow(/non-zero finite rest x axis/);
  });
});

describe('#609 switch boundary guards', () => {
  const baseMap = (alt: AlternateSet): JointMap => ({
    translate: null,
    chains: [{ name: 'arm_r', bones: ['arm_r0'], joints: ['r_shoulder', 'r_elbow'], aim: ['x'], bend: 'free', reach: false, range: {} }],
    alternates: [alt],
  });
  const baseAlt = (overrides: Partial<AlternateSet> = {}): AlternateSet => ({
    name: 'A',
    chains: ['arm_r'],
    slots: { arm_r: 'arm_r_alt' },
    hides: [],
    offsets: {},
    pose: { r_shoulder: [0, 0], r_elbow: [10, 0] },
    drawn: { arm_r0: 0 },
    turn: { arm_r0: [-10, 10] },
    place: null,
    frames: null,
    ...overrides,
  });

  test('artShows refuses invalid tolerance, overflowed diffs, and sparse short fractions', () => {
    const alt = baseAlt();
    const targets = new Map<string, number[]>([['arm_r0', [0]]]);
    expect(artShows(alt, targets, 0, 5)).toBe(true);
    expect(artShows(alt, targets, 0, Infinity)).toBe(false);
    expect(artShows(alt, targets, 0, -1)).toBe(false);
    expect(artShows(baseAlt({ drawn: { arm_r0: -1e308 } }), new Map([['arm_r0', [1e308]]]), 0, 10)).toBe(false);
    const shortSparse = inheritedFrame([0.1], 0);
    expect(artShows(alt, new Map([['arm_r0', [90]]]), 0, 5, { cutoff: 0.6, fractions: new Map([['arm_r0', shortSparse]]) })).toBe(false);
    expect(artShows(alt, new Map([['arm_r0', [90]]]), 0, 5, { cutoff: NaN, fractions: new Map([['arm_r0', [0.1]]]) })).toBe(false);
  });

  test('switchReadings refuses empty chains and non-finite drawn angles; switchSpan refuses empty spans', () => {
    const targets = new Map<string, number[]>([['arm_r0', [0, 0]]]);
    expect(() => switchReadings(baseMap(baseAlt({ chains: [] })), targets, [0, 1], 1)).toThrow(/MAP_ALT_POSE: set "A" declares no chains/);
    expect(() => switchReadings(baseMap(baseAlt({ drawn: { arm_r0: NaN } })), targets, [0, 1], 1)).toThrow(/MAP_ALT_TURN: set "A" bone "arm_r0"/);
    expect(() => switchSpan(baseAlt(), { frame: [1, 2], frames: 1, seconds: 1, window: [1, 2], speed: { old: 0, new: 0 } }, { frame: [0, 1], frames: 1, seconds: 1, window: [0, 1], speed: { old: 0, new: 0 } }, [0, 1], 2, [null, null], [0, 0])).toThrow(/SWITCH_REPORT: set "A" has empty switch span/);
  });

  test('clampArt refuses unknown alternate sets and out-of-range spans', () => {
    const map = baseMap(baseAlt());
    const targets = new Map<string, number[]>([['arm_r0', [0, 0]]]);
    const sw = {
      set: 'MISSING', chains: ['arm_r'], slots: {}, hides: [], offsets: {},
      from: 0, to: 1, frames: [0, 1] as [number, number],
      distance: { max: 0, median: 0 }, artTurn: {}, moved: { on: null, off: null },
    };
    expect(() => clampArt([sw], map, targets)).toThrow(/unknown alternate set "MISSING"/);
    expect(() => clampArt([{ ...sw, set: 'A', frames: [1, 0] }], map, targets)).toThrow(/clamp span \[1, 0\]/);
  });

  test('selectSwitches still handles valid one-set switch cleanly', () => {
    const map = baseMap(baseAlt());
    const slots: RigSlots = new Map([['arm_r', { bone: 'arm_r0', setup: 'arm_r', attachments: new Set(['arm_r', 'arm_r_alt']) }]]);
    const opts: SwitchOptions = { switchTolerance: 15, switchMin: 0.05, switchAt: 'first' };
    const sw = selectSwitches(map, new Map([['arm_r0', [0, 0, 0, 0]]]), [0, 0.1, 0.2, 0.3], 0.4, slots, opts);
    expect(sw.switches).toHaveLength(1);
    expect(sw.switches[0]!.frames).toEqual([0, 3]);
  });
});
