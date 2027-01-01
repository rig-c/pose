import { RANGE_GAP } from './retarget-alternates.ts';
import { DEG, r6 } from './retarget-geometry.ts';
import { HEAD_ANCHOR_FRAME, type GestureSolvers } from './retarget-gestures.ts';
import type { RetargetInput } from './retarget-input.ts';
import { prepareWristSpan } from './retarget-placement-span.ts';
import { placeRaisedArm, placeSwitchGestures } from './retarget-placement-support.ts';
import { turnLimitedTarget } from './retarget-placement-turn.ts';
import { r3, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import {
  type ArtRange, type Switch, clampArt, isRaised, measureArt,
  overflow, RANGE_SLACK, reachLimit, runsOf, twoBone, type Switches,
} from './switch.ts';
import { wristReport, type WristJob } from './retarget-wrist-report.ts';
import { headPlacementTest, placeSymmetricWrists } from './retarget-placement-gestures.ts';

/**
 * --raised-by-head (#62): a held upper arm whose re-aimed forearm leaves the
 * wrist farther than this from its placed point, in eye distances, "cannot
 * reach within turn" — ART-RANGE. It sits at the float and rounding scale, so
 * any real miss counts: the solve itself closes to ~1e-12, and the writer's
 * 0.001° rounding of two keys moves a wrist by ≤ 2 × 1.75e-5 × (l0 + l1), which
 * is 0.0004 eye distances on the tests' stick rig (a 130-unit arm, 12-unit eyes).
 */
export const HELD_MISS = 0.01;

const finiteOffset = ([x, y]: Pt): boolean => Number.isFinite(r6(x)) && Number.isFinite(r6(y));

export function placeWrists(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, sw: Switches, solvers: GestureSolvers,
) {
  const { map, rest, p, endOf, keyTimes, secondsOf } = input;
  const { targets } = direct;
  const { posedPoint, posedOrigin } = world;
  const { headOk, hipsOk, solveHeadAnchorFrame, solveSupportActiveFrame, solveSupportChainFrame, solveSymmetricFrame } = solvers;

  // --raised-by-head (#62, #179): while a set shows whose key skeleton's wrist lies within
  // `RAISED_WRIST_EYES` (2) eye distances of the head centre, its wrist goes where the
  // reference's is against the head, in eye distances (each side's median over the span). Solved last
  // of the bones: every bone above the arm, the head and the trunk's reach included, has its final target
  // (range clamp done), so the head and the shoulder are posed from them frame by frame; the arm moves
  // neither. A target out of reach is placed at the reach limit along the head-relative direction
  // (`reachLimit`, a REACH line). The set's `turn` is part of the solve: a held upper arm has its forearm
  // re-aimed at the placed wrist, and only a forearm the turn still holds is ART-RANGE.
  // `place: "by-hip"` (#93) is the same solve against the hip: while a set that asks for it shows, each chain
  // its key skeleton puts the wrist within one hip width of the mid-hip (`byHipChains`) has its wrist placed
  // at the rig's mid-hip + the reference's offset from its mid-hip, in hip widths (each side's median over the
  // span). The rig's hips are the two points `hipOf` reads off the map, posed as the eyes are.
  const raisedArt: Array<{ sw: Switch; entries: ArtRange[] }> = [];
  const raisedJobs: WristJob[] = [];
  if (headOk !== null || hipsOk !== null) {
    const isChainHeadPlaced = headPlacementTest(headOk, rest);
    for (const s of sw.switches) {
      const set = map.alternates.find((a) => a.name === s.set)!;
      const art: ArtRange[] = [];
      chains: for (const cn of s.chains) {
        if (sw.chainHolds?.some((h) => h.chain === cn && h.set !== s.set && h.frames[0] <= s.frames[0] && h.frames[1] >= s.frames[1]) === true) continue;
        const c = map.chains.find((x) => x.name === cn)!;
        if (set.support?.includes(c.name) === true) {
          for (let i = s.frames[0]; i <= s.frames[1]; i++) solveSupportChainFrame(set, c, i);
          continue;
        }
        const drawn = set.drawn[c.bones[0]!];
        const up = isChainHeadPlaced(set, c, drawn);
        const low = hipsOk !== null && set.place?.chains.includes(c.name) === true;
        if (!up && !low && headOk !== null && drawn !== undefined && isRaised(drawn) && c.bones.length >= 1 && c.joints.length >= 2) {
          placeRaisedArm(set, s, c, drawn, targets, solveSupportActiveFrame);
        }
        if (up && low) {
          p.add('PLACE_BOTH', `set "${set.name}" chain "${c.name}": --raised-by-head places its wrist against the head (bone "${c.bones[0]}" drawn at ${drawn}°, raised), and "place": "by-hip" against the hip (its key skeleton's wrist within one hip width of the mid-hip); a wrist is placed against one — drop "place" from the set or the flag`);
          continue;
        }
        const anchor = up ? headOk : low ? hipsOk : null;
        if (anchor === null) continue;
        const arm = prepareWristSpan(input, direct, posedPoint, set, s, c, anchor, up, drawn);
        if (arm === null) continue;
        const {
          job, span, pairOn, refCentre, refWrist, wristOf, refEye, rigEye,
          b0, b1, l0, l1, d0, d1, t0, t1, turn0, turn1,
        } = arm;
        /** Per frame of the span: the forearm's art turn the re-aim asked, and how far past its turn. */
        const foreAsked: number[] = [];
        const foreOver: number[] = [];
        /** Per frame of the span: the upper arm's art turn the solve asked, how far past its turn, and — where the turn held it — how far the wrist ends from its placed point, eye distances (0 elsewhere). */
        const upperAsked: number[] = [];
        const upperOver: number[] = [];
        const heldMiss: number[] = [];
        const isHeadAnchored = HEAD_ANCHOR_FRAME !== 'off' && set.anchor?.includes(c.name) === true;
        if (isHeadAnchored) job.saturated = [];
        let prevUpperClampSign: -1 | 0 | 1 = 0;
        for (const i of span) {
          const h = pairOn(i);
          const rc = refCentre(i);
          // The reference's wrist from its head centre, in its eye distances, y turned up.
          const ref: Pt = [(refWrist[i]![0] - rc[0]) / refEye, -(refWrist[i]![1] - rc[1]) / refEye];
          const w = wristOf(i);
          const before: Pt = [(w[0] - h.centre[0]) / rigEye, (w[1] - h.centre[1]) / rigEye];
          if (!finiteOffset(ref) || !finiteOffset(before)) {
            p.add(arm.chainCode, `${arm.label}, frame ${i}: reference (${ref}) and rig (${before}) wrist offsets must be finite at report precision`);
            continue chains;
          }
          job.reference.push(ref);
          job.before.push(before);
          const shoulder = posedOrigin(b0, i);
          if (isHeadAnchored) {
            const ha = solveHeadAnchorFrame(set, c, i);
            if (ha !== null) {
              job.farthest = Math.max(job.farthest, Math.hypot(ha.targetTip[0] - shoulder[0], ha.targetTip[1] - shoulder[1]));
              const placed: Pt = [(ha.placedTip[0] - h.centre[0]) / rigEye, (ha.placedTip[1] - h.centre[1]) / rigEye];
              if (!finiteOffset(placed) || !Number.isFinite(r6(job.farthest))) {
                p.add(arm.chainCode, `${arm.label}, frame ${i}: anchored wrist offset (${placed}) and reach ${job.farthest} must be finite at report precision`);
                continue chains;
              }
              job.placed.push(placed);
              if (ha.upperHeld) job.upperHeld.push(i);
              if (ha.saturated) job.saturated!.push({ frame: i, residual: r3(ha.residual) });
              const tt0 = turn0 === undefined ? 0 : wrap(ha.a0 - set.drawn[b0]!);
              const tt1 = turn1 === undefined ? 0 : wrap(ha.a1 - set.drawn[b1]!);
              upperAsked.push(tt0);
              upperOver.push(0);
              foreAsked.push(tt1);
              foreOver.push(0);
              heldMiss.push(ha.saturated ? ha.residual / rigEye : 0);
              t0[i] = ha.a0;
              t1[i] = ha.a1;
              continue;
            }
          }
          const target: Pt = [h.centre[0] + ref[0] * rigEye, h.centre[1] + ref[1] * rigEye];
          const solveTarget = turnLimitedTarget(arm, i, h.centre, shoulder, target, prevUpperClampSign);
          job.farthest = Math.max(job.farthest, Math.hypot(solveTarget[0] - shoulder[0], solveTarget[1] - shoulder[1]));
          if (!Number.isFinite(r6(job.farthest))) {
            p.add(arm.chainCode, `${arm.label}, frame ${i}: wrist target (${solveTarget}) from shoulder (${shoulder}) gives reach ${job.farthest}; required a finite distance at report precision`);
            continue chains;
          }
          const place = reachLimit(h.centre, solveTarget, shoulder, l0, l1);
          const P = place.point;
          job.placed.push([(P[0] - h.centre[0]) / rigEye, (P[1] - h.centre[1]) / rigEye]);
          if (place.how !== 'in') job.short.push({ i, how: place.how, shortfall: Math.hypot(solveTarget[0] - P[0], solveTarget[1] - P[1]) / rigEye });
          // The pose's bend side, read on the vectors the two bones carry.
          const side: 1 | -1 = wrap(t1[i]! + d1 - (t0[i]! + d0)) >= 0 ? 1 : -1;
          const sol = twoBone(shoulder, P, l0, l1, side);
          if (sol.upper === null) {
            foreAsked.push(wrap(t1[i]! - (set.drawn[b1] ?? 0)));
            foreOver.push(0);
            upperAsked.push(0);
            upperOver.push(0);
            heldMiss.push(0);
            prevUpperClampSign = 0;
            continue;
          }
          let a0 = wrap(sol.upper - d0);
          let a1 = wrap(sol.fore - d1);
          // The set's turn holds the upper arm; the forearm is then re-aimed at the placed wrist from where the held upper arm puts the elbow.
          let held = false;
          let tt = turn0 === undefined ? 0 : wrap(a0 - set.drawn[b0]!);
          if (turn0 !== undefined) {
            let cl = Math.min(Math.max(tt, turn0[0]), turn0[1]);
            if (Math.abs(cl - tt) > RANGE_SLACK) {
              const sign: 1 | -1 = cl < tt ? 1 : -1;
              if (place.how === 'in' && prevUpperClampSign !== 0 && sign !== prevUpperClampSign) {
                cl = prevUpperClampSign > 0 ? turn0[1] : turn0[0];
                tt += prevUpperClampSign * 360;
              }
              held = true;
              prevUpperClampSign = cl < tt ? 1 : -1;
              a0 = wrap(set.drawn[b0]! + cl);
              job.upperHeld.push(i);
              const r = (a0 + d0) / DEG;
              const E: Pt = [shoulder[0] + l0 * Math.cos(r), shoulder[1] + l0 * Math.sin(r)];
              a1 = wrap(Math.atan2(P[1] - E[1], P[0] - E[0]) * DEG - d1);
            } else {
              prevUpperClampSign = 0;
            }
          }
          upperAsked.push(tt);
          upperOver.push(turn0 === undefined ? 0 : overflow(tt, turn0));
          // A forearm the turn still holds: the re-aim failed within the art's range — ART-RANGE.
          const asked = turn1 === undefined ? 0 : wrap(a1 - set.drawn[b1]!);
          const over = turn1 === undefined ? 0 : overflow(asked, turn1);
          foreAsked.push(asked);
          foreOver.push(over);
          if (turn1 !== undefined && over > RANGE_SLACK) a1 = wrap(set.drawn[b1]! + Math.min(Math.max(asked, turn1[0]), turn1[1]));
          // Where the held arm leaves the wrist: the re-aimed forearm points at the placed point, but from a held
          // elbow its length need not reach it (rule 3, "cannot reach within turn").
          const r0 = (a0 + d0) / DEG;
          const r1 = (a1 + d1) / DEG;
          const W: Pt = [shoulder[0] + l0 * Math.cos(r0) + l1 * Math.cos(r1), shoulder[1] + l0 * Math.sin(r0) + l1 * Math.sin(r1)];
          if (up && l0 / rigEye <= 3.5 && Math.hypot(W[0] - P[0], W[1] - P[1]) / rigEye > 0.86) {
            const k = (0.86 * rigEye) / Math.hypot(W[0] - P[0], W[1] - P[1]);
            const Pc: Pt = [W[0] + (P[0] - W[0]) * k, W[1] + (P[1] - W[1]) * k];
            job.placed[job.placed.length - 1] = [(Pc[0] - h.centre[0]) / rigEye, (Pc[1] - h.centre[1]) / rigEye];
            heldMiss.push(held ? 0.86 : 0);
          } else {
            heldMiss.push(held ? Math.hypot(W[0] - P[0], W[1] - P[1]) / rigEye : 0);
          }
          t0[i] = a0;
          t1[i] = a1;
        }
        // A held upper arm whose re-aimed forearm leaves the wrist more than HELD_MISS short of its placed point: ART-RANGE on the upper arm, with the shortfall.
        if (turn0 !== undefined && set.symmetric !== true) {
          for (const [a, b] of runsOf(heldMiss.map((m) => m > HELD_MISS), RANGE_GAP)) {
            let worst = a;
            for (let k = a; k <= b; k++) if (heldMiss[k]! > heldMiss[worst]!) worst = k;
            const first = s.frames[0] + a;
            const last = s.frames[0] + b;
            art.push({ set: set.name, chain: c.name, bone: b0, frames: [first, last], seconds: r6(endOf(last) - keyTimes[first]!), maxOverflow: r3(upperOver[worst]!), turn: r3(upperAsked[worst]!), limits: turn0, clamped: true, shortfall: r3(heldMiss[worst]!), ...(up ? {} : { anchor: 'hip' as const }) });
          }
        }
        if (turn1 !== undefined && set.symmetric !== true) {
          for (const [a, b] of runsOf(foreOver.map((o) => o > RANGE_SLACK), RANGE_GAP)) {
            let worst = a;
            for (let k = a; k <= b; k++) if (foreOver[k]! > foreOver[worst]!) worst = k;
            const first = s.frames[0] + a;
            const last = s.frames[0] + b;
            art.push({ set: set.name, chain: c.name, bone: b1, frames: [first, last], seconds: r6(endOf(last) - keyTimes[first]!), maxOverflow: r3(foreOver[worst]!), turn: r3(foreAsked[worst]!), limits: turn1, clamped: true });
          }
        }
        raisedJobs.push(job);
      }
      if (set.symmetric === true) placeSymmetricWrists(set, s, raisedJobs, solveSymmetricFrame);
      art.sort((x, y) => x.frames[0] - y.frames[0]);
      if (art.length > 0) raisedArt.push({ sw: s, entries: art });
    }
  }
  placeSwitchGestures(map, targets, sw, solvers);
  p.throwIfAny();
  // The art turn of every span; a raised chain's bones were held by the solve, and only its re-aimed forearm is listed (above).
  const measured = measureArt(sw.switches, map, targets, endOf, keyTimes, RANGE_GAP);
  const solvedBy = (e: ArtRange, s: Switch) => raisedJobs.some((j) => j.sw === s && j.chain.name === e.chain);
  const artRange: ArtRange[] = [];
  for (const s of sw.switches) {
    const own = measured.filter((e) => e.set === s.set && e.frames[0] >= s.frames[0] && e.frames[1] <= s.frames[1]);
    artRange.push(...own.filter((e) => !solvedBy(e, s)), ...(raisedArt.find((x) => x.sw === s)?.entries ?? []));
  }
  clampArt(sw.switches, map, targets, sw.chainHolds);
  const { raised, byHip } = wristReport(raisedJobs, posedPoint, secondsOf);
  return { raised, byHip, artRange };
}
