import { type Plate } from '@rig-c/core/plate';

export type Pt = [number, number];
export type RGB = [number, number, number];

/** The two readers. */
export const PELVIS_MODES = ['silhouette', 'waistband', 'below-cover'] as const;
export type PelvisMode = (typeof PELVIS_MODES)[number];
export const PELVIS_KEYS_SPEC = 'rig-pose-pelvis-keys/1';

/** A pixel is the figure's when a channel differs from the background colour's by more than this (0–255). */
export const FIGURE_DIFF = 64;
/** A pixel carries the garment's colour when no channel differs from it by more than this. */
export const GARMENT_DIFF = 40;
/** A garment's colour holds on a patch when at least this share of its pixels carry it (within `GARMENT_DIFF`). */
export const HOLD = 0.75;
/** A garment that does not hold pixel by pixel is read through the mean of the square window this many px either side of a pixel (5×5: a 4×4 ordered dither's period and a pixel more). */
export const DITHER_RADIUS = 2;
/** The silhouette reader scores lines within this many degrees of level. */
export const MAX_TILT = 40;
/** A line is read when it covers at least this share of the hip span's columns. */
export const MIN_COVER = 0.6;
/** ... and its pixels lie within this many px (root mean square) of the fitted line. */
export const MAX_RMS = 2.5;
/** A forearm is masked within this share of the hip span of its segment (at least 3 px), a hand within 1.5 times it of the wrist. */
export const ARM_RADIUS = 0.15;
/** Hips closer than this in the picture, px, have no span to read across (a figure seen side-on). */
export const MIN_SPAN = 6;
/** The band's top is taken above the scan's tops only when their climbs to it differ by more than this many rows (rig-c/pose#318): each end of a clean edge's climb is found to a row. */
export const CLIMB_SPREAD = 2;
/** The band's top is climbed against at most this many garment colours (rig-c/pose#318): a paletted garment's own, or a painted one's fullest cells. */
export const MAX_CLOTH = 16;
/** rig-c/pose#342: the below-cover cues read the same line when their tilts lie within this many degrees (max − min). */
export const CUE_SPREAD = 8;
/** ... a leg's colour is sampled this far along its thigh, hip → knee. */
export const LEG_AT = 0.7;
/** ... the hem and a thigh root are where the garment stops for this many px (rows, or along the thigh) in a row. */
export const LEAVE = 3;

/**
 * One frame's reading: the tilt (Spine degrees, r_hip → l_hip), or why it was declined. A waistband
 * read through the window mean says so (`mean`), and one whose colour was found below the hips says
 * how far (`below`, px); one whose band top lay above the colour's edge in some columns says how many (`raised`, #318).
 */
export type Reading = { tilt: number; cover: number; rms: number; mean?: true; below?: number; raised?: number; cues?: CueTilts } | { kind: string; why: string };

/**
 * rig-c/pose#342: the below-cover cues of one frame, Spine degrees r_hip → l_hip; null where the cue was not read. `band` is
 * "covered" when something other than the ground lies over the band's top. `hips` is the keypoints' line: reported, not fitted.
 */
export interface CueTilts {
  hem: number | null;
  roots: number | null;
  band: number | 'covered' | null;
  hips: number;
}

/** rig-c/pose#342: a below-cover reading's figures and points (the picture's), and why each cue not read was not. */
export interface CueDetail {
  tilts: CueTilts;
  why: { hem?: string; roots?: string; band?: string };
  garment: RGB;
  legs: { r: RGB | null; l: RGB | null };
  hem: { pts: Pt[]; fit: { m: number; q: number; rms: number } | null };
  roots: { r: Pt | null; l: Pt | null; paths: Array<[Pt, Pt]> };
  band: { m: number; q: number } | null;
}

/** The frame as RGB over white, its background colour, and which pixels are masked (forearms, hands). */
export interface Frame {
  w: number;
  h: number;
  rgb: (x: number, y: number) => RGB;
  bg: RGB;
  masked: (x: number, y: number) => boolean;
}

export const diff = (a: RGB, b: RGB) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Distance from p to the segment a → b. */
function toSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const u = len2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + u * dx), p[1] - (a[1] + u * dy));
}

export function frameOf(plate: Plate, arms: Array<[Pt, Pt]>, radius: number): Frame {
  const { width: w, height: h, data } = plate;
  const rgb = (x: number, y: number): RGB => {
    const i = (y * w + x) * 4;
    const a = data[i + 3]! / 255;
    return [data[i]! * a + 255 * (1 - a), data[i + 1]! * a + 255 * (1 - a), data[i + 2]! * a + 255 * (1 - a)];
  };
  // The background: the median of the border pixels, channel by channel.
  const border: RGB[] = [];
  for (let x = 0; x < w; x++) border.push(rgb(x, 0), rgb(x, h - 1));
  for (let y = 1; y < h - 1; y++) border.push(rgb(0, y), rgb(w - 1, y));
  const bg: RGB = [0, 1, 2].map((c) => median(border.map((p) => p[c]!))) as RGB;
  const masked = (x: number, y: number) => arms.some(([e, wr]) => toSegment([x, y], e, wr) <= radius || Math.hypot(x - wr[0], y - wr[1]) <= 1.5 * radius);
  return { w, h, rgb, bg, masked };
}

/** Least squares y = m·x + q, one pass rejecting points beyond 3 MADs (at least 0.5 px), refitted. */
export function fitLine(pts: Pt[]): { m: number; q: number; rms: number; kept: Pt[] } | null {
  const fit = (ps: Pt[]) => {
    const n = ps.length;
    const sx = ps.reduce((s, p) => s + p[0], 0) / n;
    const sy = ps.reduce((s, p) => s + p[1], 0) / n;
    let sxx = 0;
    let sxy = 0;
    for (const p of ps) {
      sxx += (p[0] - sx) ** 2;
      sxy += (p[0] - sx) * (p[1] - sy);
    }
    if (sxx < 1e-9) return null;
    const m = sxy / sxx;
    return { m, q: sy - m * sx };
  };
  if (pts.length < 3) return null;
  const f0 = fit(pts);
  if (f0 === null) return null;
  const res = pts.map((p) => p[1] - (f0.m * p[0] + f0.q));
  const mad = Math.max(0.5, median(res.map((r) => Math.abs(r - median(res)))));
  const kept = pts.filter((_, i) => Math.abs(res[i]! - median(res)) <= 3 * mad);
  const f1 = kept.length >= 3 ? fit(kept) : null;
  if (f1 === null) return null;
  const rms = Math.sqrt(kept.reduce((s, p) => s + (p[1] - (f1.m * p[0] + f1.q)) ** 2, 0) / kept.length);
  return { ...f1, rms, kept };
}
