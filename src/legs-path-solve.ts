import type { Rest, RestBone } from './map.ts';
import type { M2, Pt } from './legs-model.ts';
import { apply, DEG, determinant, inv, mul, type Posing } from './legs-matrix.ts';

/** Carry the child's setup origin through the posed parent and recover its local axes. */
export function childFrame(rest: Rest, b: string, rb: RestBone, p: string, po: Pt, Wp: M2, Wp0: M2, W0: M2) {
  const rp = rest.get(p)!;
  const setupDet = determinant(Wp0);
  if (!Number.isFinite(setupDet) || setupDet === 0) return `bone "${b}" has setup parent "${p}" with determinant ${setupDet}; the leg path needs a finite, nonzero determinant`;
  const setupInverse = inv(Wp0);
  const local = apply(setupInverse, [rb.worldX - rp.worldX, rb.worldY - rp.worldY]);
  const o = apply(Wp, local);
  const at: Pt = [po[0] + o[0], po[1] + o[1]];
  if (!at.every(Number.isFinite)) return `bone "${b}" has posed origin [${at}]; the leg path needs finite coordinates`;
  return { at, L0: mul(setupInverse, W0) };
}

/** Solve the child's local keys through the already posed parent. */
export function solveLegKeys(b: string, p: string, pz: Posing, s: number, Wp: M2, W0: M2, L0: M2, noScale: boolean) {
  if (!pz.aimX) return `bone "${b}" is mapped under a scaled bone and aimed other than along its x axis; only an "x" aim is solved through a scaled parent`;
  const posedDet = determinant(Wp);
  if (!Number.isFinite(posedDet) || posedDet === 0) return `bone "${b}" has posed parent "${p}" with determinant ${posedDet}; the leg path needs a finite, nonzero determinant`;
  const len0 = Math.hypot(W0[0], W0[2]);
  const X: Pt = [s * len0 * Math.cos(pz.target / DEG), s * len0 * Math.sin(pz.target / DEG)];
  const v = apply(inv(Wp), X);
  const l0: Pt = [L0[0], L0[2]];
  const k = (Math.atan2(v[1], v[0]) - Math.atan2(l0[1], l0[0])) * DEG;
  // Under noScale / noScaleOrReflection (#153), rig-c normalises the direction carried through Wp to unit length, so the parent's scale is not inherited and the bone's own scalex is s directly.
  const sk = noScale ? s : Math.hypot(v[0], v[1]) / Math.hypot(l0[0], l0[1]);
  if (!Number.isFinite(k) || !Number.isFinite(sk)) return `bone "${b}" solves to rotate ${k}° and x scale ${sk} under "${p}"; the leg path needs finite keys`;
  return { rotate: k, scale: sk };
}
