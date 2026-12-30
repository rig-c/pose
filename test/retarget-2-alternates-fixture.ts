import {
  readFileSync,
  poseRawAnimation,
  type Pt,
  type RigOpts,
  baseMap,
  type Motion,
  BASE,
  dir,
  add,
  loadBuild,
  motionOf,
} from './retarget-fixture.ts';

/** The right arm away from its key skeleton except on frames `on`, where it is exactly it. */
export const KEY_RU = 150;
export const KEY_RF = 170;
/**
 * Since #67 the trunk stands still here (the hip in place, the chest upright): with BASE's travel the
 * shoulder moves up to 9 px a frame, and on the first frame of a held pose the per-coordinate 5-frame
 * median mixes two frames' coordinates far enough (> 0.2 trunk) for clean to take it as a spike.
 */
export const armed = (on: (i: number) => boolean): Motion => ({ ...BASE, trunk: () => 90, hip: () => [0, 0], ru: (i) => (on(i) ? KEY_RU : 30), rf: (i) => (on(i) ? KEY_RF : 50) });
/** A key skeleton of the right arm at another scale and place than the pose's. */
export const keySkeleton = (ru = KEY_RU, rf = KEY_RF): Record<string, Pt> => {
  const sh: Pt = [1000, 1000];
  const el = add(sh, dir(ru, 300));
  return { r_shoulder: sh, r_elbow: el, r_wrist: add(el, dir(rf, 250)) };
};
/** The rig's alternates: the upper arm drawn raised and drawn out, and a shoulder cap only the raised set shows (an extra slot, empty at setup). */
export const ALT_RIG: RigOpts = {
  extra: {
    sleeve_r0: { seg_up: { image: 'seg.png', x: 30, y: 0, rotation: -90 }, seg_out: { image: 'seg.png', x: 30, y: 0, rotation: 0 } },
    cap_r: { cap_up: { image: 'seg.png', x: 0, y: 0, rotation: 0 } },
  },
  extraSlots: [{ name: 'cap_r', bone: 'sleeve_r0', attachment: null }],
};
export const up = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'up', slots: { sleeve_r0: 'seg_up', cap_r: 'cap_up' }, hides: ['sleeve_r1'], chains: ['arm_r'], pose: keySkeleton(), ...o });
export const out = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'out', slots: { sleeve_r0: 'seg_out' }, chains: ['arm_r'], pose: keySkeleton(60, 80), ...o });
export const altMap = (...sets: Array<Record<string, unknown>>): Record<string, unknown> => ({ ...baseMap(), alternates: sets });
export type SlotTrackOut = { slot: string; property: string; keys: Array<{ t: number; v: string | null }> };
export const slotTracks = (path: string): SlotTrackOut[] => (motionOf(path).animations.dance!.tracks as unknown as SlotTrackOut[]).filter((t) => 'slot' in t);
/** What rig-c's own poser shows in a slot on every frame of the gated build. */
export const shows = (build: string, slot: string, n = BASE.n, dt = BASE.dt): Array<string | null> =>
  poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: n - 1 }, () => dt)).map((p) => p.slots.find((row) => row[0] === slot)![1]);
export const each = <T>(f: (i: number) => T, n = BASE.n): T[] => Array.from({ length: n }, (_, i) => f(i));
export interface ReportOut {
  options: Record<string, unknown>;
  switches: Array<Record<string, unknown>>;
  uncovered: Array<{ slot: string; attachment: string; chains: string[]; times: number[] }> | null;
  turns: Array<Record<string, unknown>>;
  range: Array<Record<string, unknown>>;
  artRange: Array<Record<string, unknown>>;
  endOn: unknown[];
}
export const reportOf = (path: string): ReportOut => JSON.parse(readFileSync(path, 'utf8')) as ReportOut;
