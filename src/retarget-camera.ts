import { type Feet, figureScaleOf, percentile, STRAIGHT_PERCENTILE } from './legs.ts';
import { r6, dist2 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { windowPercentile } from './retarget-scale.ts';
import type { FigureScaleReading } from './retarget-types.ts';

export function readCamera(input: RetargetInput, feet: Feet | null, inPlace: boolean) {
  const { heldPt, series, t, n, keyTimes, scale } = input;
  let fixedCamera = false;
  const rawFigureHeight: number[] = (() => {
    const ar = heldPt('r_ankle');
    const al = heldPt('l_ankle');
    const hr = heldPt('r_hip');
    const hl = heldPt('l_hip');
    if (ar !== null && al !== null && hr !== null && hl !== null) {
      const kr = heldPt('r_knee');
      const kl = heldPt('l_knee');
      const legSum = ar.map((r, i) =>
        kr !== null && kl !== null
          ? Math.max(dist2(hr[i]!, kr[i]!) + dist2(kr[i]!, r), dist2(hl[i]!, kl[i]!) + dist2(kl[i]!, al[i]!))
          : Math.max(dist2(r, hr[i]!), dist2(al[i]!, hl[i]!)),
      );
      if (legSum.every((v) => v > 1e-6)) {
        if (n > 160) {
          const seriesList: number[][] = [windowPercentile(legSum, 75, STRAIGHT_PERCENTILE)];
          const rs = heldPt('r_shoulder');
          const ls = heldPt('l_shoulder');
          if (rs !== null && ls !== null) {
            const shW = rs.map((r, i) => dist2(r, ls[i]!));
            if (shW.every((v) => v > 1e-6)) seriesList.push(windowPercentile(shW, 75, STRAIGHT_PERCENTILE));
          }
          const re = heldPt('r_eye');
          const le = heldPt('l_eye');
          if (re !== null && le !== null) {
            const eyeW = re.map((r, i) => dist2(r, le[i]!));
            if (eyeW.every((v) => v > 1e-6)) seriesList.push(windowPercentile(eyeW, 75, STRAIGHT_PERCENTILE));
          }
          if (kr !== null && kl !== null) {
            const thighMin = hr.map((r, i) => Math.min(dist2(r, kr[i]!), dist2(hl[i]!, kl[i]!)));
            if (thighMin.every((v) => v > 1e-6)) seriesList.push(windowPercentile(thighMin, 75, 0.5));
          }
          const rel = heldPt('r_elbow');
          const lel = heldPt('l_elbow');
          const rw = heldPt('r_wrist');
          const lw = heldPt('l_wrist');
          if (rs !== null && ls !== null && rel !== null && lel !== null && rw !== null && lw !== null) {
            const armSum = rs.map((r, i) => Math.max(dist2(r, rel[i]!) + dist2(rel[i]!, rw[i]!), dist2(ls[i]!, lel[i]!) + dist2(lel[i]!, lw[i]!)));
            if (armSum.every((v) => v > 1e-6)) seriesList.push(windowPercentile(armSum, 75, 0.5));
          }
          if (seriesList.length >= 3) {
            const norms = seriesList.map((s) => s.map((v) => v / s[0]!));
            const cons = legSum.map((_, i) => {
              let minR = Infinity;
              let maxR = -Infinity;
              for (const nr of norms) {
                if (nr[i]! < minR) minR = nr[i]!;
                if (nr[i]! > maxR) maxR = nr[i]!;
              }
              return minR > 1 ? minR : maxR < 1 ? maxR : 1;
            });
            if (cons.every((c) => Math.abs(c - 1) <= 0.02)) {
              fixedCamera = true;
              return cons.map((c) => c * legSum[0]!);
            }
          }
          const segH =
            rs !== null && ls !== null
              ? legSum.map((l, i) => l + dist2([(hr[i]![0] + hl[i]![0]) / 2, (hr[i]![1] + hl[i]![1]) / 2], [(rs[i]![0] + ls[i]![0]) / 2, (rs[i]![1] + ls[i]![1]) / 2]))
              : legSum;
          const out = windowPercentile(segH, 15, STRAIGHT_PERCENTILE);
          if (feet !== null) {
            const ms = feet.supports.map((sp) => percentile(segH.slice(sp.frames[0], sp.frames[1] + 1), STRAIGHT_PERCENTILE));
            feet.supports.forEach((sp, k) => {
              for (let i = sp.frames[0]; i <= sp.frames[1]; i++) out[i] = ms[k]!;
            });
            for (let k = 0; k + 1 < feet.supports.length; k++) {
              const a = feet.supports[k]!.frames[1] + 1;
              const b = feet.supports[k + 1]!.frames[0] - 1;
              if (a <= b && ms[k + 1]! > ms[k]!) {
                const start = Math.max(ms[k]!, out[a]!);
                const end = ms[k + 1]!;
                for (let i = a; i <= b; i++) {
                  const u = b > a ? (i - a) / (b - a) : 1;
                  out[i] = start + (end - start) * u;
                }
              }
            }
          }
          return out;
        }
        return legSum;
      }
    }
    if (t !== null) {
      const [pa, pb] = t.scale.pose;
      const A = series.get(pa)!;
      const B = series.get(pb)!;
      const h = A.map((a, i) => Math.hypot(B[i]![0] - a[0], B[i]![1] - a[1]));
      if (h.every((v) => v > 1e-6)) return h;
    }
    return new Array<number>(n).fill(1);
  })();
  const continuousScale = figureScaleOf(rawFigureHeight);
  const figureScale: FigureScaleReading = (() => {
    const raw0 = rawFigureHeight[0] ?? 1;
    let maxStep = 0;
    let stepFrame = 0;
    for (let i = 1; i < n; i++) {
      const prev = continuousScale[i - 1]!;
      const st = prev > 1e-9 ? Math.abs(continuousScale[i]! - prev) / prev : 0;
      if (st > maxStep) {
        maxStep = st;
        stepFrame = i;
      }
    }
    return {
      maxStep: { step: r6(maxStep), frame: stepFrame, t: keyTimes[stepFrame] ?? 0 },
      endOverStart: r6(continuousScale[n - 1] ?? 1),
      frames: continuousScale.map((s, i) => ({
        frame: i,
        t: keyTimes[i]!,
        s: r6(s),
        rawS: r6(raw0 > 1e-9 ? rawFigureHeight[i]! / raw0 : 1),
      })),
    };
  })();
  const poseScale: number[] | null = t !== null && scale !== null && n > 25 && !inPlace ? continuousScale : null;
  return { continuousScale, rawFigureHeight, fixedCamera, poseScale, figureScale };
}
