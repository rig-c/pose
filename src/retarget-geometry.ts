import { type Rest, aimAngle } from './map.ts';
import type { Pt } from './retarget-types.ts';
import { screenToSpineDegrees } from '@rig-c/core/transform';

export const DEG = 180 / Math.PI;

/** Spine world degrees of a picture-space direction (y down). */
export function pictureAngle(from: Pt, to: Pt): number {
  return screenToSpineDegrees(Math.atan2(to[1] - from[1], to[0] - from[0]) * DEG);
}

/** The rest angle of a mapped bone's aim, Spine world degrees, from rig-c's setup pose. */
export function restAngle(rest: Rest, bone: string, aim: string): number {
  return aimAngle(rest, new Map([...rest].map(([n, b]) => [n, b.length])), bone, aim);
}

/** A scale key: to 1e-6, so its rounding moves an ankle 500 units out by at most 0.00025. */
export const r6 = (v: number) => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};

export const dist2 = (a: Pt, b: Pt): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
