import { type Chain, partBone, pointParts, rigPoint } from './map.ts';
import { DEG, pictureAngle, r6 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { fillLeading, r3, wrap } from './retarget-readings.ts';
import { median } from './retarget-scale.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt, TorsoAnchor, MotionKey, Animation } from './retarget-types.ts';

export function poseWorld(input: RetargetInput, direct: DirectTargets) {
  const { rest, map, n, series, t, travel, scale, p, keyTimes } = input;
  const { targets, restOf, anchorOf } = direct;
  // Reaches: from the bone's posed origin at the pose's end point, anchored at
  // the translated bone. A reach above another is aimed first.
  const depth = (b: string): number => {
    let d = 0;
    for (let a = rest.get(b)!.parent; a !== null; a = rest.get(a)!.parent) d++;
    return d;
  };
  /** The world turn of `b`'s nearest mapped bone-or-ancestor, degrees, on frame i, by the targets as they stand. */
  const turnAbove = (b: string, i: number): number => {
    for (let a: string | null = b; a !== null; a = rest.get(a)!.parent) {
      const tg = targets.get(a);
      if (tg !== undefined) return tg[i]! - restOf.get(a)!;
    }
    return 0;
  };
  let headNodBone: string | null = null;
  let headNod: Pt[] | null = null;
  const setNod = (bone: string | null, offsets: Pt[] | null) => {
    headNodBone = bone;
    headNod = offsets;
  };

  /**
   * Where the poser will put `b`'s origin on frame i: forward from the
   * translated bone (moved by its travel) or the root (at setup), each rest
   * offset turned by the nearest mapped bone above — the key formula's own
   * assumption (unit scale, no shear), which the landing check holds to account.
   */
  const posedOrigin = (b: string, i: number): Pt => {
    const own = rest.get(b)!;
    if (t !== null && b === t.bone) return [own.worldX + (travel[i]?.[0] ?? 0), own.worldY + (travel[i]?.[1] ?? 0)];
    const nod = b === headNodBone ? (headNod?.[i] ?? [0, 0]) : [0, 0];
    if (own.parent === null) return [own.worldX + nod[0], own.worldY + nod[1]];
    const parent = own.parent;
    const po = posedOrigin(parent, i);
    const r = turnAbove(parent, i) / DEG;
    const ox = own.worldX - rest.get(parent)!.worldX;
    const oy = own.worldY - rest.get(parent)!.worldY;
    const at: Pt = [po[0] + Math.cos(r) * ox - Math.sin(r) * oy + nod[0], po[1] + Math.sin(r) * ox + Math.cos(r) * oy + nod[1]];
    if (anchorOf === null || b !== anchorOf.bone || anchorRaw) return at;
    const s = anchorShift(i, at, po, oy);
    return [at[0] + s[0], at[1] + s[1]];
  };
  /**
   * rig-c/pose#344: the world shift that holds the first spine bone over the pelvis: up and down, its origin where
   * the pelvis's travel alone puts it (the pelvis's turn taken out); sideways, the trunk's top point on `anchorPath`:
   * the drawn neck's sideways path about its mean, scaled by the pelvis's rig ÷ drawn sideways sway (`TorsoAnchor`).
   */
  let anchorRaw = false;
  let anchorX: number | null = null;
  let anchorFactor = 1;
  let anchorPath: number[] | null = null;
  const anchorShift = (i: number, at: Pt, po: Pt, oy: number): Pt => {
    const a = anchorOf!;
    if (anchorPath === null) {
      anchorRaw = true;
      const hipX = Array.from({ length: n }, (_, k) => posedOrigin(a.pelvis, k)[0] - rest.get(a.pelvis)!.worldX);
      anchorRaw = false;
      const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
      const sd = (xs: readonly number[]) => {
        const m = mean(xs);
        return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
      };
      const drawnHip = series.get(a.joints[0])!.map((p) => p[0]);
      const drawnNeck = series.get(a.joints[1])!.map((p) => p[0]);
      const sdHip = sd(drawnHip);
      anchorFactor = sdHip > 1e-6 ? sd(hipX) / sdHip : (scale?.factor ?? 1);
      anchorX = rigPoint(rest, a.point)![0] + mean(hipX);
      const m = mean(drawnNeck);
      anchorPath = drawnNeck.map((x) => anchorX! + (x - m) * anchorFactor);
    }
    anchorRaw = true;
    const top = posedPoint(a.point, i);
    anchorRaw = false;
    return [anchorPath[i]! - top[0], po[1] + oy - at[1]];
  };
  /** A rig point (a bone, `name:tip`, `a+b`) posed on frame i the same way. */
  const posedPoint = (spec: string, i: number): Pt => {
    let x = 0;
    let y = 0;
    const parts = pointParts(spec);
    for (const part of parts) {
      const name = partBone(part);
      const o = posedOrigin(name, i);
      const bone = rest.get(name)!;
      const l = part.endsWith(':tip') ? bone.length : 0;
      const r = turnAbove(name, i) / DEG;
      x += o[0] + l * (Math.cos(r) * bone.a - Math.sin(r) * bone.c);
      y += o[1] + l * (Math.sin(r) * bone.a + Math.cos(r) * bone.c);
    }
    return [x / parts.length, y / parts.length];
  };
  const reaches = map.chains.filter((c) => c.reach).sort((x, y) => depth(x.bones[0]!) - depth(y.bones[0]!));
  let aimReach: ((c: Chain) => void) | null = null;
  const reachAims = new Map<string, { aim: number[]; pair: number[]; length: number }>();
  /** #282: per reach chain, the distance from its bone's posed origin to the anchor's on each frame (the last aim's). */
  const reachGaps = new Map<string, number[]>();
  if (reaches.length > 0 && t !== null && scale !== null) {
    const s = scale.factor;
    const tb = rest.get(t.bone)!;
    aimReach = (c: Chain): void => {
      const b = c.bones[0]!;
      const anchor = series.get(c.joints[0]!)!;
      const end = series.get(c.joints[1]!)!;
      const angles: number[] = [];
      const gaps: number[] = [];
      for (let i = 0; i < n; i++) {
        const o = posedOrigin(b, i);
        gaps.push(Math.hypot(o[0] - (tb.worldX + travel[i]![0]), o[1] - (tb.worldY + travel[i]![1])));
        const tx = tb.worldX + travel[i]![0] + (end[i]![0] - anchor[i]![0]) * s;
        const ty = tb.worldY + travel[i]![1] - (end[i]![1] - anchor[i]![1]) * s;
        const d = Math.hypot(tx - o[0], ty - o[1]);
        angles.push(d > 1e-9 ? Math.atan2(ty - o[1], tx - o[0]) * DEG : (angles[i - 1] ?? NaN));
      }
      fillLeading(angles, () => p.add('POSE_SEGMENT_ZERO', `chain "${c.name}" — bone "${b}" reaches for ${c.joints[1]}, which the pose puts on the bone's posed origin on every frame; it has no direction`));
      targets.set(b, angles);
      reachGaps.set(c.name, gaps);
      // #236: the aim as reached, before its own range clamp, beside the pair's own angle (a reading).
      reachAims.set(c.name, { aim: [...angles], pair: Array.from({ length: n }, (_, i) => pictureAngle(anchor[i]!, end[i]!)), length: median(Array.from({ length: n }, (_, i) => Math.hypot(end[i]![0] - anchor[i]![0], end[i]![1] - anchor[i]![1]) * s)) });
    };
    for (const c of reaches) aimReach(c);
  }
  p.throwIfAny();

  const mappedAbove = (b: string): string | null => {
    for (let a = rest.get(b)!.parent; a !== null; a = rest.get(a)!.parent) if (targets.has(a)) return a;
    return null;
  };
  const turn = (bone: string, i: number) => targets.get(bone)![i]! - restOf.get(bone)!;

  // Use the same lazily measured anchor path for placement and the final keys.
  const keyTorso = (tracks: Animation['tracks']) => {
    // rig-c/pose#344: the first spine bone's counter — its rotate when it is not the trunk bone, and its translate.
    let anchor: TorsoAnchor | null = null;
    if (anchorOf !== null) {
      const a = anchorOf;
      if (a.bone !== a.trunk) {
        const above = mappedAbove(a.bone);
        let prev = 0;
        const keys: MotionKey[] = [];
        for (let i = 0; i < n; i++) {
          const raw = turn(a.bone, i) - (above === null ? 0 : turn(above, i));
          prev = i === 0 ? wrap(raw) : prev + wrap(raw - prev);
          keys.push({ t: keyTimes[i]!, v: [r3(prev)] });
        }
        tracks.push({ bone: a.bone, property: 'rotate', keys });
      }
      const pr = rest.get(a.pelvis)!;
      const det = pr.a * pr.d - pr.b * pr.c;
      const keys: MotionKey[] = [];
      const xs: number[] = [];
      for (let i = 0; i < n; i++) {
        const held = posedOrigin(a.bone, i);
        anchorRaw = true;
        const free = posedOrigin(a.bone, i);
        anchorRaw = false;
        const wx = held[0] - free[0];
        const wy = held[1] - free[1];
        xs.push(wx);
        // Into the pelvis's turned frame, then through its setup matrix: the translate is in the parent's local axes.
        const r = -turnAbove(a.pelvis, i) / DEG;
        const ux = Math.cos(r) * wx - Math.sin(r) * wy;
        const uy = Math.sin(r) * wx + Math.cos(r) * wy;
        keys.push({ t: keyTimes[i]!, v: [r3((pr.d * ux - pr.b * uy) / det), r3((-pr.c * ux + pr.a * uy) / det)] });
      }
      tracks.push({ bone: a.bone, property: 'translate', keys });
      anchor = { gait: 'walk', bone: a.bone, point: a.point, joint: a.joints[1], x: r3(anchorX!), factor: r6(anchorFactor), neck: r3(Math.max(...anchorPath!) - Math.min(...anchorPath!)), sway: r3(Math.max(...xs) - Math.min(...xs)) };
    }
    return anchor;
  };
  return { depth, turnAbove, posedOrigin, posedPoint, aimReach, reachAims, reachGaps, mappedAbove, turn, setNod, keyTorso };
}

export type WorldPose = ReturnType<typeof poseWorld>;
