import { wrap } from './retarget-angles.ts';
import { DEG } from './retarget-geometry.ts';
import type { Pt } from './retarget-types.ts';

/** The same head centre and eye-distance rule for the rest pose and the posed frame. */
export function headFrame(sr: Pt, sl: Pt, ha: Pt | null, hb: Pt | null): { hc: Pt; ed: number } {
  if (ha !== null && hb !== null) {
    const d = Math.hypot(hb[0] - ha[0], hb[1] - ha[1]);
    if (d > 1e-6) return { hc: [(ha[0] + hb[0]) / 2, (ha[1] + hb[1]) / 2], ed: d };
  }
  const width = Math.hypot(sl[0] - sr[0], sl[1] - sr[1]);
  return {
    hc: [(sr[0] + sl[0]) / 2, (sr[1] + sl[1]) / 2 + 0.85 * width],
    ed: Math.max(1e-3, 0.30 * width),
  };
}

/** Find the adjustment that levels the elbows, or the closer endpoint if the heights never cross. */
export function balanceElbows(evalDiff: (deg: number) => number): number {
  let lo = -45;
  let hi = 45;
  let fLo = evalDiff(lo);
  const fHi = evalDiff(hi);
  let deg: number;
  if ((fLo <= 0 && fHi <= 0) || (fLo > 0 && fHi > 0)) {
    deg = Math.abs(fLo) <= Math.abs(fHi) ? lo : hi;
  } else {
    for (let it = 0; it < 36; it++) {
      const mid = 0.5 * (lo + hi);
      const fMid = evalDiff(mid);
      if ((fLo <= 0 && fMid <= 0) || (fLo > 0 && fMid > 0)) {
        lo = mid;
        fLo = fMid;
      } else {
        hi = mid;
      }
    }
    deg = 0.5 * (lo + hi);
  }
  return deg;
}

/** Aim at the wrist target, searching within the art's turn limits if the wrist leaves the head box. */
export function aimForearm(
  ex: number, ey: number, l1: number, d1: number, drawn1: number, turn1: readonly [number, number],
  hc0: Pt, ed0: number, tx: number, ty: number,
): number {
  const want = wrap(Math.atan2(ty - ey, tx - ex) * DEG - d1);
  const off = Math.min(Math.max(wrap(want - drawn1), turn1[0]), turn1[1]);
  let a1 = wrap(drawn1 + off);
  const r1 = (a1 + d1) / DEG;
  const wx = ex + l1 * Math.cos(r1);
  const wy = ey + l1 * Math.sin(r1);
  const xMin = hc0[0] - 0.30 * ed0;
  const xMax = hc0[0] + 0.30 * ed0;
  const yMin = hc0[1] + 0.15 * ed0;
  const yMax = hc0[1] + 0.95 * ed0;
  if (wx < xMin || wx > xMax || wy < yMin || wy > yMax) {
    let bestA = a1;
    let bestErr = Infinity;
    for (let step = -200; step <= 200; step++) {
      const candOff = turn1[0] + ((turn1[1] - turn1[0]) * (step + 200)) / 400;
      const candA = wrap(drawn1 + candOff);
      const cr = (candA + d1) / DEG;
      const cwx = ex + l1 * Math.cos(cr);
      const cwy = ey + l1 * Math.sin(cr);
      const ox = cwx < xMin ? xMin - cwx : cwx > xMax ? cwx - xMax : 0;
      const oy = cwy < yMin ? yMin - cwy : cwy > yMax ? cwy - yMax : 0;
      const err = (ox + oy) * 1000 + Math.hypot(cwx - tx, cwy - ty);
      if (err < bestErr) {
        bestErr = err;
        bestA = candA;
      }
    }
    a1 = bestA;
  }
  return a1;
}
