/**
 * Face direction (`rig-c/pose#138`): read yaw and pitch per frame from the five
 * body-18 face points (`nose` against the eye midpoint `r_eye + l_eye` and,
 * when present, the ear midpoint `r_ear + l_ear`, de-rolled by the eye line),
 * and map each configured axis into its declared range by compression (never
 * clipping, so motion changes at the extremes survive).
 */
import type { BodyMap, FaceAxis, FaceMap, YawSet } from './map.ts';
import { BODY_TURN_DEG, type BodyReading, type FaceAxisReading, type FaceReading, type YawSetSwitch } from './face-model.ts';
import { corrOf, median, r3, spanOf } from './face-stats.ts';

export { BODY_TURN_DEG, type BodyReading, type FaceAxisReading, type FaceReading, type FaceSpan, type YawSetSwitch } from './face-model.ts';
export { bodyLine, faceLine } from './face-lines.ts';

type Pt = [number, number];

const DEG = 180 / Math.PI;

/**
 * Fraction of each side's limit below which `mapFaceAxis` is 1:1 identity
 * (`rig-c/pose#164`); above `FACE_KNEE * limit` (`12°` for `15°`, `8°` for `10°`),
 * a piecewise-linear knee compresses only the overshoot `[k, peak]` into `[k, limit]`.
 */
export const FACE_KNEE = 0.8;

/** Hysteresis in degrees for leaving a yaw-selected set (`leave = above - 10°`, `rig-c/pose#173`). */
export const SET_HYSTERESIS_DEG = 10;

/**
 * Eye-span foreshortening entry threshold `de < EAR_CHORD_K_DE * median(de)` (`rig-c/pose#189`):
 * derived from $\cos(31.79^\circ) = 0.85$ ($\approx 32^\circ$ head turn), the foreshortening angle
 * beyond which the near-planar 2D nose point begins to sit trapped between the foreshortened eyes.
 */
export const EAR_CHORD_K_DE = 0.85;

/**
 * Eye-span foreshortening full-weight threshold `de <= EAR_CHORD_K_LO * median(de)` (`rig-c/pose#189`):
 * derived from $\cos(36.87^\circ) = 0.80$ ($4/5$, $\approx 37^\circ$ head turn), where the foreshortening
 * blend weight `w = clamp((EAR_CHORD_K_DE * de0 - de) / ((EAR_CHORD_K_DE - EAR_CHORD_K_LO) * de0), 0, 1)`
 * reaches `1.0` so the exit from a foreshortened side gaze ramps smoothly instead of snapping at `EAR_CHORD_K_DE`.
 */
export const EAR_CHORD_K_LO = 0.8;

/**
 * Ear-chord to nose-cue disagreement ratio `|xea| > EAR_CHORD_K_RATIO * |xne|` (`rig-c/pose#189`):
 * derived from the 95th-percentile of `|xea| / |xne|` on confident frames (`|de - median(de)| <= 15%`)
 * above `EAR_CHORD_K_MIN`, measured at `p95 = 1.7352` on Dancer (`37` frames) and `p95 = 1.1937`
 * (`p100 = 1.2867`) on Toca (`58` frames) -> `1.8`.
 */
export const EAR_CHORD_K_RATIO = 1.8;

/**
 * Minimum ear-to-eye-midpoint offset `|xea| > EAR_CHORD_K_MIN` (`rig-c/pose#189`):
 * derived from the 100th-percentile (maximum) detector ear-placement noise `|xea - xne|` on
 * confident frames (`|de - median(de)| <= 15%`), measured at `p99 = 0.0949, p100 = 0.1094` on Dancer
 * (`231` frames) and `p99 = 0.1178, p100 = 0.1450` on Toca (`373` frames) -> `0.15` (`16.70°`).
 */
export const EAR_CHORD_K_MIN = 0.15;

/**
 * Read per-frame yaw and pitch (degrees) from `nose`, `r_eye`, `l_eye`, and
 * (when both are present) `r_ear` and `l_ear`.
 *
 * Sign convention (matching `rig-c` gallery `look` and the Part 1 range sweep):
 * - `yaw > 0`: nose turned toward the subject's right (`r_eye`, viewer-left).
 * - `pitch > 0`: nose tilted down (chin down / nod down).
 */
export function readFaceAngles(
  nose: readonly Pt[],
  rEye: readonly Pt[],
  lEye: readonly Pt[],
  rEar: readonly Pt[] | null,
  lEar: readonly Pt[] | null,
): { ears: boolean; yaw: number[]; pitch: number[] } {
  const n = nose.length;
  const ears = rEar !== null && lEar !== null && rEar.length === n && lEar.length === n;
  const des: number[] = [];
  const xne: number[] = [];
  const xna: number[] = [];
  const xea: number[] = [];
  const yne: number[] = [];
  const yna: number[] = [];

  for (let i = 0; i < n; i++) {
    const N = nose[i]!;
    const Er = rEye[i]!;
    const El = lEye[i]!;
    const ex = El[0] - Er[0];
    const ey = El[1] - Er[1];
    const de = Math.hypot(ex, ey);
    if (!(de > 1e-9)) {
      des.push(des[i - 1] ?? 0);
      xne.push(xne[i - 1] ?? 0);
      yne.push(yne[i - 1] ?? 0);
      if (ears) {
        xna.push(xna[i - 1] ?? 0);
        xea.push(xea[i - 1] ?? 0);
        yna.push(yna[i - 1] ?? 0);
      }
      continue;
    }
    des.push(de);
    const ux = ex / de;
    const uy = ey / de;
    const vx = -uy;
    const vy = ux;
    const mex = 0.5 * (Er[0] + El[0]);
    const mey = 0.5 * (Er[1] + El[1]);
    xne.push(((mex - N[0]) * ux + (mey - N[1]) * uy) / de);
    yne.push(((N[0] - mex) * vx + (N[1] - mey) * vy) / de);
    if (ears) {
      const Ar = rEar[i]!;
      const Al = lEar[i]!;
      const max = 0.5 * (Ar[0] + Al[0]);
      const may = 0.5 * (Ar[1] + Al[1]);
      const da = Math.max(de, (Al[0] - Ar[0]) * ux + (Al[1] - Ar[1]) * uy);
      xna.push(((max - N[0]) * ux + (may - N[1]) * uy) / da);
      xea.push(((max - mex) * ux + (may - mey) * uy) / da);
      yna.push(((N[0] - max) * vx + (N[1] - may) * vy) / de);
    }
  }

  const de0 = n > 0 ? median(des) : 0;
  const yne0 = median(yne);
  const yna0 = ears ? median(yna) : 0;
  const yaw: number[] = [];
  const pitch: number[] = [];
  for (let i = 0; i < n; i++) {
    const earChord =
      ears &&
      de0 > 1e-9 &&
      des[i]! < EAR_CHORD_K_DE * de0 &&
      Math.abs(xea[i]!) > EAR_CHORD_K_RATIO * Math.abs(xne[i]!) &&
      Math.abs(xea[i]!) > EAR_CHORD_K_MIN;
    const w = earChord
      ? EAR_CHORD_K_DE > EAR_CHORD_K_LO
        ? Math.max(0, Math.min(1, (EAR_CHORD_K_DE * de0 - des[i]!) / ((EAR_CHORD_K_DE - EAR_CHORD_K_LO) * de0)))
        : 1
      : 0;
    const rawYaw = Math.atan(ears ? (2 * xne[i]! + xna[i]!) / 2 : 2 * xne[i]!) * DEG;
    const tp = ears ? (yne[i]! - yne0 + (yna[i]! - yna0)) / 2 : yne[i]! - yne0;
    yaw.push(w > 0 ? w * (Math.atan(2 * xea[i]!) * DEG) + (1 - w) * rawYaw : rawYaw);
    pitch.push(Math.atan(tp) * DEG);
  }
  return { ears, yaw, pitch };
}

function mapKneeSide(u: number, limit: number, peak: number): number {
  if (!(limit > 1e-9)) return 0;
  if (!(peak > limit)) return u;
  const k = FACE_KNEE * limit;
  if (u <= k) return u;
  if (u >= peak) return limit;
  return k + ((limit - k) * (u - k)) / (peak - k);
}

/**
 * Compress a read angle series into `axis.range` (`[min, max]` with `min <= 0 <= max`):
 * readings on a side whose peak stays inside the limit map 1:1 (`f(x) = x`); when a
 * side's peak exceeds its limit `L`, readings up to the knee `k = FACE_KNEE * L`
 * (`0.8 * L`, `rig-c/pose#164`) still map 1:1 and only the overshoot `[k, peak]` is
 * compressed linearly into `[k, L]`.
 */
export function mapFaceAxis(raw: readonly number[], axis: FaceAxis): FaceAxisReading {
  const limits = axis.range;
  let rawMin = Infinity;
  let rawMax = -Infinity;
  for (const x of raw) {
    if (x < rawMin) rawMin = x;
    if (x > rawMax) rawMax = x;
  }
  const limNeg = -limits[0];
  const limPos = limits[1];
  const peakNeg = -rawMin;
  const peakPos = rawMax;
  const kNeg = rawMin < limits[0] && rawMin < -1e-9 ? limits[0] / rawMin : 1;
  const kPos = rawMax > limits[1] && rawMax > 1e-9 ? limits[1] / rawMax : 1;
  const degs = raw.map((x) => (x < 0 ? -mapKneeSide(-x, limNeg, peakNeg) : mapKneeSide(x, limPos, peakPos)));
  const win = axis.sliderWindow;
  const keys =
    win === undefined
      ? degs.map(r3)
      : degs.map((d) => {
          const span = limits[1] - limits[0];
          const u = span > 1e-9 ? (d - limits[0]) / span : 0.5;
          return r3(win[0] + Math.max(0, Math.min(1, u)) * (win[1] - win[0]));
        });
  return {
    bone: axis.bone,
    ...(axis.slider === undefined ? {} : { slider: axis.slider }),
    ...(axis.sliderTrack === undefined ? {} : { sliderTrack: axis.sliderTrack }),
    limits: [limits[0], limits[1]],
    knee: [r3(FACE_KNEE * limits[0]), r3(FACE_KNEE * limits[1])],
    read: spanOf(raw),
    mapped: spanOf(keys),
    scale: [r3(kNeg), r3(kPos)],
    corr: corrOf(raw, keys),
    raw: [...raw],
    keys,
  };
}

export function readFace(
  face: FaceMap,
  nose: readonly Pt[],
  rEye: readonly Pt[],
  lEye: readonly Pt[],
  rEar: readonly Pt[] | null,
  lEar: readonly Pt[] | null,
  nodResidual?: readonly number[] | null,
  pitchGain = 0,
): FaceReading {
  const { ears, yaw, pitch } = readFaceAngles(nose, rEye, lEye, rEar, lEar);
  const coupledPitch =
    nodResidual !== undefined && nodResidual !== null && nodResidual.length === pitch.length && pitchGain !== 0
      ? pitch.map((p, i) => (nodResidual[i]! === 0 ? p : p + pitchGain * nodResidual[i]!))
      : pitch;
  const basePitch = face.pitch === undefined ? undefined : mapFaceAxis(pitch, face.pitch);
  const mappedPitch =
    face.pitch === undefined
      ? undefined
      : coupledPitch === pitch
        ? basePitch!
        : (() => {
            const m = mapFaceAxis(coupledPitch, face.pitch);
            const keys = m.keys.map((v, i) => (nodResidual![i]! === 0 ? basePitch!.keys[i]! : v));
            return { ...m, mapped: spanOf(keys), corr: corrOf(m.raw, keys), keys };
          })();
  return {
    ears,
    read: {
      yaw: spanOf(yaw),
      pitch: spanOf(coupledPitch),
      rawYaw: yaw,
      rawPitch: coupledPitch,
    },
    ...(face.yaw === undefined ? {} : { yaw: mapFaceAxis(yaw, face.yaw) }),
    ...(mappedPitch === undefined ? {} : { pitch: mappedPitch }),
  };
}

/**
 * Select yaw-switched sets (`rig-c/pose#173` Part 2):
 * - A set is entered when `raw[i] >= above` for at least `switchMin` seconds,
 *   and left when `raw[i] < above - SET_HYSTERESIS_DEG` (`above - 10°`) for at
 *   least `switchMin` seconds.
 * - Between two frames of the same set separated by `< switchMin`, nothing flips (`#162`).
 */
export function selectYawSets(
  raw: readonly number[],
  declared: readonly YawSet[] | undefined,
  times: readonly number[],
  switchMin: number,
): YawSetSwitch[] {
  if (declared === undefined || declared.length === 0 || raw.length === 0) return [];
  const n = raw.length;
  const endOf = (i: number): number => (i + 1 < n ? times[i + 1]! : n > 1 ? 2 * times[i]! - times[i - 1]! : times[i]!);
  const spanSec = (lo: number, hi: number): number => endOf(hi) - times[lo]!;

  return declared.map((decl) => {
    const above = decl.above;
    const leave = r3(above - SET_HYSTERESIS_DEG);
    const active = new Array<boolean>(n).fill(false);
    let inSet = false;
    let i = 0;
    while (i < n) {
      if (!inSet) {
        if (raw[i]! >= above) {
          let j = i;
          while (j + 1 < n && raw[j + 1]! >= above) j++;
          if (spanSec(i, j) >= switchMin - 1e-9) {
            inSet = true;
            for (let k = i; k <= j; k++) active[k] = true;
          }
          i = j + 1;
        } else {
          i++;
        }
      } else {
        if (raw[i]! < leave) {
          let j = i;
          while (j + 1 < n && raw[j + 1]! < leave) j++;
          if (spanSec(i, j) >= switchMin - 1e-9) {
            inSet = false;
          } else {
            for (let k = i; k <= j; k++) active[k] = true;
          }
          i = j + 1;
        } else {
          active[i] = true;
          i++;
        }
      }
    }
    // #162: bridge any remaining gap between two spans of the same set shorter than switchMin.
    for (let k = 0; k < n;) {
      if (active[k]) {
        k++;
        continue;
      }
      let j = k;
      while (j + 1 < n && !active[j + 1]) j++;
      if (k > 0 && j + 1 < n && active[k - 1] && active[j + 1] && spanSec(k, j) < switchMin - 1e-9) {
        for (let m = k; m <= j; m++) active[m] = true;
      }
      k = j + 1;
    }
    const spans: Array<[number, number]> = [];
    for (let k = 0; k < n; k++) {
      if (!active[k]) continue;
      const last = spans[spans.length - 1];
      if (last !== undefined && last[1] === k - 1) last[1] = k;
      else spans.push([k, k]);
    }
    let swaps = 0;
    for (const [lo, hi] of spans) {
      swaps++;
      if (hi < n - 1) swaps++;
    }
    return { set: decl.set, above, leave, spans, swaps, hidesKeyed: [] };
  });
}

/**
 * Read per-frame body yaw (degrees) from camera-normalised shoulder width
 * (`r_shoulder`, `l_shoulder`) and hip width (`r_hip`, `l_hip`), projected
 * perpendicular to the trunk (`mid_hip → neck`) so raising one shoulder or
 * tilting the torso in 2D roll does not distort the horizontal torso width,
 * against the sequence's standing width (`yaw ≈ acos(w / w_standing)`,
 * `rig-c/pose#173`).
 *
 * Sign convention (matching `readFaceAngles`):
 * - `yaw > 0`: torso turned toward the subject's right (viewer-left, left shoulder nearer).
 * - `yaw < 0`: torso turned toward the subject's left (viewer-right, right shoulder nearer).
 */
export function readBodyYaw(
  rShoulder: readonly Pt[],
  lShoulder: readonly Pt[],
  rHip: readonly Pt[] | null,
  lHip: readonly Pt[] | null,
  neck: readonly Pt[] | null,
  scale: readonly number[] | null,
  faceYaw: readonly number[] | null,
): { standing: { shoulder: number; hip: number }; yaw: number[] } {
  const n = rShoulder.length;
  const hasHips = rHip !== null && lHip !== null && rHip.length === n && lHip.length === n;
  const wSh: number[] = [];
  const wHip: number[] = [];
  const signs: number[] = [];
  const revSh: boolean[] = [];

  for (let i = 0; i < n; i++) {
    const rS = rShoulder[i]!;
    const lS = lShoulder[i]!;
    const s = scale !== null && scale[i] !== undefined && scale[i]! > 1e-6 ? scale[i]! : 1;
    const mS: Pt = [0.5 * (rS[0] + lS[0]), 0.5 * (rS[1] + lS[1])];
    const mH: Pt = hasHips ? [0.5 * (rHip[i]![0] + lHip[i]![0]), 0.5 * (rHip[i]![1] + lHip[i]![1])] : [mS[0], mS[1] + 100];
    const top: Pt = neck !== null && neck[i] !== undefined ? neck[i]! : mS;
    const tx = top[0] - mH[0];
    const ty = top[1] - mH[1];
    const tl = Math.hypot(tx, ty);
    const nx = tl > 1e-6 ? -ty / tl : 1;
    const ny = tl > 1e-6 ? tx / tl : 0;

    const projSh = ((lS[0] - rS[0]) * nx + (lS[1] - rS[1]) * ny) / s;
    const absSh = Math.abs(projSh);
    wSh.push(absSh);
    revSh.push(projSh < -1e-6);

    if (hasHips) {
      const rH = rHip[i]!;
      const lH = lHip[i]!;
      const projHip = ((lH[0] - rH[0]) * nx + (lH[1] - rH[1]) * ny) / s;
      wHip.push(Math.abs(projHip));
    } else {
      wHip.push(absSh);
    }

    const neckOff = neck !== null && neck[i] !== undefined ? ((mS[0] - neck[i]![0]) * nx + (mS[1] - neck[i]![1]) * ny) / s : 0;
    const fy = faceYaw !== null && faceYaw[i] !== undefined ? faceYaw[i]! : 0;
    let sign = 1;
    if (Math.abs(neckOff) > 0.05 * Math.max(1, absSh)) sign = neckOff >= 0 ? 1 : -1;
    else if (Math.abs(fy) > 0.5) sign = fy >= 0 ? 1 : -1;
    else {
      const shear = (mS[0] - mH[0]) * nx + (mS[1] - mH[1]) * ny;
      if (Math.abs(shear) > 1e-6) sign = shear >= 0 ? 1 : -1;
      else if (i > 0) sign = signs[i - 1]!;
    }
    signs.push(sign);
  }

  const openN = Math.min(n, 48);
  const sh0 = Math.max(1e-6, Math.min(median(wSh.slice(0, openN)), median(wSh)));
  const hip0 = Math.max(1e-6, Math.min(median(wHip.slice(0, openN)), median(wHip)));

  const yaw: number[] = [];
  for (let i = 0; i < n; i++) {
    if (revSh[i]) {
      yaw.push(signs[i]! * 90);
      continue;
    }
    const rS = Math.min(1, wSh[i]! / sh0);
    const rH = hasHips ? Math.min(1, wHip[i]! / hip0) : rS;
    const mx = Math.min(Math.max(rS, rH), rS / 0.65);
    const mn = Math.min(rS, rH);
    const alpha = Math.max(0, Math.min(1, (mx - 0.85) / 0.1));
    const w = Math.max(0, Math.min(1, alpha * Math.max(rS, rH) + (1 - alpha) * mn));
    const mag = Math.acos(w) * DEG;
    yaw.push(mag < 1e-6 ? 0 : signs[i]! * mag);
  }

  return {
    standing: { shoulder: r3(sh0), hip: r3(hasHips ? hip0 : 0) },
    yaw,
  };
}

export function readBody(
  body: BodyMap | undefined,
  rShoulder: readonly Pt[],
  lShoulder: readonly Pt[],
  rHip: readonly Pt[] | null,
  lHip: readonly Pt[] | null,
  neck: readonly Pt[] | null,
  scale: readonly number[] | null,
  faceYaw: readonly number[] | null,
): BodyReading {
  const { standing, yaw } = readBodyYaw(rShoulder, lShoulder, rHip, lHip, neck, scale, faceYaw);
  const openN = Math.min(yaw.length, 48);
  const framesOver45: number[] = [];
  const over45: Array<[number, number]> = [];
  for (let i = 0; i < yaw.length; i++) {
    if (Math.abs(yaw[i]!) >= BODY_TURN_DEG) {
      framesOver45.push(i);
      const last = over45[over45.length - 1];
      if (last !== undefined && last[1] === i - 1) last[1] = i;
      else over45.push([i, i]);
    }
  }
  return {
    standing,
    read: {
      yaw: spanOf(yaw),
      opening: spanOf(yaw.slice(0, openN)),
      rawYaw: yaw.map(r3),
    },
    over45,
    framesOver45,
    ...(body?.yaw === undefined ? {} : { yaw: mapFaceAxis(yaw, body.yaw) }),
  };
}
