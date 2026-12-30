import type { Body18 } from './joints.ts';
import { type JointMap, type Rest, type RigSets, type RigSlots, rigPoint } from './map.ts';
import type { Joint } from './pose.ts';
import { Problems } from './problems.ts';
import { pictureAngle } from './retarget-geometry.ts';
import { readPoints } from './retarget-points.ts';
import { TURN_FRACTION, TURN_SECONDS, headBoneOf, headOf, hipOf } from './retarget-readings.ts';
import { median } from './retarget-scale.ts';
import type { Pt, RetargetOptions, Turn, Retarget } from './retarget-types.ts';
import { runsOf } from './switch.ts';

/** The lines across the body a `TURN` is read on: the subject's right joint, then its left twin. */
export const TURN_LINES: ReadonlyArray<[string, string, string]> = [['hip', 'r_hip', 'l_hip'], ['shoulder', 'r_shoulder', 'l_shoulder'], ['eye', 'r_eye', 'l_eye']];
/** Turned spans this many frames apart or fewer merge into one run. */
export const TURN_GAP = 1;

export function prepareInput(
  rest: Rest, map: JointMap, frames: ReadonlyArray<Partial<Record<Body18, Joint>>>, times: readonly number[],
  opts: RetargetOptions, slots: RigSlots, rigSets: RigSets,
) {
  const p = new Problems();
  const n = frames.length;
  const t0 = times[0]!;
  const keyTimes = times.map((t) => Math.round((t - t0) * 1e6) / 1e6);
  for (let i = 1; i < n; i++) {
    if (keyTimes[i]! <= keyTimes[i - 1]!) p.add('POSE_TIME', `frames ${i - 1} and ${i} are ${keyTimes[i - 1]}s and ${keyTimes[i]}s after rounding to the microsecond; keys must strictly increase`);
  }
  /** The end of frame i: the next frame's key time; the last frame lasts as long as the one before it. */
  const endOf = (i: number): number => (i + 1 < n ? keyTimes[i + 1]! : n > 1 ? 2 * keyTimes[i]! - keyTimes[i - 1]! : keyTimes[i]!);
  const secondsOf = (run: [number, number]): number => Math.round((endOf(run[1]) - keyTimes[run[0]]!) * 1e6) / 1e6;

  // --raised-by-head (#62) measures against the head in eye distances: the map's head chain must carry the
  // eye line with an "a>b" aim, whose two ends are the rig's eyes.
  const head = opts.raisedByHead === true ? headOf(map) : null;
  if (head !== null && 'problem' in head) p.add('RAISED_HEAD', head.problem);
  // `place: "by-hip"` (#93) measures against the hip in hip widths: the map must name the rig's two hip points.
  const hips = map.alternates.some((a) => a.place !== undefined && a.place !== null) ? hipOf(map) : null;
  if (hips !== null && 'problem' in hips) p.add('PLACE_HIP', hips.problem);
  const headAnchorBone = map.alternates.some((a) => a.anchor !== undefined) ? headBoneOf(map) : null;
  if (map.alternates.some((a) => a.anchor !== undefined) && headAnchorBone === null) {
    p.add('ANCHOR_HEAD', '"anchor" anchors a set\'s hand to the head bone\'s local frame, and no chain of the map carries the eye line (joints r_eye → l_eye)');
  }

  const { series, good, holds, heldOf, heldPt } = readPoints(map, frames, opts.minScore, p);
  // TURN: the lines across the body, read from the pose (held as the
  // map's points are, whether or not the map uses them). A reading; no key moves.
  const turns: Turn[] = [];
  const turnsUnread: Retarget['turnsUnread'] = [];
  for (const [line, a, b] of TURN_LINES) {
    const ends: Pt[][] = [];
    for (const j of [a, b]) {
      const known = series.get(j);
      if (known !== undefined) ends.push(known);
      else {
        const h = heldOf(j);
        if ('never' in h) {
          turnsUnread.push({ line, joints: [a, b], why: `${j} is good on none of the ${n} frames (${h.never})` });
          break;
        }
        ends.push(h.at);
      }
    }
    if (ends.length < 2) continue;
    const [A, B] = ends as [Pt[], Pt[]];
    const lengths = A.map((f, i) => Math.hypot(B[i]![0] - f[0], B[i]![1] - f[1]));
    const med = median(lengths);
    if (med < 1e-6) {
      turnsUnread.push({ line, joints: [a, b], why: `its median picture length is ${med}px; a fraction of it is not a measure` });
      continue;
    }
    const fraction = lengths.map((l) => l / med);
    const reversed = A.map((f, i) => lengths[i]! > 1e-9 && Math.abs(pictureAngle(f, B[i]!)) > 90);
    const turned = fraction.map((f, i) => f < TURN_FRACTION || reversed[i]!);
    for (const run of runsOf(turned, TURN_GAP)) {
      const seconds = secondsOf(run);
      if (seconds < TURN_SECONDS - 1e-9) continue;
      let minFraction = Infinity;
      let rev = false;
      for (let i = run[0]; i <= run[1]; i++) {
        if (!turned[i]) continue;
        minFraction = Math.min(minFraction, fraction[i]!);
        rev ||= reversed[i]!;
      }
      turns.push({ line, joints: [a, b], frames: run, seconds, minFraction, reversed: rev });
    }
  }

  // The hip: the travel of one point, scaled, in its parent's axes. It comes
  // first, because a reach is aimed from where the hip has put its bone.
  let scale: Retarget['scale'] = null;
  /** The scale segment's picture length on every frame both its points are good (#240's SCALE reading). */
  let scaleLengths: number[] = [];
  /** The translated bone's world travel from its setup origin, per frame. */
  const travel: Pt[] = [];
  const t = map.translate;
  if (t !== null) {
    const [pa, pb] = t.scale.pose;
    const ga = good.get(pa)!;
    const gb = good.get(pb)!;
    const lengths: number[] = [];
    const A = series.get(pa)!;
    const B = series.get(pb)!;
    for (let i = 0; i < n; i++) if (ga[i] && gb[i]) lengths.push(Math.hypot(B[i]![0] - A[i]![0], B[i]![1] - A[i]![1]));
    const [ra, rb] = t.scale.rig.map((r) => rigPoint(rest, r)!) as [Pt, Pt];
    const rigLen = Math.hypot(rb[0] - ra[0], rb[1] - ra[1]);
    if (lengths.length === 0) p.add('POSE_SCALE', `"translate" "scale.pose" ${pa} → ${pb} is good on no frame where both points are; the figure scale cannot be measured`);
    else {
      const poseLen = median(lengths);
      if (poseLen < 1e-6) p.add('POSE_SCALE', `"translate" "scale.pose" ${pa} → ${pb} has median length ${poseLen}px; the figure scale cannot be measured`);
      else {
        const s = rigLen / poseLen;
        scale = { factor: s, pose: poseLen, rig: rigLen };
        scaleLengths = lengths;
        const P = series.get(t.joint)!;
        for (let i = 0; i < n; i++) {
          const wx = (P[i]![0] - P[0]![0]) * s;
          const wy = -(P[i]![1] - P[0]![1]) * s;
          travel.push([wx, wy]);
        }
      }
    }
  }
  p.throwIfAny();
  /** The pose's own travel of the hip, world, before --plant-feet replaces it. */
  const poseTravel: Pt[] = travel.map((v) => [v[0], v[1]]);
  return {
    rest, map, opts, slots, rigSets, p, n, t0, keyTimes, endOf, secondsOf,
    head, hips, headAnchorBone, series, good, holds, heldOf, heldPt, turns, turnsUnread,
    t, scale, scaleLengths, travel, poseTravel,
  };
}

export type RetargetInput = ReturnType<typeof prepareInput>;
