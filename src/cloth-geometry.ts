import type { Pt } from './cloth-types.ts';
import { Refusal } from './problems.ts';
import type { Plate } from '@rig-c/core/plate';
import { median } from './compare.ts';

/** Clip triangle `(a, b, c)` (already in y-down coordinates) to the half-plane `y >= yMid` (`half = 'lower'`) or `y <= yMid` (`half = 'upper'`). */
function clipTriBand(a: Pt, b: Pt, c: Pt, yMid: number, half: 'lower' | 'upper' = 'lower'): Pt[] {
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
    } else if (pIn && !qIn) {
      const dy = q[1] - p[1];
      const u = dy === 0 ? 0 : (yMid - p[1]) / dy;
      out.push([p[0] + u * (q[0] - p[0]), yMid]);
    } else if (!pIn && qIn) {
      const dy = q[1] - p[1];
      const u = dy === 0 ? 0 : (yMid - p[1]) / dy;
      out.push([p[0] + u * (q[0] - p[0]), yMid], q);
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
  for (const [i, [x, y]] of vertices.entries()) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${where}: vertex ${i} is (${x}, ${y}); required finite coordinates` }]);
    }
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
  for (const [a, b, c] of triangles) {
    const m = triMomentX(a, b, c);
    totalArea2 += m.area2;
    totalMx2 += m.mx2;
    const clipped = clipTriBand(a, b, c, yMid, half);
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

/**
 * Measure the skirt envelope and centroids from a raster PNG plate (`alpha >= alphaMin`, y down).
 * On an opaque uniform background (where the border's median alpha is `>= alphaMin`, such as `rigc render --slot`'s
 * `[232, 232, 232, 255]`), `alphaMin` also serves as the RGB colour-distance threshold against the border median.
 */
export function measureSkirtPlate(
  plate: Plate,
  alphaMin: number,
  half: 'lower' | 'upper' = 'lower',
): { skirtTop: number; skirtBottom: number; skirtCx: number; hemL: number; hemR: number; hemLY: number; hemRY: number; hemBandCx: number } | null {
  const { width, height, data } = plate;
  // Detect whether the plate has a transparent background or an opaque uniform background (such as `rigc render --slot`'s [232, 232, 232, 255]):
  const borderAlphas: number[] = [];
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const pushBorder = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    borderR.push(data[idx]!);
    borderG.push(data[idx + 1]!);
    borderB.push(data[idx + 2]!);
    borderAlphas.push(data[idx + 3]!);
  };
  for (let x = 0; x < width; x++) {
    pushBorder(x, 0);
    if (height > 1) pushBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    pushBorder(0, y);
    if (width > 1) pushBorder(width - 1, y);
  }
  const opaqueBg = borderAlphas.length > 0 && median(borderAlphas) >= alphaMin;
  const bgR = opaqueBg ? median(borderR) : 0;
  const bgG = opaqueBg ? median(borderG) : 0;
  const bgB = opaqueBg ? median(borderB) : 0;
  const pixelWeight = (x: number, y: number): number => {
    const idx = (y * width + x) * 4;
    const a = data[idx + 3]!;
    if (a < alphaMin) return 0;
    if (!opaqueBg) return a;
    const diff = Math.max(Math.abs(data[idx]! - bgR), Math.abs(data[idx + 1]! - bgG), Math.abs(data[idx + 2]! - bgB));
    return diff >= alphaMin ? a : 0;
  };

  let skirtTop = Infinity;
  let skirtBottom = -Infinity;
  let totalWeight = 0;
  let totalWx = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const w = pixelWeight(x, y);
      if (w === 0) continue;
      if (y < skirtTop) skirtTop = y;
      if (y > skirtBottom) skirtBottom = y;
      totalWeight += w;
      totalWx += w * x;
    }
  }
  if (totalWeight === 0) return null;
  const yMid = skirtTop + 0.5 * (skirtBottom - skirtTop);
  const yStart = half === 'lower' ? Math.max(0, Math.ceil(yMid - 1e-9)) : skirtTop;
  const yEnd = half === 'lower' ? skirtBottom : Math.min(height - 1, Math.floor(yMid + 1e-9));
  let hemL = Infinity;
  let hemR = -Infinity;
  let hemLY = yStart;
  let hemRY = yStart;
  let bandWeight = 0;
  let bandWx = 0;
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = 0; x < width; x++) {
      const w = pixelWeight(x, y);
      if (w === 0) continue;
      bandWeight += w;
      bandWx += w * x;
      if (x < hemL || (x === hemL && y > hemLY)) {
        hemL = x;
        hemLY = y;
      }
      if (x > hemR || (x === hemR && y > hemRY)) {
        hemR = x;
        hemRY = y;
      }
    }
  }
  const skirtCx = totalWx / totalWeight;
  const hemBandCx = bandWeight > 0 ? bandWx / bandWeight : 0.5 * (hemL + hemR);
  return { skirtTop, skirtBottom, skirtCx, hemL, hemR, hemLY, hemRY, hemBandCx };
}
