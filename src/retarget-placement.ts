import { type Chain, descends, partBone, pointParts, rigPoint } from './map.ts';
import { RANGE_GAP } from './retarget-alternates.ts';
import { DEG, pictureAngle, r6 } from './retarget-geometry.ts';
import { HEAD_ANCHOR_FRAME, type GestureSolvers } from './retarget-gestures.ts';
import type { RetargetInput } from './retarget-input.ts';
import { type Anchor, r3, wrap } from './retarget-readings.ts';
import { median } from './retarget-scale.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import {
  type ArtRange, type ByHip, type Raised, type ReachShort, type Switch, clampArt, isRaised, measureArt,
  overflow, RAISED_WRIST_EYES, RANGE_SLACK, reachLimit, runsOf, twoBone, type Switches,
} from './switch.ts';

/**
 * --raised-by-head (#62): a held upper arm whose re-aimed forearm leaves the
 * wrist farther than this from its placed point, in eye distances, "cannot
 * reach within turn" — ART-RANGE. It sits at the float and rounding scale, so
 * any real miss counts: the solve itself closes to ~1e-12, and the writer's
 * 0.001° rounding of two keys moves a wrist by ≤ 2 × 1.75e-5 × (l0 + l1), which
 * is 0.0004 eye distances on the tests' stick rig (a 130-unit arm, 12-unit eyes).
 */
export const HELD_MISS = 0.01;

export function placeWrists(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, sw: Switches, solvers: GestureSolvers,
) {
  const { map, rest, series, p, endOf, keyTimes, secondsOf } = input;
  const { targets, restOf } = direct;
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
  const raised: Raised[] = [];
  const byHip: ByHip[] = [];
  const raisedArt: Array<{ sw: Switch; entries: ArtRange[] }> = [];
  const raisedJobs: Array<{ anchor: Anchor; sw: Switch; chain: Chain; wrist: (i: number) => Pt; before: Pt[]; reference: Pt[]; placed: Pt[]; refEye: number; rigEye: number; short: Array<{ i: number; how: 'far' | 'near' | 'missed'; shortfall: number }>; upperHeld: number[]; saturated?: Array<{ frame: number; residual: number }>; l0: number; l1: number; farthest: number }> = [];
  if (headOk !== null || hipsOk !== null) {
    /** The anchor's two rig points posed on frame i: their midpoint and their distance apart. */
    const pairOn = (an: Anchor, i: number): { centre: Pt; dist: number } => {
      const a = posedPoint(an.points[0], i);
      const b = posedPoint(an.points[1], i);
      return { centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist: Math.hypot(b[0] - a[0], b[1] - a[1]) };
    };
    const isChainHeadPlaced = (set: (typeof map.alternates)[number], c: Chain, drawn: number | undefined): boolean => {
      if (headOk === null) return false;
      if (set.anchor?.includes(c.name) === true) return true;
      const wJoint = c.joints[c.joints.length - 1];
      const ea = set.pose[headOk.joints[0]];
      const eb = set.pose[headOk.joints[1]];
      const wr = wJoint !== undefined ? set.pose[wJoint] : undefined;
      if (ea !== undefined && eb !== undefined && wr !== undefined) {
        const ed = Math.hypot(eb[0] - ea[0], eb[1] - ea[1]);
        if (ed > 1e-6) {
          const hc: Pt = [(ea[0] + eb[0]) / 2, (ea[1] + eb[1]) / 2];
          return Math.hypot(wr[0] - hc[0], wr[1] - hc[1]) <= RAISED_WRIST_EYES * ed;
        }
      }
      if (c.bones.length === 2 && !c.reach && !c.aim.some((x) => x.includes('>')) && c.joints.length >= 3) {
        const ha0 = rigPoint(rest, headOk.points[0]);
        const hb0 = rigPoint(rest, headOk.points[1]);
        const S0 = rigPoint(rest, c.bones[0]!);
        const E0 = rigPoint(rest, c.bones[1]!);
        const wSpec = c.aim[1] === 'x' ? `${c.bones[1]!}:tip` : c.aim[1]!;
        const W0 = rigPoint(rest, wSpec);
        const p0 = set.pose[c.joints[0]!];
        const p1 = set.pose[c.joints[1]!];
        const p2 = set.pose[c.joints[2]!];
        if (ha0 !== null && hb0 !== null && S0 !== null && E0 !== null && W0 !== null && p0 !== undefined && p1 !== undefined && p2 !== undefined) {
          const rigEye0 = Math.hypot(hb0[0] - ha0[0], hb0[1] - ha0[1]);
          const l0 = Math.hypot(E0[0] - S0[0], E0[1] - S0[1]);
          const l1 = Math.hypot(W0[0] - E0[0], W0[1] - E0[1]);
          if (rigEye0 > 1e-6) {
            if (l0 / rigEye0 > 3.5) return drawn !== undefined && isRaised(drawn);
            const H0: Pt = [(ha0[0] + hb0[0]) / 2, (ha0[1] + hb0[1]) / 2];
            const k0 = pictureAngle(p0, p1) / DEG;
            const k1 = pictureAngle(p1, p2) / DEG;
            const Wx = S0[0] + l0 * Math.cos(k0) + l1 * Math.cos(k1);
            const Wy = S0[1] + l0 * Math.sin(k0) + l1 * Math.sin(k1);
            return (
              Math.hypot(Wx - H0[0], Wy - H0[1]) <= RAISED_WRIST_EYES * rigEye0 ||
              (Math.abs(Wy - H0[1]) <= RAISED_WRIST_EYES * rigEye0 && Math.hypot(Wx - S0[0], Wy - S0[1]) <= RAISED_WRIST_EYES * rigEye0)
            );
          }
        }
      }
      return drawn !== undefined && isRaised(drawn);
    };
    for (const s of sw.switches) {
      const set = map.alternates.find((a) => a.name === s.set)!;
      const art: ArtRange[] = [];
      for (const cn of s.chains) {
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
          if (set.support !== undefined && c.bones.length >= 2) {
            const t0 = targets.get(c.bones[0]!)!;
            const t1 = targets.get(c.bones[1]!)!;
            for (let i = s.frames[0]; i <= s.frames[1]; i++) {
              const pair = solveSupportActiveFrame(set, c, i);
              if (pair !== null) {
                t0[i] = pair[0];
                t1[i] = pair[1];
              }
            }
          } else {
            const p0 = set.pose[c.joints[0]!];
            const p1 = set.pose[c.joints[1]!];
            if (p0 !== undefined && p1 !== undefined) {
              const key0 = pictureAngle(p0, p1);
              const t0 = targets.get(c.bones[0]!)!;
              for (let i = s.frames[0]; i <= s.frames[1]; i++) {
                const diff = Math.max(-3, Math.min(3, wrap(t0[i]! - key0)));
                t0[i] = wrap(drawn + diff);
              }
            }
          }
        }
        if (up && low) {
          p.add('PLACE_BOTH', `set "${set.name}" chain "${c.name}": --raised-by-head places its wrist against the head (bone "${c.bones[0]}" drawn at ${drawn}°, raised), and "place": "by-hip" against the hip (its key skeleton's wrist within one hip width of the mid-hip); a wrist is placed against one — drop "place" from the set or the flag`);
          continue;
        }
        const anchor = up ? headOk : low ? hipsOk : null;
        if (anchor === null) continue;
        const ra = series.get(anchor.joints[0])!;
        const rb = series.get(anchor.joints[1])!;
        const refCentre = (i: number): Pt => [(ra[i]![0] + rb[i]![0]) / 2, (ra[i]![1] + rb[i]![1]) / 2];
        const anchorBones = new Set([...anchor.points.flatMap((x) => pointParts(x).map(partBone))]);
        const label = up ? `--raised-by-head: set "${set.name}" draws chain "${c.name}" raised (bone "${c.bones[0]}" at ${drawn}°)` : `"place": "by-hip": set "${set.name}" places chain "${c.name}"'s wrist against the hip`;
        const CHAIN = up ? 'RAISED_CHAIN' : 'PLACE_CHAIN';
        if (c.bones.length !== 2) {
          p.add(CHAIN, `${label}, and the chain has ${c.bones.length} bone(s); the wrist is placed by a two-bone solve, so it must have two (upper arm, forearm)`);
          continue;
        }
        if (c.reach || c.aim.some((x) => x.includes('>'))) {
          p.add(CHAIN, `${label}, and it aims ${JSON.stringify(c.aim)}${c.reach ? ' with "reach"' : ''}; the solve turns each bone about its own origin toward the next point, so each must aim "x" or at one point`);
          continue;
        }
        const [b0, b1] = c.bones as [string, string];
        const moved = [...anchorBones].filter((h) => h === b0 || h === b1 || descends(rest, h, b0));
        if (moved.length > 0) {
          p.add(CHAIN, up ? `${label}, and the head's eye point ${moved.map((h) => `"${h}"`).join(', ')} turns with it; the wrist cannot be placed against a head the arm moves` : `${label}, and the hip point ${moved.map((h) => `"${h}"`).join(', ')} turns with it; the wrist cannot be placed against a hip the arm moves`);
          continue;
        }
        const wristSpec = c.aim[1] === 'x' ? `${b1}:tip` : c.aim[1]!;
        if (c.aim[1] === 'x' && !(rest.get(b1)!.length > 1e-9)) {
          p.add(CHAIN, `${label}, and its last bone "${b1}" aims "x" with no length; its wrist (the tip) is its origin, so there is nothing to place`);
          continue;
        }
        const wristOf = (i: number): Pt => posedPoint(wristSpec, i);
        const refWrist = series.get(c.joints[2]!)!;
        // The unit, each side's median over the span (HQ's ruling).
        const span: number[] = [];
        for (let i = s.frames[0]; i <= s.frames[1]; i++) span.push(i);
        const refEye = median(span.map((i) => Math.hypot(rb[i]![0] - ra[i]![0], rb[i]![1] - ra[i]![1])));
        const rigEye = median(span.map((i) => pairOn(anchor, i).dist));
        if (!(refEye > 1e-9) || !(rigEye > 1e-9)) {
          if (up) p.add('RAISED_EYES', `${label}: over frames ${s.frames[0]}–${s.frames[1]} the median eye distance is ${refEye > 1e-9 ? `${rigEye} units on the rig (points "${anchor.points[0]}", "${anchor.points[1]}")` : `${refEye}px in the reference (${anchor.joints[0]}, ${anchor.joints[1]})`}; an eye distance of 0 is no unit`);
          else p.add('PLACE_HIPS', `${label}: over frames ${s.frames[0]}–${s.frames[1]} the median hip width is ${refEye > 1e-9 ? `${rigEye} units on the rig (points "${anchor.points[0]}", "${anchor.points[1]}")` : `${refEye}px in the reference (${anchor.joints[0]}, ${anchor.joints[1]})`}; a hip width of 0 is no unit`);
          continue;
        }
        // The rig's own lengths, and each bone's aim against the vector it carries, at setup.
        const S0 = rigPoint(rest, b0)!;
        const E0 = rigPoint(rest, b1)!;
        const W0 = rigPoint(rest, wristSpec)!;
        const l0 = Math.hypot(E0[0] - S0[0], E0[1] - S0[1]);
        const l1 = Math.hypot(W0[0] - E0[0], W0[1] - E0[1]);
        const d0 = wrap(Math.atan2(E0[1] - S0[1], E0[0] - S0[0]) * DEG - restOf.get(b0)!);
        const d1 = wrap(Math.atan2(W0[1] - E0[1], W0[0] - E0[0]) * DEG - restOf.get(b1)!);
        const t0 = targets.get(b0)!;
        const t1 = targets.get(b1)!;
        const turn0 = set.turn[b0];
        const turn1 = set.turn[b1];
        const job: (typeof raisedJobs)[number] = { anchor, sw: s, chain: c, wrist: wristOf, before: [], reference: [], placed: [], refEye, rigEye, short: [], upperHeld: [], l0, l1, farthest: 0 };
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
          const h = pairOn(anchor, i);
          const rc = refCentre(i);
          // The reference's wrist from its head centre, in its eye distances, y turned up.
          const ref: Pt = [(refWrist[i]![0] - rc[0]) / refEye, -(refWrist[i]![1] - rc[1]) / refEye];
          const w = wristOf(i);
          job.reference.push(ref);
          job.before.push([(w[0] - h.centre[0]) / rigEye, (w[1] - h.centre[1]) / rigEye]);
          const shoulder = posedOrigin(b0, i);
          if (isHeadAnchored) {
            const ha = solveHeadAnchorFrame(set, c, i);
            if (ha !== null) {
              job.farthest = Math.max(job.farthest, Math.hypot(ha.targetTip[0] - shoulder[0], ha.targetTip[1] - shoulder[1]));
              job.placed.push([(ha.placedTip[0] - h.centre[0]) / rigEye, (ha.placedTip[1] - h.centre[1]) / rigEye]);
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
          let solveTarget: Pt = target;
          if (up && l0 / rigEye <= 3.5 && (turn0 !== undefined || turn1 !== undefined)) {
            const side0: 1 | -1 = wrap(t1[i]! + d1 - (t0[i]! + d0)) >= 0 ? 1 : -1;
            const place0 = reachLimit(h.centre, solveTarget, shoulder, l0, l1);
            const sol0 = twoBone(shoulder, place0.point, l0, l1, side0);
            if (sol0.upper !== null) {
              let a0Cl = wrap(sol0.upper - d0);
              let a1Cl = wrap(sol0.fore - d1);
              if (turn0 !== undefined && set.drawn[b0] !== undefined) {
                const tt0 = wrap(a0Cl - set.drawn[b0]!);
                let cl0 = Math.min(Math.max(tt0, turn0[0]), turn0[1]);
                if (Math.abs(cl0 - tt0) > RANGE_SLACK) {
                  const sign0: 1 | -1 = cl0 < tt0 ? 1 : -1;
                  if (place0.how === 'in' && prevUpperClampSign !== 0 && sign0 !== prevUpperClampSign) {
                    cl0 = prevUpperClampSign > 0 ? turn0[1] : turn0[0];
                  }
                  a0Cl = wrap(set.drawn[b0]! + cl0);
                  const r0Cl = (a0Cl + d0) / DEG;
                  const ECl: Pt = [shoulder[0] + l0 * Math.cos(r0Cl), shoulder[1] + l0 * Math.sin(r0Cl)];
                  a1Cl = wrap(Math.atan2(place0.point[1] - ECl[1], place0.point[0] - ECl[0]) * DEG - d1);
                }
              }
              if (turn1 !== undefined && set.drawn[b1] !== undefined) {
                const asked1 = wrap(a1Cl - set.drawn[b1]!);
                if (overflow(asked1, turn1) > RANGE_SLACK) {
                  a1Cl = wrap(set.drawn[b1]! + Math.min(Math.max(asked1, turn1[0]), turn1[1]));
                }
              }
              const r0Cl = (a0Cl + d0) / DEG;
              const r1Cl = (a1Cl + d1) / DEG;
              const WCl: Pt = [shoulder[0] + l0 * Math.cos(r0Cl) + l1 * Math.cos(r1Cl), shoulder[1] + l0 * Math.sin(r0Cl) + l1 * Math.sin(r1Cl)];
              const miss0 = Math.hypot(place0.point[0] - WCl[0], place0.point[1] - WCl[1]) / rigEye;
              if (miss0 > 0.86) {
                const k = (0.86 * rigEye) / Math.hypot(place0.point[0] - WCl[0], place0.point[1] - WCl[1]);
                solveTarget = [WCl[0] + (place0.point[0] - WCl[0]) * k, WCl[1] + (place0.point[1] - WCl[1]) * k];
              }
            }
          }
          job.farthest = Math.max(job.farthest, Math.hypot(solveTarget[0] - shoulder[0], solveTarget[1] - shoulder[1]));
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
      if (set.symmetric === true) {
        for (let i = s.frames[0]; i <= s.frames[1]; i++) {
          const sym = solveSymmetricFrame(set, i);
          if (sym === null) continue;
          const k = i - s.frames[0];
          for (const job of raisedJobs) {
            if (job.sw !== s) continue;
            const w = job.chain.name === sym.cR.name ? sym.wR : job.chain.name === sym.cL.name ? sym.wL : null;
            if (w !== null && k >= 0 && k < job.placed.length) {
              job.placed[k] = [(w[0] - sym.hc[0]) / job.rigEye, (w[1] - sym.hc[1]) / job.rigEye];
              job.upperHeld = [];
              job.short = [];
            }
          }
        }
      }
      art.sort((x, y) => x.frames[0] - y.frames[0]);
      if (art.length > 0) raisedArt.push({ sw: s, entries: art });
    }
  }
  // #188 / #191: Even without --raised-by-head, apply symmetric normalisation, support-arm anchoring, and head-anchored IK on each switch's span.
  for (const s of sw.switches) {
    const set = map.alternates.find((a) => a.name === s.set)!;
    if (set.symmetric === true && headOk === null && hipsOk === null) {
      for (let i = s.frames[0]; i <= s.frames[1]; i++) solveSymmetricFrame(set, i);
    }
    if (set.anchor !== undefined && headOk === null && hipsOk === null && HEAD_ANCHOR_FRAME !== 'off') {
      for (const cn of set.anchor) {
        if (!s.chains.includes(cn)) continue;
        const c = map.chains.find((x) => x.name === cn);
        if (!c || c.bones.length < 2) continue;
        const t0 = targets.get(c.bones[0]!)!;
        const t1 = targets.get(c.bones[1]!)!;
        for (let i = s.frames[0]; i <= s.frames[1]; i++) {
          const ha = solveHeadAnchorFrame(set, c, i);
          if (ha !== null) {
            t0[i] = ha.a0;
            t1[i] = ha.a1;
          }
        }
      }
    }
    if (set.support !== undefined) {
      for (const cn of s.chains) {
        const c = map.chains.find((x) => x.name === cn)!;
        if (set.support.includes(c.name)) {
          for (let i = s.frames[0]; i <= s.frames[1]; i++) solveSupportChainFrame(set, c, i);
        } else if (headOk === null && hipsOk === null && c.bones.length >= 2) {
          const t0 = targets.get(c.bones[0]!)!;
          const t1 = targets.get(c.bones[1]!)!;
          for (let i = s.frames[0]; i <= s.frames[1]; i++) {
            const pair = solveSupportActiveFrame(set, c, i);
            if (pair !== null) {
              t0[i] = pair[0];
              t1[i] = pair[1];
            }
          }
        }
      }
    }
  }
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
  // Where each raised wrist lands as keyed: after the solve and the set's `turn`.
  for (const job of raisedJobs) {
    const after: Pt[] = [];
    for (let i = job.sw.frames[0]; i <= job.sw.frames[1]; i++) {
      const a = posedPoint(job.anchor.points[0], i);
      const b = posedPoint(job.anchor.points[1], i);
      const w = job.wrist(i);
      after.push([(w[0] - (a[0] + b[0]) / 2) / job.rigEye, (w[1] - (a[1] + b[1]) / 2) / job.rigEye]);
    }
    const worst = (rig: readonly Pt[]): Pt => [Math.max(...rig.map((v, k) => Math.abs(v[0] - job.reference[k]![0]))), Math.max(...rig.map((v, k) => Math.abs(v[1] - job.reference[k]![1])))].map(r6) as Pt;
    const round = (vs: readonly Pt[]): Pt[] => vs.map((v) => [r6(v[0]), r6(v[1])]);
    const short: ReachShort[] = [];
    for (let k = 0; k < job.short.length;) {
      let m = k;
      while (m + 1 < job.short.length && job.short[m + 1]!.i === job.short[m]!.i + 1 && job.short[m + 1]!.how === job.short[k]!.how) m++;
      const fs = job.short.slice(k, m + 1).map((x) => x.shortfall);
      short.push({ frames: [job.short[k]!.i, job.short[m]!.i], how: job.short[k]!.how, shortfall: { max: r6(Math.max(...fs)), median: r6(median(fs)) } });
      k = m + 1;
    }
    const unit = { rig: r6(job.rigEye), reference: r6(job.refEye) };
    const entry = {
      set: job.sw.set,
      chain: job.chain.name,
      frames: job.sw.frames,
      seconds: secondsOf(job.sw.frames),
      reference: round(job.reference),
      placed: round(job.placed),
      before: round(job.before),
      after: round(after),
      worst: { before: worst(job.before), after: worst(after), placed: r6(Math.max(...after.map((v, k) => Math.hypot(v[0] - job.placed[k]![0], v[1] - job.placed[k]![1])))) },
      short,
      upperHeld: job.upperHeld,
      ...(job.saturated !== undefined ? { saturated: job.saturated } : {}),
      reach: { min: r6(Math.abs(job.l0 - job.l1)), max: r6(job.l0 + job.l1), farthest: r6(job.farthest) },
    };
    // The unit sits after `seconds`, as the report has always written it.
    const { set, chain, frames, seconds, ...body } = entry;
    if (job.anchor.kind === 'head') raised.push({ set, chain, frames, seconds, eyes: unit, ...body });
    else byHip.push({ set, chain, frames, seconds, hips: unit, ...body });
  }
  return { raised, byHip, artRange };
}
