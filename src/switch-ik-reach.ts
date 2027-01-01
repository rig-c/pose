import { Refusal } from './problems.ts';

export type P2 = [number, number];

/** Where a raised wrist is placed: the target itself, or the reach limit (rig-c/pose#62, HQ's ruling). */
export interface Placement {
  point: P2;
  /** `in`: the target is within reach. `far` / `near`: past l0 + l1, or nearer than |l0 − l1|, and placed on the ray from the head centre. `missed`: that ray never enters the reach; placed at the reach's point nearest the target. */
  how: 'in' | 'far' | 'near' | 'missed';
}

/**
 * The raised wrist's placement. The arm reaches the annulus about the shoulder
 * between |l0 − l1| and l0 + l1. A target inside it is kept. Otherwise the wrist
 * goes on the ray from the head centre through the target, at the point of
 * that ray inside the annulus nearest the target — the reach limit along the
 * head-relative direction. The ray can cross the annulus twice (out and back
 * through the inner disc, or through the whole ring): of the reachable stretches
 * the one nearest the target wins, a tie going to the point nearer the head. A
 * ray that never enters it (`missed`) gives the annulus point nearest the
 * target, on the line from the shoulder through it (toward the head centre when
 * the target is on the shoulder).
 */
export function reachLimit(centre: P2, target: P2, shoulder: P2, l0: number, l1: number): Placement {
  const refuse = (why: string): never => {
    throw new Refusal([{ code: 'PLACE_CHAIN', text: `wrist target (${target}) from centre (${centre}), shoulder (${shoulder}), link lengths ${l0}, ${l1}: ${why}` }]);
  };
  const rMin = Math.abs(l0 - l1);
  const rMax = l0 + l1;
  const eps = 1e-9 * Math.max(1, rMax);
  const tx = target[0] - shoulder[0];
  const ty = target[1] - shoulder[1];
  const cx = centre[0] - shoulder[0];
  const cy = centre[1] - shoulder[1];
  const vx = target[0] - centre[0];
  const vy = target[1] - centre[1];
  const dT = Math.hypot(tx, ty);
  const dC = Math.hypot(cx, cy);
  const L = Math.hypot(vx, vy);
  if (l0 <= 0 || l1 <= 0 || ![rMax, dT, dC, L].every(Number.isFinite)) {
    refuse('required positive links and finite reach, distances and ray length');
  }
  if (dT >= rMin - eps && dT <= rMax + eps) return { point: target, how: 'in' };
  const how = dT > rMax ? 'far' : 'near';
  const r = how === 'far' ? rMax : rMin;
  const place = (x: number, y: number, kind: Placement['how']): Placement => {
    const point: P2 = [shoulder[0] + x, shoulder[1] + y];
    const distance = Math.hypot(point[0] - shoulder[0], point[1] - shoulder[1]);
    if (!Number.isFinite(distance) || Math.abs(distance - r) > eps) refuse(`placed (${point}) at distance ${distance}, required finite radius ${r}`);
    return { point, how: kind };
  };
  if (L > 1e-9) {
    // From outside the annulus the nearest reachable point is a crossing
    // of the outer circle. From inside the hole it is an inner crossing.
    // Project about the shoulder to avoid subtracting two large squares.
    const ux = vx / L;
    const uy = vy / L;
    const normal = dC < dT ? cy * ux - cx * uy : ty * ux - tx * uy;
    const start = cx * ux + cy * uy;
    const aim = tx * ux + ty * uy;
    if (Math.abs(normal) <= r) {
      const q = normal / r;
      const root = r * Math.sqrt((1 - q) * (1 + q));
      // Both endpoints belong to the ring, including the ray origin.
      // On a tie choose the smaller coordinate, nearer the centre.
      if (root >= start) {
        // For a positive aim the distance advantage of +root is
        // 2 * min(root, aim). Compare before subtracting large distances.
        const along = -root >= start && Math.min(root, aim) <= 1e-9 / 2 ? -root : root;
        return place(along * ux - normal * uy, along * uy + normal * ux, how);
      }
    }
  }
  const useTarget = dT > 1e-9;
  const k = useTarget ? dT : dC;
  if (k === 0) refuse('no direction from the shoulder to the target or centre for the reach limit');
  return place(((useTarget ? tx : cx) / k) * r, ((useTarget ? ty : cy) / k) * r, 'missed');
}
