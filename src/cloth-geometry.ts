import type { Pt } from './cloth-types.ts';
import { Refusal } from './problems.ts';

export { measureSkirtPlate } from './cloth-geometry-plate.ts';

function checkPoint(p: Pt | undefined, where: string, i: number, triangle?: number): void {
  if (Array.isArray(p) && p.length === 2 && Object.hasOwn(p, 0) && Object.hasOwn(p, 1)
      && Number.isFinite(p[0]) && Number.isFinite(p[1])) return;
  const name = triangle === undefined ? `vertex ${i}` : `triangle ${triangle} vertex ${i}`;
  const value = Array.isArray(p) ? `(${Object.hasOwn(p, 0) ? p[0] : 'missing'}, ${Object.hasOwn(p, 1) ? p[1] : 'missing'})` : 'missing';
  throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${where}: ${name} is ${value}; required finite coordinates [x, y]` }]);
}

/** Clip triangle `(a, b, c)` (already in y-down coordinates) to the half-plane `y >= yMid` (`half = 'lower'`) or `y <= yMid` (`half = 'upper'`). */
function clipTriBand(a: Pt, b: Pt, c: Pt, yMid: number, half: 'lower' | 'upper', where: string, triangle: number): Pt[] {
  // The clipper emits the next vertex on each inside edge, in b, c, a order.
  const inA = half === 'lower' ? a[1] >= yMid : a[1] <= yMid;
  const inB = half === 'lower' ? b[1] >= yMid : b[1] <= yMid;
  const inC = half === 'lower' ? c[1] >= yMid : c[1] <= yMid;
  if (inA && inB && inC) return [b, c, a];
  if (!inA && !inB && !inC) return [];
  const pts: Pt[] = [a, b, c];
  const out: Pt[] = [];
  const inside = (y: number) => (half === 'lower' ? y >= yMid : y <= yMid);
  for (let k = 0; k < 3; k++) {
    const p = pts[k]!;
    const q = pts[(k + 1) % 3]!;
    const pIn = inside(p[1]);
    const qIn = inside(q[1]);
    if (pIn && qIn) {
      out.push(q);
    } else if (pIn !== qIn) {
      // Crossing endpoints have distinct y values. An infinite difference
      // would make a finite numerator look like a crossing at the first end.
      const dy = q[1] - p[1];
      if (!Number.isFinite(dy)) {
        throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${where}: triangle ${triangle} edge ${k} height difference is ${dy}; required a finite crossing` }]);
      }
      const dx = q[0] - p[0];
      if (!Number.isFinite(dx)) {
        throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${where}: triangle ${triangle} edge ${k} width difference is ${dx}; required a finite crossing` }]);
      }
      const u = (yMid - p[1]) / dy;
      out.push([p[0] + u * dx, yMid]);
      if (qIn) out.push(q);
    }
  }
  return out;
}

/** Twice the unsigned area and the area-weighted x sum of a triangle `(a, b, c)`. */
function triMomentX(a: Pt, b: Pt, c: Pt): { area2: number; mx2: number } {
  const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
  return { area2, mx2: area2 * ((a[0] + b[0] + c[0]) / 3) };
}

/**
 * Measure the skirt envelope and centroids from posed triangles in y-down world coordinates.
 * Each triangle is `[p0, p1, p2]`.
 */
export function measureSkirtTriangles(
  triangles: ReadonlyArray<readonly [Pt, Pt, Pt]>,
  vertices: ReadonlyArray<Pt>,
  half: 'lower' | 'upper' = 'lower',
  where = 'skirt',
): { skirtTop: number; skirtBottom: number; skirtCx: number; hemL: number; hemR: number; hemLY: number; hemRY: number; hemBandCx: number } | null {
  if (vertices.length === 0) return null;
  let skirtTop = Infinity;
  let skirtBottom = -Infinity;
  for (let i = 0; i < vertices.length; i++) {
    checkPoint(Object.hasOwn(vertices, i) ? vertices[i] : undefined, where, i);
    const y = vertices[i]![1];
    if (y < skirtTop) skirtTop = y;
    if (y > skirtBottom) skirtBottom = y;
  }
  const yMid = 0.5 * (skirtTop + skirtBottom);
  let totalArea2 = 0;
  let totalMx2 = 0;
  let bandArea2 = 0;
  let bandMx2 = 0;
  const bandPts: Pt[] = [];
  for (const p of vertices) if (half === 'lower' ? p[1] >= yMid : p[1] <= yMid) bandPts.push(p);
  for (let i = 0; i < triangles.length; i++) {
    const tri = Object.hasOwn(triangles, i) ? triangles[i] : undefined;
    const count = Array.isArray(tri) ? tri.length : 0;
    if (tri === undefined || count !== 3) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${where}: triangle ${i} has ${count} vertices; required three points` }]);
    }
    for (let k = 0; k < 3; k++) checkPoint(Object.hasOwn(tri, k) ? tri[k] : undefined, where, k, i);
    const [a, b, c] = tri;
    const m = triMomentX(a, b, c);
    totalArea2 += m.area2;
    totalMx2 += m.mx2;
    const clipped = clipTriBand(a, b, c, yMid, half, where, i);
    for (const p of clipped) bandPts.push(p);
    for (let k = 1; k + 1 < clipped.length; k++) {
      const bm = triMomentX(clipped[0]!, clipped[k]!, clipped[k + 1]!);
      bandArea2 += bm.area2;
      bandMx2 += bm.mx2;
    }
  }
  const pts = bandPts.length > 0 ? bandPts : vertices;
  let hemL = Infinity;
  let hemR = -Infinity;
  let hemLY = yMid;
  let hemRY = yMid;
  for (const [x, y] of pts) {
    if (x < hemL || (x === hemL && y > hemLY)) {
      hemL = x;
      hemLY = y;
    }
    if (x > hemR || (x === hemR && y > hemRY)) {
      hemR = x;
      hemRY = y;
    }
  }
  const skirtCx = totalArea2 > 1e-12 ? totalMx2 / totalArea2 : vertices.reduce((s, p) => s + p[0], 0) / vertices.length;
  const hemBandCx = bandArea2 > 1e-12 ? bandMx2 / bandArea2 : 0.5 * (hemL + hemR);
  const reading = { skirtTop, skirtBottom, skirtCx, hemL, hemR, hemLY, hemRY, hemBandCx };
  for (const [field, value] of Object.entries({ yMid, totalArea2, totalMx2, bandArea2, bandMx2, ...reading })) {
    if (!Number.isFinite(value)) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${where}: ${field} is ${value}; required a finite skirt measurement` }]);
    }
  }
  return reading;
}
