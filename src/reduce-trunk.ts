import { type ReducedKey, type ReduceBone, type Reduced, checkTrack, worstOf, samplesOf } from './reduce-fit.ts';
import { type TrackBasis, buildBasis, evalTrack1D, optimizeBasis, solveLimbPreservingJitter } from './reduce-trunk-basis.ts';

/**
 * Smooths the reduced trunk and head rotate tracks within the stated world-aim
 * tolerance (#116): fitTrack's per-span least-squares handles leave C0 slope
 * breaks at knots pinned to the raw frame values, which across a parent→child
 * trunk chain (`chest` → `head`) can amplify local second-difference jitter
 * above the sequence's own. Optimizing knot values and handle y-coordinates
 * jointly within the ±tolerance world-aim tube removes those C0 breaks while
 * keeping any limb chains hanging from the trunk within 0.04 of their landing
 * and jitter. The tube's bounds are a penalty, not a constraint: a root whose
 * smoothing leaves any bone it manages past that bone's own tolerance keeps its
 * fitted keys instead, recorded in `out.unsmoothed` (rig-c/pose#320).
 */
export function smoothTrunk(
  times: readonly number[],
  bones: readonly ReduceBone[],
  tolerance: number,
  out: Reduced,
  trunkBones: ReadonlySet<string>,
): void {
  const n = times.length;
  if (n < 4 || trunkBones.size === 0) return;
  const samples = samplesOf(times);
  // A NaN residual would pass the final worst > tolerance comparison.
  for (const b of bones) checkTrack(b.bone, 'dense', b.dense, n);
  const byName = new Map(bones.map((b) => [b.bone, b]));
  /** rig-c/pose#283: a bone's own tolerance (its chain's under a per-chain --reduce), else the call's. */
  const tolOf = (b: string): number => byName.get(b)?.tolerance ?? tolerance;
  const roots = [...trunkBones].filter((b) => {
    const info = byName.get(b);
    return info !== undefined && (info.above === null || !trunkBones.has(info.above));
  });

  for (const root of roots) {
    const rootKeys = out.rotate.get(root);
    if (rootKeys === undefined || rootKeys.length <= 2) continue;
    const headBones = [...trunkBones].filter((b) => byName.get(b)?.above === root && (out.rotate.get(b)?.length ?? 0) > 2);
    if (headBones.length === 0) continue;
    const arm0Bones = bones.filter((b) => !trunkBones.has(b.bone) && b.above === root && (out.rotate.get(b.bone)?.length ?? 0) > 2).map((b) => b.bone);
    const arm0Set = new Set(arm0Bones);
    const arm1Bones = bones.filter((b) => !trunkBones.has(b.bone) && b.above !== null && arm0Set.has(b.above) && (out.rotate.get(b.bone)?.length ?? 0) > 2).map((b) => b.bone);
    const allManaged = [root, ...headBones, ...arm0Bones, ...arm1Bones];

    const basisOf = new Map<string, TrackBasis>();
    const yOldOf = new Map<string, number[]>();
    for (const b of allManaged) {
      const k = out.rotate.get(b)!;
      basisOf.set(b, buildBasis(k, samples));
      yOldOf.set(b, evalTrack1D(k, samples));
    }

    const rootInfo = byName.get(root)!;
    const eAboveRoot = rootInfo.above === null ? new Array<number>(n).fill(0) : out.errors.get(rootInfo.above)!;
    const targetRoot = rootInfo.dense.map((d, i) => d - eAboveRoot[i]!);
    const yRootOld = yOldOf.get(root)!;

    // #283: each bone's own tolerance (its chain's under a per-chain --reduce; the call's otherwise).
    const rootInner = 0.985 * tolOf(root);
    const rootLb = targetRoot.map((t) => t - rootInner);
    const rootUb = targetRoot.map((t) => t + rootInner);
    let smRoot = optimizeBasis(basisOf.get(root)!, rootLb, rootUb);
    let eRoot = smRoot.y.map((v, i) => v - targetRoot[i]!);

    const smSub = new Map<string, { keys: ReducedKey[]; y: number[] }>();
    const eSub = new Map<string, number[]>();

    const tightenAround = (i: number, excess: number) => {
      for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) {
        const w = k === i ? 1.0 : 0.7;
        if (smRoot.y[k]! > yRootOld[k]!) rootUb[k] = Math.min(rootUb[k]!, Math.max(yRootOld[k]!, smRoot.y[k]! - excess * w));
        else rootLb[k] = Math.max(rootLb[k]!, Math.min(yRootOld[k]!, smRoot.y[k]! + excess * w));
      }
    };

    const solveChildren = () => {
      eSub.set(root, eRoot);
      for (const h of headBones) {
        const dH = byName.get(h)!.dense;
        const targetH = dH.map((d, i) => d - eRoot[i]!);
        const hInner = 0.985 * tolOf(h);
        const smH = optimizeBasis(basisOf.get(h)!, targetH.map((t) => t - hInner), targetH.map((t) => t + hInner));
        smSub.set(h, smH);
        eSub.set(h, smH.y.map((v, i) => v - targetH[i]!));
      }
      for (const b0 of arm0Bones) {
        const yOld = yOldOf.get(b0)!;
        const wOld = Math.max(...out.errors.get(b0)!.map(Math.abs));
        const cap = Math.min(0.98 * tolOf(b0), wOld + 0.035 * tolOf(b0));
        const targetB = byName.get(b0)!.dense.map((d, i) => d - eRoot[i]!);
        const smB = solveLimbPreservingJitter(basisOf.get(b0)!, yOld, targetB.map((t) => t - cap), targetB.map((t) => t + cap));
        smSub.set(b0, smB);
        eSub.set(b0, smB.y.map((v, i) => v - targetB[i]!));
      }
      for (const b1 of arm1Bones) {
        const up = byName.get(b1)!.above!;
        const eUp = eSub.get(up)!;
        const yOld = yOldOf.get(b1)!;
        const wOld = Math.max(...out.errors.get(b1)!.map(Math.abs));
        const cap = Math.min(0.98 * tolOf(b1), wOld + 0.035 * tolOf(b1));
        const targetB = byName.get(b1)!.dense.map((d, i) => d - eUp[i]!);
        const smB = solveLimbPreservingJitter(basisOf.get(b1)!, yOld, targetB.map((t) => t - cap), targetB.map((t) => t + cap));
        smSub.set(b1, smB);
        eSub.set(b1, smB.y.map((v, i) => v - targetB[i]!));
      }
    };

    for (let round = 0; round < 5; round++) {
      solveChildren();
      let anyTightened = false;
      for (let i = 0; i < n; i++) {
        for (const h of headBones) {
          const eh = eSub.get(h)![i]!;
          if (Math.abs(eh) > 0.99 * tolOf(h)) {
            tightenAround(i, Math.abs(eh) - 0.975 * tolOf(h));
            anyTightened = true;
          }
        }
        for (const b of [...arm0Bones, ...arm1Bones]) {
          const wOld = Math.max(...out.errors.get(b)!.map(Math.abs));
          const cap = Math.min(0.985 * tolOf(b), wOld + 0.04 * tolOf(b));
          const eb = eSub.get(b)![i]!;
          if (Math.abs(eb) > cap) {
            tightenAround(i, Math.abs(eb) - (cap - 0.01 * tolOf(b)));
            anyTightened = true;
          }
        }
      }
      if (!anyTightened) break;
      smRoot = optimizeBasis(basisOf.get(root)!, rootLb, rootUb);
      eRoot = smRoot.y.map((v, i) => v - targetRoot[i]!);
      if (round === 4) solveChildren();
    }

    const updateBone = (b: string, keys: ReducedKey[], e: number[]) => {
      out.rotate.set(b, keys);
      out.errors.set(b, e);
      const worst = worstOf(e.map((_, i) => i), (i) => Math.abs(e[i]!))!;
      const rowIdx = out.rows.findIndex((r) => r.kind === 'angle' && r.bone === b);
      if (rowIdx >= 0) {
        out.rows[rowIdx] = { bone: b, kind: 'angle', before: n, after: keys.length, worst: worst.worst, frame: worst.frame };
      }
    };

    // rig-c/pose#320: the smoothing is kept only within every managed bone's own tolerance; past it, the fitted keys
    // (within it by construction) stand, and the run says so.
    const past = allManaged.map((b) => {
      const e = b === root ? eRoot : eSub.get(b)!;
      return { b, worst: Math.max(...e.map(Math.abs)) };
    }).find((x) => x.worst > tolOf(x.b));
    if (past !== undefined) {
      (out.unsmoothed ??= []).push({ root, bone: past.b, worst: past.worst, tolerance: tolOf(past.b) });
      continue;
    }
    updateBone(root, smRoot.keys, eRoot);
    for (const b of [...headBones, ...arm0Bones, ...arm1Bones]) {
      updateBone(b, smSub.get(b)!.keys, eSub.get(b)!);
    }
  }
}
