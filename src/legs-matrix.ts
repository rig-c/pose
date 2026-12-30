import type { M2, Pt } from './legs-model.ts';
import type { Rest } from './map.ts';
import { Refusal } from './problems.ts';

export const DEG = 180 / Math.PI;

export const mul = (p: M2, q: M2): M2 => [p[0] * q[0] + p[1] * q[2], p[0] * q[1] + p[1] * q[3], p[2] * q[0] + p[3] * q[2], p[2] * q[1] + p[3] * q[3]];

export const determinant = (m: M2): number => m[0] * m[3] - m[1] * m[2];

export const inv = (m: M2): M2 => {
  const det = determinant(m);
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det];
};

export const apply = (m: M2, v: Pt): Pt => [m[0] * v[0] + m[1] * v[1], m[2] * v[0] + m[3] * v[1]];

export const rot = (deg: number): M2 => {
  const r = deg / DEG;
  return [Math.cos(r), -Math.sin(r), Math.sin(r), Math.cos(r)];
};

export const scaleX = (s: number): M2 => [s, 0, 0, 1];

export const restMatrix = (rest: Rest, bone: string): M2 => {
  const b = rest.get(bone)!;
  return [b.a, b.b, b.c, b.d];
};

/**
 * How one mapped bone is posed on a frame: its world turn from setup (the
 * target less the rest angle), its target (the world angle of its aim), whether
 * its aim is its own x axis, and the scale asked of its x axis (1: none).
 */
export interface Posing {
  turn: number;
  target: number;
  aimX: boolean;
}

export interface PathPose {
  /** Each bone's posed origin, relative to the first bone's origin. */
  origin: Map<string, Pt>;
  /** Each bone's posed world 2×2. */
  m: Map<string, M2>;
  /** For a mapped bone under a scaled bone: the rotate key (degrees, wrapped) and the scalex key that land it. */
  solved: Map<string, { rotate: number; scale: number }>;
}

/**
 * World 2×2 of a `noScale` or `noScaleOrReflection` bone under `Wp` at rotate
 * key `k` (degrees) and scalex key `sk` (rig-c/pose#153), matching rig-c's
 * `modeMatrix` (`rigc/src/core/world.ts`): the bone's local x direction is
 * rotated by `k`, carried through `Wp` and normalised to unit length before its
 * setup local frame (`F0`) and `sk` are applied.
 */
export function poseNoScale(Wp: M2, Wp0: M2, W0: M2, inherit: 'noScale' | 'noScaleOrReflection', k: number, sk: number): M2 {
  const L0 = mul(inv(Wp0), W0);
  const l0: Pt = [L0[0], L0[2]];
  const len0 = Math.hypot(W0[0], W0[2]);
  const u0: Pt = [W0[0] / len0, W0[2] / len0];
  const flip0 = inherit === 'noScale' && Wp0[0] * Wp0[3] - Wp0[1] * Wp0[2] < 0 ? -1 : 1;
  const turned0: M2 = [u0[0], -u0[1] * flip0, u0[1], u0[0] * flip0];
  const F0 = mul(inv(turned0), W0);
  const u = apply(Wp, apply(rot(k), l0));
  const invLen = 1 / Math.sqrt(u[0] * u[0] + u[1] * u[1]);
  const ux = u[0] * invLen;
  const uy = u[1] * invLen;
  const flip = inherit === 'noScale' && Wp[0] * Wp[3] - Wp[1] * Wp[2] < 0 ? -1 : 1;
  const turned: M2 = [ux, -uy * flip, uy, ux * flip];
  return mul(mul(turned, F0), scaleX(sk));
}

/** Where `bone`'s x axis ends on a posed path: its origin plus its world x column times its length. */
export function tipOf(rest: Rest, pose: PathPose, bone: string): Pt {
  const o = pose.origin.get(bone)!;
  const w = pose.m.get(bone)!;
  const len = rest.get(bone)!.length;
  const tip: Pt = [o[0] + w[0] * len, o[1] + w[2] * len];
  if (!tip.every(Number.isFinite)) throw new Refusal([{ code: 'LEGS_MAP', text: `bone "${bone}" has tip [${tip}] at length ${len}; the leg path needs finite tip coordinates` }]);
  return tip;
}

/** The bones from `top` down to each of `ends` (inclusive), parents first; null when an end does not descend from top. */
export function pathFrom(rest: Rest, top: string, ends: readonly string[]): string[] | null {
  const set = new Set<string>([top]);
  for (const e of ends) {
    const up: string[] = [];
    let b: string | null = e;
    while (b !== null && b !== top) {
      up.push(b);
      b = rest.get(b)!.parent;
    }
    if (b === null) return null;
    for (const x of up) set.add(x);
  }
  const depth = (b: string): number => {
    let d = 0;
    for (let a = rest.get(b)!.parent; a !== null; a = rest.get(a)!.parent) d++;
    return d;
  };
  return [...set].sort((x, y) => depth(x) - depth(y) || (x < y ? -1 : x > y ? 1 : 0));
}

/** The root of `b`'s ancestry. */
export function rootOf(rest: Rest, b: string): string {
  let x = b;
  for (let p = rest.get(x)!.parent; p !== null; p = rest.get(x)!.parent) x = p;
  return x;
}
