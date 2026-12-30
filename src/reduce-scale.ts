import { poseNoScale } from './legs.ts';
import { checkTrack, type ReducedKey, type ReduceRow, trackAt, r6, worstOf, fitTrack, keptFrames, samplesOf } from './reduce-fit.ts';

// ---------------------------------------------------------------------------
// scales, and bones keyed through a scaled parent (rig-c/pose#94)
// ---------------------------------------------------------------------------

/**
 * The tolerance a reduced `scalex` track is held to: half of the landing
 * check's scale tolerance (verify.ts `SCALE_TOLERANCE`, 1e-4 of the setup
 * length), so a reduced curve cannot fail the check it is re-run against.
 */
export const SCALE_REDUCE = 5e-5;

/**
 * One `scalex` track of a bone with no scaled bone above it, reduced: its world
 * x-axis length over setup is its own scale, so the error is the value's
 * distance from the scale asked.
 */
export function reduceScale(times: readonly number[], bone: string, asked: readonly number[], keep: ReadonlySet<number>, tolerance: number): { keys: ReducedKey[]; at: number[]; row: ReduceRow } {
  const n = times.length;
  if (asked.length !== n) throw new Error(`reduce: bone "${bone}" asks ${asked.length} scale(s) for ${n} frame(s)`);
  if (!Number.isFinite(tolerance) || tolerance <= 0) throw new Error(`reduce: tolerance is ${tolerance}, expected a finite positive number`);
  const samples = samplesOf(times);
  checkTrack(bone, 'scale', asked, n);
  const keys = fitTrack(times, samples, { targets: asked.map((v) => [v]), keep: keptFrames(keep, n, `bone "${bone}" scalex`), tolerance, error: (i, v) => Math.abs(v[0]! - asked[i]!), round: r6 });
  const at = trackAt(keys, samples, 1).map((v) => v[0]!);
  const worst = worstOf(at.map((_, i) => i), (i) => Math.abs(at[i]! - asked[i]!))!;
  return { keys, at, row: { bone, kind: 'scale', before: n, after: keys.length, worst: worst.worst, frame: worst.frame } };
}

/** A world 2×2: columns (a, c) — the x axis — and (b, d) — the y axis (legs.ts `M2`). */
export type M2 = [number, number, number, number];
const DEG = 180 / Math.PI;
const mul = (p: M2, q: M2): M2 => [p[0] * q[0] + p[1] * q[2], p[0] * q[1] + p[1] * q[3], p[2] * q[0] + p[3] * q[2], p[2] * q[1] + p[3] * q[3]];
const inv = (m: M2): M2 => {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || det === 0) throw new Error(`reduce: matrix [${m}] has determinant ${det}, expected a finite nonzero determinant`);
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
};
const apply = (m: M2, v: [number, number]): [number, number] => [m[0] * v[0] + m[1] * v[1], m[2] * v[0] + m[3] * v[1]];
const rot = (deg: number): M2 => {
  const r = deg / DEG;
  return [Math.cos(r), -Math.sin(r), Math.sin(r), Math.cos(r)];
};
const scaleX = (s: number): M2 => [s, 0, 0, 1];
/** A bone's setup local 2×2 in its parent's axes: inv(parent's setup world) · its setup world (legs.ts `posePath`'s L0). */
export const setupLocal = (parentWorld0: M2, world0: M2): M2 => mul(inv(parentWorld0), world0);
/** `p · q`. */
export const mulM2 = mul;
const IDENTITY: M2 = [1, 0, 0, 1];
export { IDENTITY as M2_IDENTITY };
export const wrap180 = (d: number): number => {
  const x = ((d + 180) % 360 + 360) % 360 - 180;
  return x === -180 ? 180 : x;
};

/**
 * A mapped bone under a scaled bone (legs.ts `posePath`: keyed through its
 * parent's posed matrix), reduced once the bones above it are. Its parent's
 * world 2×2 is posed from keys already reduced — a bone the key formula holds
 * for (`rigid`: R(turn) · its setup world · diag(scale, 1), its turn and scale
 * the reduced ones), or another bone of the same call given before it — times
 * the setup locals of the unmapped bones between (`via`).
 */
export interface UnderStep {
  wp0: M2;
  w0: M2;
  inherit?: 'noScale' | 'noScaleOrReflection';
}

export interface UnderBone {
  bone: string;
  parent: { rigid: { turn: readonly number[]; world0: M2; scale: readonly number[] }; via: M2; steps?: readonly UnderStep[] } | { under: string; via: M2; steps?: readonly UnderStep[] };
  /** Its setup local 2×2 in its parent's axes: inv(parent's setup world) · its setup world, by rig-c's setup. */
  local: M2;
  /** Its parent's and its own setup world 2×2 when `inherit` is `noScale` or `noScaleOrReflection` (#153). */
  wp0?: M2;
  w0?: M2;
  inherit?: 'noScale' | 'noScaleOrReflection';
  /** Its setup world x-axis length. */
  len0: number;
  /** The world angle its x axis is asked on every frame (degrees), and the scale of it asked (1: none). */
  target: readonly number[];
  asked: readonly number[];
  /** The dense rotate keys (unwrapped, as written). */
  dense: readonly number[];
  keep: ReadonlySet<number>;
  /** Its own world-aim tolerance in degrees, in place of the call's (rig-c/pose#283). */
  tolerance?: number;
}

/**
 * Each bone under a scaled bone, in the order given (parents first): its
 * rotate and scalex keys re-solved through its parent's reduced posed matrix
 * (the key that puts its x axis on the target, and the scale that gives it the
 * length asked), then reduced — the rotate with its error read as the world aim
 * it lands on through that matrix, the scale with its error read as the world
 * length over setup against the scale asked, on the rotate as reduced. Its
 * world error is its own fit error, as down a chain the key formula holds for.
 */
export function reduceUnderScale(times: readonly number[], bones: readonly UnderBone[], tolerance: number, scaleTolerance: number): { rotate: Map<string, ReducedKey[]>; scale: Map<string, ReducedKey[]>; rows: ReduceRow[] } {
  const n = times.length;
  if (!Number.isFinite(tolerance) || tolerance <= 0) throw new Error(`reduce: tolerance is ${tolerance}, expected a finite positive number`);
  const samples = samplesOf(times);
  if (!Number.isFinite(scaleTolerance) || scaleTolerance <= 0) throw new Error(`reduce: scale tolerance is ${scaleTolerance}, expected a finite positive number`);
  const world = new Map<string, M2[]>();
  const rotate = new Map<string, ReducedKey[]>();
  const scale = new Map<string, ReducedKey[]>();
  const rows: ReduceRow[] = [];
  const stepVia = (m: M2, via: M2, steps: readonly UnderStep[] | undefined): M2 => {
    if (steps === undefined || !steps.some((st) => st.inherit !== undefined)) return mul(m, via);
    let cur = m;
    for (const st of steps) cur = st.inherit !== undefined ? poseNoScale(cur, st.wp0, st.w0, st.inherit, 0, 1) : mul(cur, mul(inv(st.wp0), st.w0));
    return cur;
  };
  for (const b of bones) {
    if (!Number.isFinite(b.len0) || b.len0 <= 0) throw new Error(`reduce: bone "${b.bone}" setup length is ${b.len0}, expected a finite positive number`);
    if (world.has(b.bone)) throw new Error(`reduce: bone "${b.bone}" is given twice`);
    if (b.tolerance !== undefined && (!Number.isFinite(b.tolerance) || b.tolerance <= 0)) throw new Error(`reduce: bone "${b.bone}" tolerance is ${b.tolerance}, expected a finite positive number`);
    for (const [what, xs] of [['target', b.target], ['asked', b.asked], ['dense', b.dense]] as const) {
      checkTrack(b.bone, what, xs, n);
    }
    const p = b.parent;
    let parent: M2[];
    if ('under' in p) {
      const above = world.get(p.under);
      if (above === undefined) throw new Error(`reduce: bone "${b.bone}" hangs from bone "${p.under}", which is not given before it`);
      parent = above.map((m) => stepVia(m, p.via, p.steps));
    } else {
      checkTrack(b.bone, 'parent turn', p.rigid.turn, n);
      checkTrack(b.bone, 'parent scale', p.rigid.scale, n);
      parent = Array.from({ length: n }, (_, i) => stepVia(mul(mul(rot(p.rigid.turn[i]!), p.rigid.world0), scaleX(p.rigid.scale[i]!)), p.via, p.steps));
    }
    const l0: [number, number] = [b.local[0], b.local[2]];
    const a0 = Math.atan2(l0[1], l0[0]) * DEG;
    /** The x axis's world vector through the parent on frame i, at rotate key k, before its own scale. */
    const axis = (i: number, k: number) => apply(parent[i]!, apply(rot(k), l0));
    // The dense keys re-solved through the reduced parent (posePath's solve).
    const solved = b.target.map((t, i) => {
      const v = apply(inv(parent[i]!), [b.asked[i]! * b.len0 * Math.cos(t / DEG), b.asked[i]! * b.len0 * Math.sin(t / DEG)]);
      const k = Math.atan2(v[1], v[0]) * DEG - a0;
      return b.dense[i]! + wrap180(k - b.dense[i]!);
    });
    const aimError = (i: number, k: number) => {
      const w = axis(i, k);
      return Math.abs(wrap180(Math.atan2(w[1], w[0]) * DEG - b.target[i]!));
    };
    const keep = keptFrames(b.keep, n, `bone "${b.bone}"`);
    const rk = fitTrack(times, samples, { targets: solved.map((k) => [k]), keep, tolerance: b.tolerance ?? tolerance, error: (i, v) => aimError(i, v[0]!) });
    const kAt = trackAt(rk, samples, 1).map((v) => v[0]!);
    const ae = worstOf(kAt.map((_, i) => i), (i) => aimError(i, kAt[i]!))!;
    rows.push({ bone: b.bone, kind: 'angle', before: n, after: rk.length, worst: ae.worst, frame: ae.frame });
    // The scale that gives it the length asked on the rotate as reduced (#153: under noScale, parent scale is normalised to 1).
    const noScale = b.inherit;
    const reach = noScale !== undefined ? kAt.map(() => 1) : kAt.map((k, i) => Math.hypot(...axis(i, k)) / b.len0);
    const sk = fitTrack(times, samples, { targets: reach.map((r, i) => [b.asked[i]! / r]), keep, tolerance: scaleTolerance, error: (i, v) => Math.abs(v[0]! * reach[i]! - b.asked[i]!), round: r6 });
    const sAt = trackAt(sk, samples, 1).map((v) => v[0]!);
    const se = worstOf(sAt.map((_, i) => i), (i) => Math.abs(sAt[i]! * reach[i]! - b.asked[i]!))!;
    rows.push({ bone: b.bone, kind: 'scale', before: n, after: sk.length, worst: se.worst, frame: se.frame });
    world.set(b.bone, parent.map((m, i) => (noScale !== undefined ? poseNoScale(m, b.wp0!, b.w0!, noScale, kAt[i]!, sAt[i]!) : mul(mul(mul(m, rot(kAt[i]!)), b.local), scaleX(sAt[i]!)))));
    rotate.set(b.bone, rk);
    scale.set(b.bone, sk);
  }
  return { rotate, scale, rows };
}
