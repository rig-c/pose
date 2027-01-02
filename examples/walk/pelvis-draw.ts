import { Plate, type RGBA } from '@rig-c/core/plate';
import { addAll, CANVAS, dir, RAD, type Pt } from './geometry.ts';
import type { WalkFrame } from './make-walk.ts';

export const VARIANTS = ['drawn', 'covered', 'masked', 'dithered', 'dithered-edge', 'dithered-fold', 'dithered-strip', 'sweater', 'sweater-thigh'] as const;
export type Variant = (typeof VARIANTS)[number];

/** The drawn pelvis tilt, degrees (Spine sense), at the phase φ. */
export const pelvisTilt = (phi: number): number => -15 * Math.sin(phi);
/** The covered variant's waistband tilt, degrees (Spine sense), at the phase φ. */
export const bandTilt = (phi: number): number => 12 * Math.cos(phi);
/** `dithered-fold`'s fold edge is turned this many degrees from the band's top (Spine sense: counter-clockwise). */
export const FOLD_TURN = 15;
/** The frames of `dithered-fold` that carry the fold: every fourth, from frame 2. */
export const hasFold = (phi: number): boolean => Math.round((phi / (2 * Math.PI)) * 24) % 4 === 2;
/** The waistband's height above the hip line, px. */
export const BAND_TOP = 24;
/** `sweater-thigh`: the raised left knee, px from the left hip (toward the figure's centre, down): a thigh foreshortened toward the camera. */
export const RAISED_KNEE: Pt = [-18, 34];
/** The frames of `sweater-thigh` that carry the raised thigh in front: every sixth, from frame 3. */
export const hasThigh = (phi: number): boolean => Math.round((phi / (2 * Math.PI)) * 24) % 6 === 3;
/** The web palette's step: 216 colours, six levels per channel (0, 51, …, 255). */
export const PALETTE_STEP = 51;

const INK: RGBA = [20, 20, 20, 255];
const PAPER: RGBA = [255, 255, 255, 255];
const CLOTH: RGBA = [70, 110, 190, 255];
/** The fold's darker cloth: more than the reader's garment tolerance (40) from `CLOTH` in every channel. */
const FOLD: RGBA = [20, 50, 120, 255];
/** Where on the band's top the fold's edge leaves it: this many px along the band from mid_hip, toward the left hip. */
const FOLD_AT = 20;
/** `dithered-strip`'s second line lies this many px below the band's top edge. */
const STRIP_GAP = 7;
/** `sweater`: the shorts' hem below the hip line, px (along the pelvis), and the sweater's level hem above mid_hip, px. */
const SHORTS_HEM = 14;
const SWEATER_HEM = 6;
/** `sweater`'s knit: more than the reader's garment tolerance (40) from `CLOTH`, and from the paper. */
const KNIT: RGBA = [200, 170, 110, 255];
/** `sweater`'s legs: skin, filled `LEG_HALF` px either side of each segment's line. */
const SKIN: RGBA = [240, 200, 170, 255];
const LEG_HALF = 6;
/** ... drawn from this far above the hip along the thigh, so its top end is under the sweater. */
const THIGH_UNDER = 20;
/** The 4×4 ordered-dither (Bayer) thresholds, 0–15. */
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** A filled polygon: each pixel whose centre is inside (even–odd). */
function fill(plate: Plate, pts: Pt[], colour: RGBA): void {
  const ys = pts.map((p) => p[1]);
  for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
    const xs: number[] = [];
    pts.forEach((a, k) => {
      const b = pts[(k + 1) % pts.length]!;
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    });
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.ceil(xs[k]!); x <= Math.floor(xs[k + 1]!); x++) plate.set(x, y, colour);
  }
}

function polyline(plate: Plate, pts: Pt[], closed = false): void {
  for (let k = 0; k + 1 < pts.length + (closed ? 1 : 0); k++) {
    const a = pts[k]!;
    const b = pts[(k + 1) % pts.length]!;
    plate.line(a[0], a[1], b[0], b[1], 1, INK);
  }
}

/** The plate reduced in place to the 216-colour palette by the 4×4 ordered dither, channel by channel (alpha untouched). */
export function dither216(plate: Plate): Plate {
  const { width: w, height: h, data } = plate;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = (BAYER[y & 3]![x & 3]! + 0.5) / 16;
      for (let c = 0; c < 3; c++) {
        const i = (y * w + x) * 4 + c;
        const v = data[i]! / PALETTE_STEP;
        const q = Math.floor(v);
        data[i] = Math.min(255, PALETTE_STEP * (q + (v - q > t ? 1 : 0)));
      }
    }
  }
  return plate;
}

/** One frame of a variant, as a plate. */
export function drawFrame(f: WalkFrame, variant: Variant): Plate {
  if (variant === 'dithered' || variant === 'dithered-edge') return dither216(drawFrame(f, 'covered'));
  if (variant === 'dithered-strip') return dither216(drawStrip(f));
  if (variant === 'dithered-fold') return dither216(hasFold(f.phi) ? drawFold(f) : drawFrame(f, 'covered'));
  if (variant === 'sweater') return dither216(drawSweater(f));
  if (variant === 'sweater-thigh') return dither216(drawSweater(f, hasThigh(f.phi)));
  const plate = new Plate(CANVAS.width, CANVAS.height);
  plate.rect(0, 0, CANVAS.width, CANVAS.height, PAPER);
  const j = f.joints;
  const { midHip, rHip, lHip, tilt } = f.drawn;
  /** A point of the pelvis's own frame: u along the pelvis line (toward the left hip), v up from it. */
  const at = (u: number, v: number, deg = tilt): Pt => addAll(midHip, dir(deg, u), dir(deg + 90, v));
  plate.ring(j.nose![0], j.nose![1] - 4, 16, 1, INK);
  polyline(plate, [j.neck!, at(0, 10)]);
  polyline(plate, [rHip, j.r_knee!, j.r_ankle!]);
  polyline(plate, [lHip, j.l_knee!, j.l_ankle!]);
  polyline(plate, [at(-20, 10), at(20, 10), at(24, -8), at(-24, -8)], true);
  if (variant === 'covered') {
    const b = bandTilt(f.phi);
    const band: Pt[] = [at(-30, BAND_TOP, b), at(30, BAND_TOP, b), [midHip[0] + 34, midHip[1] + 28], [midHip[0] - 34, midHip[1] + 28]];
    fill(plate, band, CLOTH);
    polyline(plate, band, true);
  }
  polyline(plate, [j.r_shoulder!, j.l_shoulder!]);
  polyline(plate, [j.r_shoulder!, j.r_elbow!, j.r_wrist!]);
  polyline(plate, [j.l_shoulder!, j.l_elbow!, j.l_wrist!]);
  if (variant === 'masked') plate.rect(Math.round(midHip[0] - 40), Math.round(midHip[1] - 22), 80, 44, PAPER);
  return plate;
}

function drawFold(f: WalkFrame): Plate {
  const plate = drawFrame(f, 'covered');
  const { midHip } = f.drawn;
  const b = bandTilt(f.phi);
  const p = addAll(midHip, dir(b, FOLD_AT), dir(b + 90, BAND_TOP));
  const a = (b + FOLD_TURN) * RAD;
  const below = (x: number, y: number) => y > p[1] - (x - p[0]) * Math.tan(a);
  for (let y = Math.round(midHip[1] - 60); y <= Math.round(midHip[1] + 40); y++) {
    for (let x = Math.round(midHip[0] - 50); x <= Math.round(midHip[0] + 50); x++) {
      const [r, g, bl] = plate.get(x, y);
      if (r === CLOTH[0] && g === CLOTH[1] && bl === CLOTH[2] && below(x, y)) plate.set(x, y, FOLD);
    }
  }
  return plate;
}

function drawStrip(f: WalkFrame): Plate {
  const plate = drawFrame(f, 'covered');
  const { midHip } = f.drawn;
  const b = bandTilt(f.phi);
  const at = (u: number): Pt => addAll(midHip, dir(b, u), dir(b + 90, BAND_TOP - STRIP_GAP));
  const [p, q] = [at(-30), at(5)];
  plate.line(p[0], p[1], q[0], q[1], 1, INK);
  return plate;
}

function drawSweater(f: WalkFrame, raised = false): Plate {
  const plate = new Plate(CANVAS.width, CANVAS.height);
  plate.rect(0, 0, CANVAS.width, CANVAS.height, PAPER);
  const j = f.joints;
  const { midHip, rHip, lHip, tilt } = f.drawn;
  const at = (u: number, v: number): Pt => addAll(midHip, dir(tilt, u), dir(tilt + 90, v));
  plate.ring(j.nose![0], j.nose![1] - 4, 16, 1, INK);
  const limb = (p: Pt, q: Pt) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n: Pt = [(-(q[1] - p[1]) / len) * LEG_HALF, ((q[0] - p[0]) / len) * LEG_HALF];
    const quad: Pt[] = [addAll(p, n), addAll(q, n), [q[0] - n[0], q[1] - n[1]], [p[0] - n[0], p[1] - n[1]]];
    fill(plate, quad, SKIN);
    polyline(plate, quad, true);
  };
  for (const [a, b, k] of [[rHip, j.r_knee!, j.r_ankle!], [lHip, j.l_knee!, j.l_ankle!]] as Array<[Pt, Pt, Pt]>) {
    if (raised && a === lHip) continue;
    limb(a, b);
    limb(b, k);
  }
  const shorts: Pt[] = [at(-30, BAND_TOP), at(30, BAND_TOP), at(30, -SHORTS_HEM), at(-30, -SHORTS_HEM)];
  fill(plate, shorts, CLOTH);
  polyline(plate, shorts, true);
  if (raised) {
    const k = addAll(lHip, RAISED_KNEE);
    const len = Math.hypot(RAISED_KNEE[0], RAISED_KNEE[1]);
    limb(addAll(lHip, [(-RAISED_KNEE[0] / len) * THIGH_UNDER, (-RAISED_KNEE[1] / len) * THIGH_UNDER]), k);
    limb(k, addAll(k, [0, 60]));
  }
  const hemY = midHip[1] - SWEATER_HEM;
  const sweater: Pt[] = [[j.r_shoulder![0] - 4, j.r_shoulder![1]], [j.l_shoulder![0] + 4, j.l_shoulder![1]], [midHip[0] + 36, hemY], [midHip[0] - 36, hemY]];
  fill(plate, sweater, KNIT);
  polyline(plate, sweater, true);
  polyline(plate, [j.r_shoulder!, j.r_elbow!, j.r_wrist!]);
  polyline(plate, [j.l_shoulder!, j.l_elbow!, j.l_wrist!]);
  return plate;
}
