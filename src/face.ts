/**
 * Face direction (`rig-c/pose#138`): read yaw and pitch per frame from the five
 * body-18 face points (`nose` against the eye midpoint `r_eye + l_eye` and,
 * when present, the ear midpoint `r_ear + l_ear`, de-rolled by the eye line),
 * and map each configured axis into its declared range by compression (never
 * clipping, so motion changes at the extremes survive).
 */
import type { BodyMap, FaceAxis, FaceMap, YawSet } from './map.ts';
import type { BodyReading, FaceAxisReading, FaceReading, YawSetSwitch } from './face-model.ts';
import { safeMedian } from './face-stats.ts';
import type { Pt } from './face-projections.ts';
import { axisReading, roundReading } from './face-axis.ts';
import { axisExtrema, axisRefusal, projectBodyInputs, projectFaceInputs } from './face-inputs.ts';
import { bodyReadings, checkMappedAxis, couplePitch, faceReadings, keepBasePitch } from './face-report-readings.ts';
import { checkYawDeclarations, yawSpanSeconds } from './face-yaw-timing.ts';
import { bodyTurnSpans, standingWidth, yawSetSpans } from './face-yaw-spans.ts';

export { BODY_TURN_DEG, type BodyReading, type FaceAxisReading, type FaceReading, type FaceSpan, type YawSetSwitch } from './face-model.ts';
export { bodyLine, faceLine } from './face-lines.ts';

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

function checkProjection(frame: number, cue: string, value: number): void {
  if (!Number.isFinite(value)) throw axisRefusal(`frame ${frame} ${cue} is ${value}, expected a finite projection`);
}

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
  const { ears, des, xne, xna, xea, yne, yna } = projectFaceInputs(nose, rEye, lEye, rEar, lEar);

  const de0 = n > 0 ? safeMedian(des) : 0;
  const yne0 = n > 0 ? safeMedian(yne) : 0;
  const yna0 = ears && n > 0 ? safeMedian(yna) : 0;
  const yaw = new Array<number>(n);
  const pitch = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const absXne = Math.abs(xne[i]!);
    const ratioBound = EAR_CHORD_K_RATIO * absXne;
    const earChord =
      ears &&
      de0 > 1e-9 &&
      des[i]! < EAR_CHORD_K_DE * de0 &&
      Number.isFinite(ratioBound) &&
      Math.abs(xea[i]!) > EAR_CHORD_K_RATIO * Math.abs(xne[i]!) &&
      Math.abs(xea[i]!) > EAR_CHORD_K_MIN;
    const w = earChord
      ? EAR_CHORD_K_DE > EAR_CHORD_K_LO
        ? Math.max(0, Math.min(1, (EAR_CHORD_K_DE * de0 - des[i]!) / ((EAR_CHORD_K_DE - EAR_CHORD_K_LO) * de0)))
        : 1
      : 0;
    const yawSlope = ears ? (2 * xne[i]! + xna[i]!) / 2 : 2 * xne[i]!;
    const rawYaw = Math.atan(yawSlope) * DEG;
    const tp = ears ? (yne[i]! - yne0 + (yna[i]! - yna0)) / 2 : yne[i]! - yne0;
    const earSlope = ears ? 2 * xea[i]! : 0;
    yaw[i] = w > 0 ? w * (Math.atan(earSlope) * DEG) + (1 - w) * rawYaw : rawYaw;
    pitch[i] = Math.atan(tp) * DEG;
    // A sets-only map still reports both angles, even without a mapped axis.
    if (!Number.isFinite(yaw[i]) || !Number.isFinite(pitch[i])) {
      throw axisRefusal(`frame ${i} has yaw ${yaw[i]} and pitch ${pitch[i]}, expected finite degrees`);
    }
    // atan can turn an overflowed projection into an apparently valid angle.
    checkProjection(i, 'eye span', des[i]!);
    checkProjection(i, 'nose horizontal projection', xne[i]!);
    checkProjection(i, 'nose vertical projection', yne[i]!);
    if (ears) {
      checkProjection(i, 'nose horizontal projection against the ears', xna[i]!);
      checkProjection(i, 'ear chord projection', xea[i]!);
      checkProjection(i, 'nose vertical projection against the ears', yna[i]!);
      checkProjection(i, 'ear chord slope', earSlope);
    }
    checkProjection(i, 'yaw slope', yawSlope);
    checkProjection(i, 'pitch slope', tp);
  }
  return { ears, yaw, pitch };
}

function mapKneeSide(u: number, limit: number, peak: number): number {
  if (!(limit > 1e-9)) return 0;
  if (!(peak > limit)) return u;
  const k = FACE_KNEE * limit;
  if (u <= k) return u;
  if (u >= peak) return limit;
  const product = (limit - k) * (u - k);
  const offset = Number.isFinite(product) ? product / (peak - k) : (limit - k) * ((u - k) / (peak - k));
  return k + offset;
}

/**
 * Compress a read angle series into `axis.range` (`[min, max]` with `min <= 0 <= max`):
 * readings on a side whose peak stays inside the limit map 1:1 (`f(x) = x`); when a
 * side's peak exceeds its limit `L`, readings up to the knee `k = FACE_KNEE * L`
 * (`0.8 * L`, `rig-c/pose#164`) still map 1:1 and only the overshoot `[k, peak]` is
 * compressed linearly into `[k, L]`.
 */
export function mapFaceAxis(raw: readonly number[], axis: FaceAxis): FaceAxisReading {
  const { limits, rawMin, rawMax } = axisExtrema(raw, axis);
  const window = axis.sliderWindow;
  if (window !== undefined && (
    !Object.hasOwn(axis, 'sliderWindow') || !Array.isArray(window) || window.length !== 2 ||
    !Object.hasOwn(window, 0) || !Object.hasOwn(window, 1) ||
    !Number.isFinite(window[0]) || !Number.isFinite(window[1]) || window[0] < 0 || window[1] < window[0]
  )) {
    throw axisRefusal(`slider "${axis.sliderTrack ?? axis.bone}" window is [${window}], expected own finite seconds with 0 ≤ start ≤ end`);
  }
  const limNeg = -limits[0];
  const limPos = limits[1];
  const peakNeg = -rawMin;
  const peakPos = rawMax;
  const degs = raw.map((x) => (x < 0 ? -mapKneeSide(-x, limNeg, peakNeg) : mapKneeSide(x, limPos, peakPos)));
  const reading = axisReading(axis, raw, degs, rawMin, rawMax, FACE_KNEE);
  checkMappedAxis(reading);
  return reading;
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
  if (yaw.length === 0) throw axisRefusal('face has no frames, expected at least one angle reading');
  if (!Number.isFinite(pitchGain)) throw axisRefusal(`nod gain is ${pitchGain}, expected a finite number`);
  if (nodResidual != null && pitchGain !== 0) {
    if (nodResidual.length !== pitch.length) {
      throw axisRefusal(`nod residual has ${nodResidual.length} readings for ${pitch.length} frames, expected one reading per frame`);
    }
  }
  const coupledPitch = couplePitch(pitch, nodResidual, pitchGain);
  const pitchAxis = Object.hasOwn(face, 'pitch') ? face.pitch : undefined;
  const yawAxis = Object.hasOwn(face, 'yaw') ? face.yaw : undefined;
  const basePitch = pitchAxis === undefined ? undefined : mapFaceAxis(pitch, pitchAxis);
  const mappedPitch =
    pitchAxis === undefined
      ? undefined
      : coupledPitch === pitch
        ? basePitch!
        : keepBasePitch(mapFaceAxis(coupledPitch, pitchAxis), basePitch!, nodResidual!);
  return {
    ears,
    read: faceReadings(yaw, coupledPitch),
    ...(yawAxis === undefined ? {} : { yaw: mapFaceAxis(yaw, yawAxis) }),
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
  const spanSec = yawSpanSeconds(raw, times, switchMin);
  checkYawDeclarations(declared);

  return declared.map((decl) => {
    const above = decl.above;
    const leave = above - SET_HYSTERESIS_DEG;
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
    const { spans, swaps } = yawSetSpans(active, spanSec, switchMin);
    return { set: decl.set, above, leave: roundReading(leave), spans, swaps, hidesKeyed: [] };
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
  const { hasHips, wSh, wHip, signs, revSh } = projectBodyInputs(rShoulder, lShoulder, rHip, lHip, neck, scale, faceYaw);

  const sh0 = standingWidth(wSh);
  const hip0 = standingWidth(wHip);

  const yaw = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(wSh[i])) throw axisRefusal(`body frame ${i} shoulder width is ${wSh[i]}, expected finite pixels`);
    if (!Number.isFinite(wHip[i])) throw axisRefusal(`body frame ${i} hip width is ${wHip[i]}, expected finite pixels`);
    if (revSh[i]) {
      yaw[i] = signs[i]! * 90;
      continue;
    }
    const rS = Math.min(1, wSh[i]! / sh0);
    const rH = hasHips ? Math.min(1, wHip[i]! / hip0) : rS;
    const maxRH = Math.max(rS, rH);
    const mx = Math.min(maxRH, rS / 0.65);
    const mn = Math.min(rS, rH);
    const alpha = Math.max(0, Math.min(1, (mx - 0.85) / 0.1));
    const w = Math.max(0, Math.min(1, alpha * maxRH + (1 - alpha) * mn));
    const mag = Math.acos(w) * DEG;
    yaw[i] = mag < 1e-6 ? 0 : signs[i]! * mag;
  }

  return {
    standing: { shoulder: roundReading(sh0), hip: roundReading(hasHips ? hip0 : 0) },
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
  const { framesOver45, over45 } = bodyTurnSpans(yaw);
  const yawAxis = body !== undefined && Object.hasOwn(body, 'yaw') ? body.yaw : undefined;
  return {
    standing,
    read: bodyReadings(yaw),
    over45,
    framesOver45,
    ...(yawAxis === undefined ? {} : { yaw: mapFaceAxis(yaw, yawAxis) }),
  };
}
