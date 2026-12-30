import type { ClothWindow } from './compare.ts';
import { readCloth, median, CLOTH, clothFigures, BARS } from './compare.ts';
import { parseJson, Refusal, isObject, Problems } from './problems.ts';
import { checkClothFigures } from './cloth-track.ts';
import type { ClothFitWindowReport } from './cloth-types.ts';

/** Read a reference `rig-c-cloth-track/0` along with its `fps` and any `skirtSwing` window ranges. */
export function readClothForFit(
  text: string,
  where: string,
): ReturnType<typeof readCloth> & { fps: number; dts: number[]; windows: ClothWindow[] } {
  const base = readCloth(text, where);
  const raw = parseJson(text, where, 'CLOTH_JSON') as Record<string, unknown>;
  const dts = base.times.slice(1).map((t, i) => t - base.times[i]!);
  const badDt = dts.findIndex((dt) => !(Number.isFinite(dt) && dt > 0));
  if (badDt >= 0) {
    throw new Refusal([{ code: 'CLOTH_FIT_WINDOWS', text: `${where}: frames ${badDt} and ${badDt + 1} have times ${base.times[badDt]}s and ${base.times[badDt + 1]}s; required a positive finite interval` }]);
  }
  const fpsRaw = typeof raw.fps === 'number' && Number.isFinite(raw.fps) && raw.fps > 0 ? raw.fps : dts.length === 0 ? 24 : Number((1 / median(dts)).toFixed(3));
  const windows: ClothWindow[] = [];
  if (isObject(raw.skirtSwing)) {
    for (const [name, entry] of Object.entries(raw.skirtSwing)) {
      if (
        isObject(entry) &&
        Array.isArray(entry.t) &&
        entry.t.length === 2 &&
        typeof entry.t[0] === 'number' &&
        typeof entry.t[1] === 'number' &&
        Number.isFinite(entry.t[0]) &&
        Number.isFinite(entry.t[1]) &&
        entry.t[0] >= 0 &&
        entry.t[1] > entry.t[0]
      ) {
        windows.push({ name, from: entry.t[0], to: entry.t[1] });
      }
    }
  }
  return { ...base, fps: fpsRaw, dts, windows };
}

export function referenceWindows(ref: ReturnType<typeof readClothForFit>, windows: readonly ClothWindow[], refWhere: string, animation: string, duration: number, nRig: number) {
  const p = new Problems();
  const fps = ref.fps;
  const nRef = ref.times.length;
  const fpsRef = ref.dts.length === 0 ? ref.fps : 1 / median(ref.dts);
  const frameOfRef = (t: number) => Math.min(nRef, Math.max(0, Math.round((t - (ref.times[0] ?? 0)) * fpsRef)));
  const frameOfRig = (t: number) => Math.min(nRig, Math.max(0, Math.round(t * fps)));

  const refWindows: Array<{
    name: string;
    from: number;
    to: number;
    f0Ref: number;
    f1Ref: number;
    f0Rig: number;
    f1Rig: number;
    lag: number;
    swingRatio: number;
    overshoot: number;
  }> = [];

  for (const w of windows) {
    const f0Ref = frameOfRef(w.from);
    const f1Ref = frameOfRef(w.to);
    const f0Rig = frameOfRig(w.from);
    const f1Rig = frameOfRig(w.to);
    if (f1Ref - f0Ref <= CLOTH.lagTo) {
      p.add(
        'CLOTH_FIT_WINDOWS',
        `window ${w.name} (${w.from}–${w.to} s) is frames ${f0Ref}–${f1Ref - 1} of the ${nRef} in ${refWhere}, ${Math.max(0, f1Ref - f0Ref)} frame(s); the lag search reaches ${CLOTH.lagTo} frames, so a window needs more than ${CLOTH.lagTo}`,
      );
      continue;
    }
    if (f1Rig - f0Rig <= CLOTH.lagTo) {
      p.add(
        'CLOTH_FIT_WINDOWS',
        `window ${w.name} (${w.from}–${w.to} s) is frames ${f0Rig}–${f1Rig - 1} of the ${nRig} on animation "${animation}" (${duration.toFixed(3)} s at ${fps} fps), ${Math.max(0, f1Rig - f0Rig)} frame(s); the lag search reaches ${CLOTH.lagTo} frames, so a window needs more than ${CLOTH.lagTo}`,
      );
      continue;
    }
    const fig = clothFigures(ref.hip, ref.hem, f0Ref, f1Ref, CLOTH.stroke);
    checkClothFigures(fig, `${refWhere}, window ${w.name} (${w.from}–${w.to}s)`);
    if (fig.swingRatio === null || !(fig.swingRatio > 0) || fig.overshoot === null) {
      p.add(
        'CLOTH_FIT_WINDOWS',
        `window ${w.name} (${w.from}–${w.to} s) in ${refWhere} has ${fig.strokes} reference hip stroke(s) ≥ ${CLOTH.stroke} hip widths (swingRatio ${fig.swingRatio ?? 'null'}, overshoot ${fig.overshoot ?? 'null'}); fitting requires at least one reference hip stroke per window`,
      );
      continue;
    }
    refWindows.push({
      name: w.name,
      from: w.from,
      to: w.to,
      f0Ref,
      f1Ref,
      f0Rig,
      f1Rig,
      lag: fig.lag,
      swingRatio: fig.swingRatio,
      overshoot: fig.overshoot,
    });
  }
  p.throwIfAny();
  return refWindows;
}

export function scoreWindows(refWindows: ReturnType<typeof referenceWindows>, hipSeries: number[], hemSeries: number[], renStroke: number, where: string) {
  let totalScore = 0;
  let passes = 0;
  const checks = 3 * refWindows.length;
  const winReports: Record<string, ClothFitWindowReport> = Object.create(null);

  for (const rw of refWindows) {
    const fig = clothFigures(hipSeries, hemSeries, rw.f0Rig, rw.f1Rig, renStroke);
    checkClothFigures(fig, `${where}, window ${rw.name} (${rw.from}–${rw.to}s)`);
    const lagBand: [number, number] = [
      Number((rw.lag - BARS.clothLag).toFixed(5)),
      Number((rw.lag + BARS.clothLag).toFixed(5)),
    ];
    const swingBand: [number, number] = [
      Number((rw.swingRatio * (1 - BARS.clothSwing)).toFixed(5)),
      Number((rw.swingRatio * (1 + BARS.clothSwing)).toFixed(5)),
    ];
    const overshootBand: [number, number] = [
      Number(Math.max(0, rw.overshoot - BARS.clothOvershoot).toFixed(5)),
      Number((rw.overshoot + BARS.clothOvershoot).toFixed(5)),
    ];
    const fittedSwing = fig.swingRatio ?? 0;
    const fittedOvershoot = fig.overshoot ?? 0;
    const hasStrokes = fig.swingRatio !== null && fig.overshoot !== null;
    const passLag = Math.abs(fig.lag - rw.lag) <= BARS.clothLag + 1e-9;
    const passSwing = hasStrokes && Math.abs(fittedSwing - rw.swingRatio) <= BARS.clothSwing * rw.swingRatio + 1e-9;
    const passOvershoot = hasStrokes && fittedOvershoot >= overshootBand[0] - 1e-9 && fittedOvershoot <= overshootBand[1] + 1e-9;
    if (passLag) passes++;
    if (passSwing) passes++;
    if (passOvershoot) passes++;

    const lagTerm = Math.abs(fig.lag - rw.lag) / BARS.clothLag;
    const swingTerm = hasStrokes ? Math.abs(fittedSwing - rw.swingRatio) / (BARS.clothSwing * rw.swingRatio) : 1e6;
    const overshootTerm = hasStrokes ? Math.abs(fittedOvershoot - rw.overshoot) / BARS.clothOvershoot : 1e6;
    totalScore += lagTerm + swingTerm + overshootTerm;

    winReports[rw.name] = {
      t: [rw.from, rw.to],
      frames: [rw.f0Rig, rw.f1Rig - 1],
      reference: {
        lag: Number(rw.lag.toFixed(5)),
        swingRatio: Number(rw.swingRatio.toFixed(5)),
        overshoot: Number(rw.overshoot.toFixed(5)),
      },
      fitted: {
        lag: Number(fig.lag.toFixed(5)),
        swingRatio: Number(fittedSwing.toFixed(5)),
        overshoot: Number(fittedOvershoot.toFixed(5)),
      },
      bands: {
        lag: lagBand,
        swingRatio: swingBand,
        overshoot: overshootBand,
      },
      pass: {
        lag: passLag,
        swingRatio: passSwing,
        overshoot: passOvershoot,
      },
    };
  }
  return { totalScore, passes, checks, winReports };
}
