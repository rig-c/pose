import { screenToSpineDegrees } from '@rig-c/core/transform';

type Pt = [number, number];
const DEG = 180 / Math.PI;

/** Spine world degrees of a picture-space direction (y down). */
export function pictureAngle(from: Pt, to: Pt): number {
  return screenToSpineDegrees(Math.atan2(to[1] - from[1], to[0] - from[0]) * DEG);
}

// Match retarget.ts's (-180, 180] convention without importing the caller of switch.ts.
export function wrap(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}
