import type { AlternateSet, Chain, JointMap } from './map.ts';
import { pictureAngle } from './retarget-geometry.ts';
import { HEAD_ANCHOR_FRAME, type GestureSolvers } from './retarget-gestures.ts';
import { wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Switch, Switches } from './switch.ts';

function placeActiveArm(
  set: AlternateSet, s: Switch, c: Chain, targets: DirectTargets['targets'],
  solveSupportActiveFrame: GestureSolvers['solveSupportActiveFrame'],
): void {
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

/** A raised drawing outside both placement rules follows support or its own key pose. */
export function placeRaisedArm(
  set: AlternateSet, s: Switch, c: Chain, drawn: number, targets: DirectTargets['targets'],
  solveSupportActiveFrame: GestureSolvers['solveSupportActiveFrame'],
): void {
  if (set.support !== undefined && c.bones.length >= 2) {
    placeActiveArm(set, s, c, targets, solveSupportActiveFrame);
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

export function placeSwitchGestures(
  map: JointMap, targets: DirectTargets['targets'], sw: Switches, solvers: GestureSolvers,
): void {
  const { headOk, hipsOk, solveHeadAnchorFrame, solveSupportActiveFrame, solveSupportChainFrame, solveSymmetricFrame } = solvers;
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
          placeActiveArm(set, s, c, targets, solveSupportActiveFrame);
        }
      }
    }
  }
}
