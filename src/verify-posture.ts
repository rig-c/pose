import { type RawBone } from '@rig-c/core/core';
import { type Body18 } from './joints.ts';
import { partBone, pointAt, pointParts, type JointMap } from './map.ts';
import { type HipsInferred, type Joint, type PelvisFit, type Run } from './pose.ts';
import { type Retarget, wrap } from './retarget.ts';
import { type Range, type BounceSpan, rangeOf, medianOf } from './verify-stats.ts';
import { measuredAim } from './verify-aim.ts';
import { postureReference } from './verify-posture-reference.ts';
import { measureBounce } from './verify-bounce.ts';

export interface Posture {
  /** The chain read as the pelvis (joints r_hip → l_hip), and the rig points the reading used. */
  pelvis: string;
  rigHip: string;
  rigShoulder: string | null;
  /** Reference frames on which the hips (tilt) and the hips and shoulders (sway) are all good. */
  frames: { tilt: number; sway: number; of: number };
  /**
   * Hip-line tilt, Spine degrees (r_hip → l_hip; the rig: the pelvis chain's
   * aim). Null when no tilt can be read, including when every frame with
   * both hips good has an `inferred` hip (#63). `tiltWhy` says why.
   */
  tilt: { reference: Range; rig: Range; ratio: number } | null;
  /** Present only when `tilt` is null: why it was not read. */
  tiltWhy?: string;
  /**
   * rig-c/pose#295: present only when the retarget keyed the pelvis bone from the
   * sequence's pelvis track: the reference tilt is the track's on every frame it
   * read (`frames`), and the hip line's on the frames it declined (`declined`).
   */
  tiltTrack?: { source: string; frames: number; declined: Run[] };
  /**
   * Present only when some frame with both hips good has an `inferred` hip:
   * how many such frames the tilt left out, and where the state came from.
   */
  hipsInferred?: { frames: number; source: string };
  /**
   * Present only when the hips were measured (#86, #106, `hipsInferred.by` is
   * `measured`): the method, how many frames the tilt was read on — the
   * record's read, interpolated, scaled and held frames with both hips good,
   * each class counted — and the record's spans. Any `unmeasured` frame (corr
   * < 0.9) or other frame with an inferred hip is left out of `tilt`.
   */
  tiltMeasured?: {
    method: string;
    frames: number;
    read: number;
    interpolated: number;
    held: number;
    heldSpans: Run[];
    scaled?: number;
    scaledSpans?: Run[];
    unmeasured?: number;
    unmeasuredSpans?: Run[];
    fit?: PelvisFit;
  };
  /**
   * Sway: the x-range of mid_hip − mid_shoulder, in rig units (the reference's
   * picture px × the figure scale) and in each body's own shoulder widths.
   */
  sway: {
    reference: Range & { shoulderWidth: number; rangeSw: number };
    rig: (Range & { shoulderWidth: number | null; rangeSw: number | null }) | null;
    ratio: number | null;
    ratioSw: number | null;
    /**
     * rig-c/pose#295: present only when the pelvis bone keyed from the track
     * (`bone`, `source`) is above the rig's mid-shoulder: the bones it carries
     * (`origins`, its children on the way to the mid-shoulder), the x-range of
     * their origin about the pelvis bone's (`carry`, units), and the sway with
     * that carry taken out — mid_shoulder about the carried origin (`trunk`),
     * against the reference (`ratio`).
     */
    carried?: { bone: string; source: string; origins: string[]; carry: number; trunk: Range; ratio: number | null };
  } | null;
  /**
   * Present with `--plant-feet` when there is at least one support span (#107):
   * per support span, the detrended (centred ±12-frame moving mean removed)
   * vertical sd, rig/reference ratio and correlation for the hip, the neck, and
   * eyes − neck.
   */
  bounce?: BounceSpan[];
}

const unwrapped = (xs: number[]): number[] => {
  if (xs.length === 0) return [];
  const base = xs[0]!;
  return xs.map((x) => {
    const diff = x - base;
    return Number.isFinite(diff) ? base + wrap(diff) : NaN;
  });
};

/**
 * The pelvis, the reference beside the rig. A reading, not a gate: the
 * reference is the pose as read (no hold, no smoothing; a frame counts where
 * the joints it needs are good), the rig is the gated build posed by rig-c.
 * Null when the map has no pelvis chain (joints exactly r_hip, l_hip) or no
 * translate.
 *
 * Inferred hips (#63): a frame on which either hip is `inferred` is left out of
 * the tilt — its hip line is a position the detector supplied but did not see,
 * and a tilt read off it would be the detector's guess reported as the dancer's.
 * When that is every frame (`clean --hips-inferred` marks them all), the tilt
 * is null and `tiltWhy` names the reason and its source (`inferredSource`, read
 * from the clean record). On some frames only, the tilt is read over the rest
 * and the line counts the frames left out. Sway is read as before, inferred
 * hips included: it is a different measure, and the card leaves it as it is.
 *
 * Measured hips (#86, #106, `measured`): the hips are inferred on every frame,
 * and turned to a measured angle: read off the picture, interpolated between two
 * close reads, scaled from the detector's hip line when `fit.corr >= 0.9`, or
 * held from the earlier read. Those four are the measurement, so the tilt is
 * read on them; any `unmeasured` frame (`fit.corr < 0.9`) or other frame with
 * an inferred hip is left out and counted.
 *
 * The pelvis track (#295, `track`): when the retarget keyed the pelvis bone from
 * it, the reference tilt is the track's on every frame it read and the hip
 * line's (as above) on the frames it declined. The sway is read as before, and
 * beside it what the track's turn carries: the x-range of the carried bones'
 * origin about the pelvis bone's, and the sway with it taken out.
 */
export function measurePosture(posed: Array<Map<string, RawBone>>, lengths: ReadonlyMap<string, number>, map: JointMap, r: Retarget, frames: ReadonlyArray<Partial<Record<Body18, Joint>>>, minScore: number, inferredSource = 'source not stated', measured: Extract<HipsInferred, { by: 'measured' }> | null = null, track: { source: string; tilt: ReadonlyArray<number | null> } | null = null): Posture | null {
  const pelvis = map.chains.find((c) => c.joints.length === 2 && c.joints[0] === 'r_hip' && c.joints[1] === 'l_hip');
  if (pelvis === undefined || map.translate === null || r.origin === null || r.scale === null) return null;
  const keyed = track !== null && r.pelvis !== null && r.pelvis.source !== 'hip line' && r.pelvis.bone === pelvis.bones[0] ? track : null;
  const { at, refTilt, refSway, refSw, counts, inferred, onTrack, declined, invalidTilt } =
    postureReference(frames, minScore, r.scale.factor, measured, keyed);
  const bone = pelvis.bones[0]!;
  const aim = pelvis.aim[0]!;
  let tilt: Posture['tilt'] = null;
  let why = invalidTilt ?? (inferred > 0 || counts.unmeasured > 0
    ? `hips inferred (${inferredSource})`
    : 'no frame with both hips good and a defined direction');
  if (refTilt.length > 0 && invalidTilt === undefined) {
    const rigTilt = posed.map((b) => measuredAim(b, lengths, bone, aim));
    const bad = rigTilt.findIndex((v) => !Number.isFinite(v));
    if (bad >= 0) why = `bone "${bone}" frame ${bad} has no finite aim`;
    else if (!rigTilt.length) why = `bone "${bone}" has no posed frames`;
    else {
      const reference = rangeOf(unwrapped(refTilt));
      const rig = rangeOf(unwrapped(rigTilt));
      if (!Number.isFinite(reference.range) || !Number.isFinite(rig.range)) {
        why = `bone "${bone}" has non-finite tilt range`;
      } else if (reference.range === 0) {
        why = `reference tilt range is 0`;
      } else {
        tilt = { reference, rig, ratio: rig.range / reference.range };
      }
    }
  }

  // The rig's mid-shoulder: the point a reach aims at, else the midpoint of the arms' first bones.
  const reach = map.chains.find((c) => c.reach);
  const first = (j: string) => map.chains.find((c) => c.joints[0] === j)?.bones[0];
  const armR = first('r_shoulder');
  const armL = first('l_shoulder');
  const rigShoulder = reach !== undefined ? reach.aim[0]! : armR !== undefined && armL !== undefined ? `${armR}+${armL}` : null;
  let sway: Posture['sway'] = null;
  if (refSway.length > 0) {
    const refR = rangeOf(refSway);
    const refWidth = medianOf(refSw);
    const reference = { ...refR, shoulderWidth: refWidth, rangeSw: refWidth > 0 ? refR.range / refWidth : 0 };
    let rig: NonNullable<Posture['sway']>['rig'] = null;
    if (rigShoulder !== null && posed.length > 0 && posed.every((b) => b.has(r.origin!.bone) && pointAt(b, lengths, rigShoulder) !== null)) {
      const xs = posed.map((b) => b.get(r.origin!.bone)!.worldX - pointAt(b, lengths, rigShoulder)![0]);
      const rr = rangeOf(xs);
      const width = armR !== undefined && armL !== undefined ? medianOf(posed.map((b) => {
        const p = pointAt(b, lengths, armR);
        const q = pointAt(b, lengths, armL);
        return p === null || q === null ? NaN : Math.hypot(q[0] - p[0], q[1] - p[1]);
      })) : null;
      rig = { ...rr, shoulderWidth: width, rangeSw: width === null || !(width > 0) ? null : rr.range / width };
    }
    sway = {
      reference,
      rig,
      ratio: rig === null || !(reference.range > 0) ? null : rig.range / reference.range,
      ratioSw: rig === null || rig.rangeSw === null || !(reference.rangeSw > 0) ? null : rig.rangeSw / reference.rangeSw,
    };
    // rig-c/pose#295: a pelvis bone keyed from the track turns the bones it carries about its own origin, and the
    // rig's mid-shoulder with them; the trunk's own sway is the mid-shoulder about the origin it carries.
    if (keyed !== null && rigShoulder !== null && rig !== null) {
      const h = pelvis.bones[0]!;
      const b0 = posed[0]!;
      /** The child of `h` on the way up from `name`, or null when `h` is not above it. */
      const childOf = (name: string): string | null => {
        let at: string | null = name;
        while (at !== null) {
          const up: string | null = b0.get(at)?.parent ?? null;
          if (up === h) return at;
          at = up;
        }
        return null;
      };
      const carriers = pointParts(rigShoulder).map((part) => childOf(partBone(part)));
      if (carriers.some((c) => c !== null)) {
        const carryX = (b: Map<string, RawBone>) => carriers.reduce((sum, c) => sum + (c === null ? 0 : b.get(c)!.worldX - b.get(h)!.worldX), 0) / carriers.length;
        const xs = posed.map((b) => b.get(r.origin!.bone)!.worldX - pointAt(b, lengths, rigShoulder)![0] + carryX(b));
        const trunk = rangeOf(xs);
        sway.carried = {
          bone: h,
          source: keyed.source,
          origins: [...new Set(carriers.filter((c): c is string => c !== null))],
          carry: rangeOf(posed.map(carryX)).range,
          trunk,
          ratio: reference.range > 0 ? trunk.range / reference.range : null,
        };
      }
    }
  }
  const bounce = measureBounce(posed, lengths, map, r, rigShoulder, at);
  const has106 = measured !== null && (measured.scaled !== undefined || measured.unmeasured !== undefined || measured.fit !== undefined);
  return {
    pelvis: pelvis.name,
    rigHip: r.origin.bone,
    rigShoulder,
    frames: { tilt: refTilt.length, sway: refSway.length, of: frames.length },
    tilt,
    ...(tilt === null ? { tiltWhy: why } : {}),
    ...(keyed !== null ? { tiltTrack: { source: keyed.source, frames: onTrack, declined } } : {}),
    ...(inferred > 0 ? { hipsInferred: { frames: inferred, source: inferredSource } } : {}),
    ...(measured !== null
      ? {
          tiltMeasured: {
            method: measured.method,
            frames: counts.read + counts.interpolated + counts.scaled + counts.held,
            read: counts.read,
            interpolated: counts.interpolated,
            held: counts.held,
            heldSpans: measured.held.map(([a, b]): Run => [a, b]),
            ...(has106
              ? {
                  scaled: counts.scaled,
                  scaledSpans: (measured.scaled ?? []).map(([a, b]): Run => [a, b]),
                  unmeasured: counts.unmeasured,
                  unmeasuredSpans: (measured.unmeasured ?? []).map(([a, b]): Run => [a, b]),
                  ...(measured.fit !== undefined ? { fit: { frames: measured.fit.frames, gain: measured.fit.gain, corr: measured.fit.corr } } : {}),
                }
              : {}),
          },
        }
      : {}),
    sway,
    ...(bounce.length > 0 ? { bounce } : {}),
  };
}
