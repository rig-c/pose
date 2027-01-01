import type { RestBone } from './map.ts';
import { DEG } from './retarget-geometry.ts';
import { nodProblem } from './retarget-nod-signal.ts';
import { r3 } from './retarget-readings.ts';
import type { HeadNodReading, MotionKey, Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';

/** Translate keys follow the detrended nod. World offsets for reaches use camera-corrected travel from frame zero. */
export function nodKeys(
  reading: HeadNodReading, refEN: readonly number[], nodScale: number, poseScale: readonly number[] | null,
  keyTimes: readonly number[], parent: RestBone | null, turnAbove: WorldPose['turnAbove'],
) {
  const { bone, clampedY, maxNod } = reading;
  const height = (i: number) => {
    if (poseScale === null) return refEN[i]!;
    const scale = poseScale[i]!;
    const y = refEN[i]! / scale;
    if (!Object.hasOwn(poseScale, i) || !Number.isFinite(scale) || scale <= 0 || !Number.isFinite(y)) {
      nodProblem(bone, `frame ${i} camera scale ${scale} gives height ${y}px, expected a positive finite scale and finite height`, 'POSE_SCALE');
    }
    return y;
  };
  const keys: MotionKey[] = [];
  const nod: Pt[] = [];
  const ref0 = height(0);
  for (let i = 0; i < clampedY.length; i++) {
    const wy = clampedY[i]!;
    const travel = (height(i) - ref0) * nodScale;
    if (!Number.isFinite(travel)) nodProblem(bone, `frame ${i} camera-corrected travel is ${travel}, expected a finite offset`, 'POSE_SCALE');
    const wy0 = Math.max(-maxNod, Math.min(maxNod, travel));
    let lx = 0;
    let ly = r3(wy);
    let awx = 0;
    let awy = r3(wy0);
    if (parent !== null) {
      const r = turnAbove(parent.name, i) / DEG;
      const pa = Math.cos(r) * parent.a - Math.sin(r) * parent.c;
      const pb = Math.cos(r) * parent.b - Math.sin(r) * parent.d;
      const pc = Math.sin(r) * parent.a + Math.cos(r) * parent.c;
      const pd = Math.sin(r) * parent.b + Math.cos(r) * parent.d;
      const det = pa * pd - pb * pc;
      if (det === 0 || !Number.isFinite(det)) {
        nodProblem(bone, `frame ${i} parent "${parent.name}" has determinant ${det}, expected a finite nonzero determinant`);
      }
      lx = r3((-pb * wy) / det);
      ly = r3((pa * wy) / det);
      const lx0 = r3((-pb * wy0) / det);
      const ly0 = r3((pa * wy0) / det);
      awx = pa * lx0 + pb * ly0;
      awy = pc * lx0 + pd * ly0;
    }
    if (![lx, ly, awx, awy].every(Number.isFinite)) {
      nodProblem(bone, `frame ${i} parent "${parent?.name ?? 'world'}" gives local [${lx}, ${ly}] and world [${awx}, ${awy}], expected finite offsets at key precision`);
    }
    keys.push({ t: keyTimes[i]!, v: [lx, ly] });
    nod.push([awx, awy]);
  }
  return { keys, nod };
}
