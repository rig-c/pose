import { poseRawSetup, type CompiledDocument, type RawBone } from '@rig-c/core/core';
import { wrap } from './retarget-angles.ts';
import { rangeOf } from './verify-stats.ts';
import { boneAt, checkPoses, dense, refuse } from './verify-motion-checks.ts';

/**
 * How a scaled bone, or a bone under one, has its art distorted: the angle
 * between its world x and y axes less 90° (shear), and each world axis's length
 * against setup (a foot under a scaled shin is squashed along the shin). A
 * reading, not a gate: rig-c's `scalex` on a bone reaches every bone below it.
 */
export interface Shear {
  bone: string;
  /** Worst |angle(x, y) − 90°|, degrees, and its frame. */
  shear: number;
  frame: number;
  /** The world x and y axes' lengths over setup's: lowest and highest over the frames. */
  x: [number, number];
  y: [number, number];
}

export function measureShear(doc: CompiledDocument, posed: Array<Map<string, RawBone>>, scaled: Iterable<string>): Shear[] {
  const under = new Set(scaled);
  if (!under.size) return [];
  checkPoses(posed, 'SHEAR');
  dense(doc.bones, 'SHEAR setup bones');
  const names = new Set<string>();
  for (const b of doc.bones) {
    if (names.has(b.name)) refuse(`SHEAR setup repeats bone "${b.name}", expected a unique name`);
    if (b.parent != null) {
      if (!names.has(b.parent)) refuse(`SHEAR bone "${b.name}" needs parent "${b.parent}" earlier in setup`);
      if (under.has(b.parent)) under.add(b.name);
    }
    names.add(b.name);
  }
  for (const name of under) if (!names.has(name)) refuse(`SHEAR scaled bone "${name}" is missing from setup`);
  const setup = new Map(poseRawSetup(doc).bones.map((b) => [b.name, b]));
  const out: Shear[] = [];
  for (const b of doc.bones) {
    if (!under.has(b.name)) continue;
    const s0 = setup.get(b.name)!;
    const x0 = Math.hypot(s0.a, s0.c);
    const y0 = Math.hypot(s0.b, s0.d);
    if (!(x0 > 0 && y0 > 0 && Number.isFinite(x0) && Number.isFinite(y0))) {
      refuse(`SHEAR bone "${b.name}" has setup axes ${x0}, ${y0}, expected finite positive lengths`);
    }
    let shear = -1;
    let frame = 0;
    const xs: number[] = [];
    const ys: number[] = [];
    posed.forEach((bones, i) => {
      const o = boneAt(bones, b.name, i);
      const e = Math.abs(wrap((Math.atan2(o.d, o.b) - Math.atan2(o.c, o.a)) * (180 / Math.PI) - 90));
      if (e > shear) {
        shear = e;
        frame = i;
      }
      // A posed axis can collapse. Only the setup lengths divide the reading.
      const x = Math.hypot(o.a, o.c) / x0, y = Math.hypot(o.b, o.d) / y0;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(e)) {
        refuse(`SHEAR bone "${b.name}" frame ${i} has shear ${e} and axis ratios ${x}, ${y}, expected finite readings`);
      }
      xs.push(x);
      ys.push(y);
    });
    const rx = rangeOf(xs);
    const ry = rangeOf(ys);
    out.push({ bone: b.name, shear, frame, x: [rx.min, rx.max], y: [ry.min, ry.max] });
  }
  return out;
}
