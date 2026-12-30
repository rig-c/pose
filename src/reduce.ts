/**
 * The dense keys thinned to few keys with curves, within a stated tolerance
 * (rig-c/pose#32, `--reduce`): one key per pose frame on every mapped bone's
 * `rotate` track and on the hip's `translate`, in; the keys a curve needs to
 * stay within the tolerance on every frame, out.
 *
 * Pure: numbers in, keys out. The method was fixed on the issue before any
 * measurement. Keys sit on the pose's own frame times; between two kept keys a
 * span is linear when every frame inside is within the tolerance, else it
 * carries one raw Bézier `curve` whose handle times sit at the span's thirds and
 * whose handle values are a least-squares fit; a span still over the tolerance
 * takes a key at its worst frame and both halves are fitted again.
 *
 * Top-down along the tree. A child's `rotate` key adds to the turn of the
 * mapped bone above it, so the reduced above's error turns the child's world
 * aim too. A bone is fitted against its dense key minus the error its above
 * carries (`target = dense − e_above`), and its own residual against that
 * target is its world error: errors do not pile up down a chain. A knot's value
 * is the target's, not the dense key's.
 *
 * Scaled bones (rig-c/pose#94). A `scalex` track is thinned in value space
 * within `SCALE_REDUCE` (`reduceScale`). A bone under a scaled bone is not
 * keyed by the formula above but through its parent's posed matrix (legs.ts
 * `posePath`), so `reduceUnderScale` solves its keys again through its parent
 * as reduced and reads each error as the world aim, and the world length, it
 * lands on.
 *
 * Every error is read after the numbers are rounded as written and evaluated as
 * rig-c's poser evaluates them (`curveAt`): the curve is the poser's ten-piece
 * polyline, not the cubic. The poser is the judge — run.ts measures the landing
 * of the gated build against the dense targets with the tolerance added.
 */
import { checkTrack, type ReducedKey, type ReduceBone, type ReduceHip, type ReduceRow, type Reduced, trackAt, worstOf, fitTrack, keptFrames, samplesOf } from './reduce-fit.ts';

export { type ReducedKey, type ReduceBone, type ReduceHip, type ReduceRow, type Reduced, REDUCE_PIECES, bezierPolyline, curveAt, samplesOf } from './reduce-fit.ts';
export { smoothTrunk } from './reduce-trunk.ts';
export { SCALE_REDUCE, reduceScale, type M2, setupLocal, mulM2, type UnderStep, type UnderBone, reduceUnderScale, M2_IDENTITY } from './reduce-scale.ts';

/**
 * Every bone's rotate track (and the hip's translate) reduced within the
 * tolerance, top-down along `above`; the rows say each track's key counts and
 * its worst world error, measured on the reduced keys as the poser evaluates
 * them.
 */
export function reduceKeys(times: readonly number[], bones: readonly ReduceBone[], tolerance: number, hip: ReduceHip | null): Reduced {
  const n = times.length;
  if (n === 0) throw new Error('reduce: no frames to reduce');
  if (!(Number.isFinite(tolerance) && tolerance > 0)) throw new Error(`reduce: the tolerance is ${tolerance}°, not a positive number`);
  if (hip !== null && !(Number.isFinite(hip.tolerance) && hip.tolerance > 0)) throw new Error(`reduce: the hip's tolerance is ${hip.tolerance} units, not a positive number`);
  // The poser samples at the running sum of the frame steps (verify.ts `poseFrames`).
  const samples = samplesOf(times);

  const byName = new Map<string, ReduceBone>();
  for (const b of bones) {
    if (byName.has(b.bone)) throw new Error(`reduce: bone "${b.bone}" is given twice`);
    if (b.tolerance !== undefined && !(Number.isFinite(b.tolerance) && b.tolerance > 0)) throw new Error(`reduce: bone "${b.bone}"'s tolerance is ${b.tolerance}°, not a positive number`);
    if (b.dense.length !== n) throw new Error(`reduce: bone "${b.bone}" has ${b.dense.length} dense key(s) for ${n} frame(s)`);
    checkTrack(b.bone, 'dense', b.dense, n);
    byName.set(b.bone, b);
  }
  for (const b of bones) {
    if (b.above !== null && !byName.has(b.above)) throw new Error(`reduce: bone "${b.bone}" adds to bone "${b.above}", which is not among the bones reduced`);
  }

  // Top-down: a bone once its above is done, in the order given otherwise.
  const errors = new Map<string, number[]>();
  const rotate = new Map<string, ReducedKey[]>();
  const rowOf = new Map<string, ReduceRow>();
  const pending = [...bones];
  while (pending.length > 0) {
    const at = pending.findIndex((b) => b.above === null || errors.has(b.above));
    if (at < 0) throw new Error(`reduce: bones ${pending.map((b) => `"${b.bone}"`).join(', ')} each add to another of them — a loop, not a tree`);
    const b = pending.splice(at, 1)[0]!;
    const eAbove = b.above === null ? null : errors.get(b.above)!;
    const targets = b.dense.map((d, i) => [eAbove === null ? d : d - eAbove[i]!]);
    const keys = fitTrack(times, samples, {
      targets,
      keep: keptFrames(b.keep, n, `bone "${b.bone}"`),
      tolerance: b.tolerance ?? tolerance,
      error: (i, v) => Math.abs(v[0]! - targets[i]![0]!),
    });
    const e = trackAt(keys, samples, 1).map((v, i) => v[0]! - targets[i]![0]!);
    errors.set(b.bone, e);
    rotate.set(b.bone, keys);
    const worst = worstOf(e.map((_, i) => i), (i) => Math.abs(e[i]!))!;
    rowOf.set(b.bone, { bone: b.bone, kind: 'angle', before: n, after: keys.length, worst: worst.worst, frame: worst.frame });
  }
  const rows = bones.map((b) => rowOf.get(b.bone)!);
  const errorsOrdered = new Map(bones.map((b) => [b.bone, errors.get(b.bone)!]));
  const ordered = new Map(bones.map((b) => [b.bone, rotate.get(b.bone)!]));

  let hipKeys: ReducedKey[] | null = null;
  if (hip !== null) {
    if (hip.dense.length !== n) throw new Error(`reduce: hip "${hip.bone}" has ${hip.dense.length} dense key(s) for ${n} frame(s)`);
    for (const [i, xy] of hip.dense.entries()) {
      if (!Number.isFinite(xy?.[0]) || !Number.isFinite(xy?.[1])) throw new Error(`reduce: hip "${hip.bone}" frame ${i} is ${xy}, expected two finite coordinates`);
    }
    const [ma, mb, mc, md] = hip.parent ?? [1, 0, 0, 1];
    const world = (i: number, v: readonly number[]): number => {
      const dx = v[0]! - hip.dense[i]![0];
      const dy = v[1]! - hip.dense[i]![1];
      return Math.hypot(ma * dx + mb * dy, mc * dx + md * dy);
    };
    hipKeys = fitTrack(times, samples, { targets: hip.dense, keep: keptFrames(hip.keep, n, `hip "${hip.bone}"`), tolerance: hip.tolerance, error: world });
    const at = trackAt(hipKeys, samples, 2);
    const worst = worstOf(at.map((_, i) => i), (i) => world(i, at[i]!))!;
    rows.push({ bone: hip.bone, kind: 'origin', before: n, after: hipKeys.length, worst: worst.worst, frame: worst.frame });
  }
  return { rotate: ordered, hip: hipKeys, rows, errors: errorsOrdered };
}
