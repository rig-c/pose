import { Plate, type RGBA } from '@rig-c/core/plate';
import type { Band, PelvisPaths } from './pelvis-bands.ts';

// The plot: per window, the height over time and the path, reference red, rig blue.
export function plotPaths(plot: string, paths: PelvisPaths, bands: readonly Band[]): void {
  const { windows, refHip, rigHip, refWidth, rigWidth, refLeg, rigLeg } = paths;
  const RED: RGBA = [214, 69, 65, 255];
  const BLUE: RGBA = [52, 120, 214, 255];
  const INK: RGBA = [30, 30, 30, 255];
  const GRID: RGBA = [210, 210, 210, 255];
  const W = 520;
  const H = 300;
  const G = 24;
  const plate = new Plate(G + 2 * (W + G), G + windows.length * (H + 3 * G));
  plate.rect(0, 0, plate.width, plate.height, [255, 255, 255, 255]);
  windows.forEach(([a, b], row) => {
    const y0 = G + row * (H + 3 * G) + 2 * G;
    const idx = Array.from({ length: b - a + 1 }, (_, k) => a + k);
    const centre = (xs: number[]) => {
      const m = xs.reduce((s, x) => s + x, 0) / xs.length;
      return xs.map((x) => x - m);
    };
    // Heights in leg lengths, each centred on its window mean.
    const hr = centre(idx.map((i) => (refHip[i] ? -refHip[i]![1] / refLeg : NaN)));
    const hg = centre(idx.map((i) => rigHip[i]![1] / rigLeg));
    const xr = centre(idx.map((i) => (refHip[i] ? refHip[i]![0] / refWidth : NaN)));
    const xg = centre(idx.map((i) => rigHip[i]![0] / rigWidth));
    const hMax = Math.max(...hr.map(Math.abs), ...hg.map(Math.abs)) * 1.1;
    const xMax = Math.max(...xr.map(Math.abs), ...xg.map(Math.abs)) * 1.1;
    plate.text(`frames ${a}-${b}: hip height (leg lengths) over time`, G, y0 - 2 * G + 4, 1, INK);
    plate.text('path: x (hip widths) vs height (leg lengths)', 2 * G + W, y0 - 2 * G + 4, 1, INK);
    plate.text('red reference, blue rig', G, y0 - G + 4, 1, INK);
    plate.frame(G, y0, W, H, 1, GRID);
    plate.frame(2 * G + W, y0, W, H, 1, GRID);
    plate.line(G, y0 + H / 2, G + W, y0 + H / 2, 1, GRID);
    const tx = (k: number) => G + (k / (idx.length - 1)) * W;
    const ty = (h: number) => y0 + H / 2 - (h / hMax) * (H / 2);
    const px = (x: number) => 2 * G + W + W / 2 + (x / xMax) * (W / 2);
    for (const [hs, xs, c] of [[hr, xr, RED], [hg, xg, BLUE]] as Array<[number[], number[], RGBA]>) {
      for (let k = 1; k < idx.length; k++) {
        if (!Number.isFinite(hs[k - 1]!) || !Number.isFinite(hs[k]!)) continue;
        plate.line(tx(k - 1), ty(hs[k - 1]!), tx(k), ty(hs[k]!), 2, c);
        plate.line(px(xs[k - 1]!), ty(hs[k - 1]!), px(xs[k]!), ty(hs[k]!), 2, c);
      }
    }
    for (const m of bands[row]!.rebound.minima) plate.ring(tx(m.frame - a), ty(hr[m.frame - a]!), 4, 1, INK);
  });
  plate.writePng(plot);
}
