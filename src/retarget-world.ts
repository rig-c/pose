import { partBone, pointParts } from './map-points.ts';
import { DEG } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Animation, Pt } from './retarget-types.ts';
import { solveReaches } from './retarget-world-reach.ts';
import { torsoAnchor } from './retarget-world-torso.ts';

export function poseWorld(input: RetargetInput, direct: DirectTargets) {
  const { rest, t, travel } = input;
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
    if (torso === null || !torso.appliesTo(b)) return at;
    const s = torso.shift(i, at, po, oy);
    return [at[0] + s[0], at[1] + s[1]];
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
  const mappedAbove = (b: string): string | null => {
    for (let a = rest.get(b)!.parent; a !== null; a = rest.get(a)!.parent) if (targets.has(a)) return a;
    return null;
  };
  const turn = (bone: string, i: number) => targets.get(bone)![i]! - restOf.get(bone)!;

  const torso = anchorOf === null ? null : torsoAnchor(input, anchorOf, { posedOrigin, posedPoint, turnAbove, mappedAbove, turn });
  const { aimReach, reachAims, reachGaps } = solveReaches(input, targets, depth, posedOrigin);
  const keyTorso = (tracks: Animation['tracks']) => torso?.key(tracks) ?? null;
  return { depth, turnAbove, posedOrigin, posedPoint, aimReach, reachAims, reachGaps, mappedAbove, turn, setNod, keyTorso };
}

export type WorldPose = ReturnType<typeof poseWorld>;
