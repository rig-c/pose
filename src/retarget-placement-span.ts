import { type AlternateSet, type Chain, descends, partBone, pointParts, rigPoint } from './map.ts';
import { DEG, r6 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { type Anchor, wrap } from './retarget-readings.ts';
import { median } from './retarget-scale.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import type { WristJob } from './retarget-wrist-report.ts';
import type { Switch } from './switch.ts';

/** Validate the arm and measure its reference and rig units before changing its targets. */
export function prepareWristSpan(
  input: RetargetInput, direct: DirectTargets, posedPoint: WorldPose['posedPoint'],
  set: AlternateSet, s: Switch, c: Chain, anchor: Anchor, up: boolean, drawn: number | undefined,
) {
  const { rest, series, p } = input;
  const { targets, restOf } = direct;
  /** The anchor's two rig points posed on frame i: their midpoint and their distance apart. */
  const pairOn = (i: number): { centre: Pt; dist: number } => {
    const a = posedPoint(anchor.points[0], i);
    const b = posedPoint(anchor.points[1], i);
    return { centre: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist: Math.hypot(b[0] - a[0], b[1] - a[1]) };
  };
  const ra = series.get(anchor.joints[0])!;
  const rb = series.get(anchor.joints[1])!;
  const refCentre = (i: number): Pt => [(ra[i]![0] + rb[i]![0]) / 2, (ra[i]![1] + rb[i]![1]) / 2];
  const anchorBones = new Set([...anchor.points.flatMap((x) => pointParts(x).map(partBone))]);
  const label = up ? `--raised-by-head: set "${set.name}" draws chain "${c.name}" raised (bone "${c.bones[0]}" at ${drawn}°)` : `"place": "by-hip": set "${set.name}" places chain "${c.name}"'s wrist against the hip`;
  const CHAIN = up ? 'RAISED_CHAIN' : 'PLACE_CHAIN';
  if (c.bones.length !== 2) {
    p.add(CHAIN, `${label}, and the chain has ${c.bones.length} bone(s); the wrist is placed by a two-bone solve, so it must have two (upper arm, forearm)`);
    return null;
  }
  if (c.reach || c.aim.some((x) => x.includes('>'))) {
    p.add(CHAIN, `${label}, and it aims ${JSON.stringify(c.aim)}${c.reach ? ' with "reach"' : ''}; the solve turns each bone about its own origin toward the next point, so each must aim "x" or at one point`);
    return null;
  }
  const [b0, b1] = c.bones as [string, string];
  const moved = [...anchorBones].filter((h) => h === b0 || h === b1 || descends(rest, h, b0));
  if (moved.length > 0) {
    p.add(CHAIN, up ? `${label}, and the head's eye point ${moved.map((h) => `"${h}"`).join(', ')} turns with it; the wrist cannot be placed against a head the arm moves` : `${label}, and the hip point ${moved.map((h) => `"${h}"`).join(', ')} turns with it; the wrist cannot be placed against a hip the arm moves`);
    return null;
  }
  const wristSpec = c.aim[1] === 'x' ? `${b1}:tip` : c.aim[1]!;
  if (c.aim[1] === 'x' && !(rest.get(b1)!.length > 1e-9)) {
    p.add(CHAIN, `${label}, and its last bone "${b1}" aims "x" with no length; its wrist (the tip) is its origin, so there is nothing to place`);
    return null;
  }
  const wristOf = (i: number): Pt => posedPoint(wristSpec, i);
  const refWrist = series.get(c.joints[2]!)!;
  // The unit, each side's median over the span (HQ's ruling).
  const span: number[] = [];
  for (let i = s.frames[0]; i <= s.frames[1]; i++) span.push(i);
  const refEye = median(span.map((i) => Math.hypot(rb[i]![0] - ra[i]![0], rb[i]![1] - ra[i]![1])));
  const rigEye = median(span.map((i) => pairOn(i).dist));
  if (!Number.isFinite(r6(refEye)) || !Number.isFinite(r6(rigEye))) {
    p.add(up ? 'RAISED_EYES' : 'PLACE_HIPS', `${label}: over frames ${s.frames[0]}–${s.frames[1]} the median ${up ? 'eye distance' : 'hip width'} is ${refEye}px in the reference and ${rigEye} units on the rig; both must be finite at report precision`);
    return null;
  }
  if (!(refEye > 1e-9) || !(rigEye > 1e-9)) {
    if (up) p.add('RAISED_EYES', `${label}: over frames ${s.frames[0]}–${s.frames[1]} the median eye distance is ${refEye > 1e-9 ? `${rigEye} units on the rig (points "${anchor.points[0]}", "${anchor.points[1]}")` : `${refEye}px in the reference (${anchor.joints[0]}, ${anchor.joints[1]})`}; an eye distance of 0 is no unit`);
    else p.add('PLACE_HIPS', `${label}: over frames ${s.frames[0]}–${s.frames[1]} the median hip width is ${refEye > 1e-9 ? `${rigEye} units on the rig (points "${anchor.points[0]}", "${anchor.points[1]}")` : `${refEye}px in the reference (${anchor.joints[0]}, ${anchor.joints[1]})`}; a hip width of 0 is no unit`);
    return null;
  }
  // The rig's own lengths, and each bone's aim against the vector it carries, at setup.
  const S0 = rigPoint(rest, b0)!;
  const E0 = rigPoint(rest, b1)!;
  const W0 = rigPoint(rest, wristSpec)!;
  const l0 = Math.hypot(E0[0] - S0[0], E0[1] - S0[1]);
  const l1 = Math.hypot(W0[0] - E0[0], W0[1] - E0[1]);
  if (!(l0 > 0 && l1 > 0) || !Number.isFinite(r6(l0 + l1))) {
    p.add(CHAIN, `${label}: bones "${b0}" and "${b1}" have setup link lengths ${l0} and ${l1}; each must be positive and total reach must be finite at report precision`);
    return null;
  }
  const d0 = wrap(Math.atan2(E0[1] - S0[1], E0[0] - S0[0]) * DEG - restOf.get(b0)!);
  const d1 = wrap(Math.atan2(W0[1] - E0[1], W0[0] - E0[0]) * DEG - restOf.get(b1)!);
  const t0 = targets.get(b0)!;
  const t1 = targets.get(b1)!;
  const turn0 = set.turn[b0];
  const turn1 = set.turn[b1];
  const job: WristJob = { anchor, sw: s, chain: c, wrist: wristOf, before: [], reference: [], placed: [], refEye, rigEye, short: [], upperHeld: [], l0, l1, farthest: 0 };
  return {
    set, up, label, chainCode: CHAIN, job, span, pairOn, refCentre, refWrist, wristOf, refEye, rigEye,
    b0, b1, l0, l1, d0, d1, t0, t1, turn0, turn1,
  };
}

export type WristSpan = NonNullable<ReturnType<typeof prepareWristSpan>>;
