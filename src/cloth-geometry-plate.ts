import type { Plate } from '@rig-c/core/plate';
import { median } from './compare-points.ts';
import { Refusal } from './problems.ts';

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
  if (!Number.isInteger(alphaMin) || alphaMin < 1 || alphaMin > 255) {
    throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `plate alpha threshold is ${alphaMin}; required a whole number in 1..255` }]);
  }
  for (const key of ['width', 'height', 'data']) {
    if (!Object.hasOwn(plate, key)) throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `plate has no own "${key}"; required width, height and RGBA data` }]);
  }
  const { width, height, data } = plate;
  const bytes = width * height * 4;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 0 || height < 0 || !Number.isSafeInteger(bytes)) {
    throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `plate is ${width} × ${height}; required nonnegative integer dimensions with an exact RGBA byte count` }]);
  }
  if (!(data instanceof Uint8Array) || data.length !== bytes) {
    throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `plate ${width} × ${height} has ${data instanceof Uint8Array ? data.length : 'no byte array'}; required ${bytes} RGBA bytes` }]);
  }
  if (bytes === 0) return null;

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
