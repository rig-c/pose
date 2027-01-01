import type { CompiledDocument, RawBone } from '@rig-c/core/core';
import { isBody18, VIRTUAL, type Body18 } from '../src/joints.ts';
import type { Chain, JointMap, Rest } from '../src/map.ts';
import type { Joint } from '../src/pose.ts';
import { isObject, type Problems } from '../src/problems.ts';

export type Pt = [number, number];
export const GROUPS = ['torso/head', 'right arm', 'left arm', 'right leg', 'left leg'] as const;
export type Group = (typeof GROUPS)[number];

export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function pointOn(joints: Partial<Record<Body18, Joint>>, name: string, minScore: number): Pt | null {
  if (isBody18(name)) {
    const j = Object.hasOwn(joints, name) ? joints[name] : undefined;
    if (j === undefined || j.state === 'missing' || j.at === undefined) return null;
    if (j.score !== undefined && j.score < minScore) return null;
    return j.at;
  }
  const pair = Object.hasOwn(VIRTUAL, name) ? VIRTUAL[name] : undefined;
  if (pair === undefined) return null;
  const a = pointOn(joints, pair[0], minScore);
  const b = pointOn(joints, pair[1], minScore);
  return a === null || b === null ? null : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** A mapped bone's segment on the rig: its `length` (aim "x") or origin → aim distance. */
export function rigSegment(rest: Rest, bone: string, aim: string): number {
  const b = rest.get(bone)!;
  if (aim === 'x') return b.length;
  const a = rest.get(aim)!;
  return Math.hypot(a.worldX - b.worldX, a.worldY - b.worldY);
}

export function tipOf(bones: Map<string, RawBone>, rest: Rest, c: Chain): Pt {
  const k = c.bones.length - 1;
  const b = bones.get(c.bones[k]!)!;
  const aim = c.aim[k]!;
  if (aim !== 'x') {
    const a = bones.get(aim)!;
    return [a.worldX, a.worldY];
  }
  const len = rest.get(c.bones[k]!)!.length;
  return [b.worldX + b.a * len, b.worldY + b.c * len];
}

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length === 0 ? NaN : s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** A chain's body part, by the joint it ends in. */
export function groupOfChain(c: Chain): Group {
  const end = c.joints[c.joints.length - 1]!;
  if (end === 'r_wrist') return 'right arm';
  if (end === 'l_wrist') return 'left arm';
  if (end === 'r_ankle') return 'right leg';
  if (end === 'l_ankle') return 'left leg';
  return 'torso/head';
}

/**
 * A mesh's body parts: the limb chains whose bones (or bones below them) weight
 * its vertices; torso/head only when no limb chain does — the trunk anchors
 * every limb mesh at its root, so its weight there does not name a part.
 */
export function groupsOfMesh(doc: CompiledDocument, map: JointMap, rest: Rest, slot: string, attachment: string): Group[] {
  const owner = new Map<string, Group>();
  for (const c of map.chains) for (const b of c.bones) owner.set(b, groupOfChain(c));
  const groupOfBone = (bone: string): Group | null => {
    for (let b: string | null = bone; b !== null; b = rest.get(b)?.parent ?? null) {
      const g = owner.get(b);
      if (g !== undefined) return g;
    }
    return null;
  };
  const bones = new Set<string>();
  for (const skin of doc.skins) {
    const geo = skin.attachments[slot]?.[attachment]?.geometry;
    if (geo !== undefined && 'vertices' in geo && isObject(geo.vertices) && geo.vertices.weighted === true && Array.isArray(geo.vertices.bindings)) {
      for (const v of geo.vertices.bindings as unknown[]) if (Array.isArray(v)) for (const x of v) if (isObject(x) && typeof x.bone === 'string') bones.add(x.bone);
    }
  }
  if (bones.size === 0) {
    const s = doc.slots.find((q) => q.name === slot);
    if (s !== undefined) bones.add(s.bone);
  }
  const gs = new Set<Group>();
  for (const b of bones) {
    const g = groupOfBone(b);
    if (g !== null && g !== 'torso/head') gs.add(g);
  }
  if (gs.size === 0) gs.add('torso/head');
  return GROUPS.filter((g) => gs.has(g));
}

/** The lower median measured frame is the denominator for every depth ratio. */
export function referenceLength(lens: readonly number[], bone: string, problems: Problems) {
  const measured = lens.map((l, i) => [l, i] as const).filter(([l]) => !Number.isNaN(l))
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const ref = measured[(measured.length - 1) >> 1];
  if (ref !== undefined && Number.isFinite(ref[0]) && ref[0] > 0) return ref;
  const found = ref === undefined ? 'no measured frames' : `a median of ${ref[0]}px on frame ${ref[1]}`;
  problems.add('MOMENTS_DEPTH', `bone "${bone}" has ${found}; depth needs a finite positive median picture length`);
  return null;
}
