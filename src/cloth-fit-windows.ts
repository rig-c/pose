import { BARS, CLOTH, type ClothWindow } from './compare-model.ts';
import { clothFigures } from './compare-cloth-figures.ts';
import { readCloth } from './compare-readers.ts';
import { sortedMedian } from './measurement-math.ts';
import { parseJson, Refusal, isObject, Problems, typeName } from './problems.ts';
import { checkClothFigures } from './cloth-track.ts';
import type { ClothFitWindowReport } from './cloth-types.ts';

function referenceRate(dts: readonly number[], fallback: number, where: string): number {
  if (dts.length === 0) return fallback;
  const interval = sortedMedian([...dts].sort((a, b) => a - b));
  const fps = 1 / interval;
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Refusal([{ code: 'CLOTH_FIT_WINDOWS', text: `${where}: median frame interval ${interval}s gives ${fps} fps; reference windows require a positive finite rate` }]);
  }
  return fps;
}

function recordedWindows(raw: unknown, where: string): ClothWindow[] {
  if (raw === undefined) return [];
  if (!isObject(raw)) {
    throw new Refusal([{ code: 'CLOTH_FIT_WINDOWS', text: `${where}: "skirtSwing" is ${typeName(raw)}; expected an object of named time intervals` }]);
  }
  const p = new Problems();
  const windows: ClothWindow[] = [];
  for (const [name, entry] of Object.entries(raw)) {
    const label = `${where}: "skirtSwing" window ${JSON.stringify(name)}`;
    const range = isObject(entry) && Object.hasOwn(entry, 't') ? entry.t : undefined;
    if (!Array.isArray(range) || range.length !== 2) {
      p.add('CLOTH_FIT_WINDOWS', `${label} has "t" ${typeName(range)}; expected two endpoints in seconds`);
      continue;
    }
    const [from, to] = range;
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from) {
      p.add('CLOTH_FIT_WINDOWS', `${label} has endpoints ${typeName(from)} and ${typeName(to)}; expected finite times with 0 ≤ start < end`);
    } else windows.push({ name, from, to });
  }
  p.throwIfAny();
  return windows;
}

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
  const fpsRef = referenceRate(dts, 24, where);
  const declaredFps = Object.hasOwn(raw, 'fps') ? raw.fps : undefined;
  if (declaredFps !== undefined && (typeof declaredFps !== 'number' || !Number.isFinite(declaredFps) || declaredFps <= 0)) {
    throw new Refusal([{ code: 'CLOTH_FIT_WINDOWS', text: `${where}: declared "fps" is ${typeName(declaredFps)} (${String(declaredFps)}); expected a positive finite number` }]);
  }
  const fpsRaw = declaredFps !== undefined
    ? declaredFps
    : Number(fpsRef.toFixed(3));
  if (fpsRaw <= 0) {
    throw new Refusal([{ code: 'CLOTH_FIT_WINDOWS', text: `${where}: measured rate ${fpsRef} fps gives ${fpsRaw} fps at sampling precision; fitting requires a positive finite sampling rate` }]);
  }
  const recorded = Object.hasOwn(raw, 'skirtSwing') ? raw.skirtSwing : undefined;
  return {
    ...base, fps: fpsRaw, dts,
    // A caller with explicit windows never selects the track's recorded ranges.
    get windows() { return recordedWindows(recorded, where); },
  };
}

export function referenceWindows(ref: ReturnType<typeof readClothForFit>, windows: readonly ClothWindow[], refWhere: string, animation: string, duration: number, nRig: number) {
  const p = new Problems();
  const fps = ref.fps;
  const nRef = ref.times.length;
  const fpsRef = referenceRate(ref.dts, fps, refWhere);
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

  for (let i = 0; i < windows.length; i++) {
    const w = Object.hasOwn(windows, i) ? windows[i] : undefined;
    if (w == null || !Object.hasOwn(w, 'name') || typeof w.name !== 'string') {
      p.add('CLOTH_FIT_WINDOWS', `${refWhere}: window at index ${i} is missing or unnamed; expected its own name and time interval`);
      continue;
    }
    if (!Object.hasOwn(w, 'from') || !Object.hasOwn(w, 'to') || !Number.isFinite(w.from) || !Number.isFinite(w.to) || w.from < 0 || w.to <= w.from) {
      p.add('CLOTH_FIT_WINDOWS', `${refWhere}: window "${w.name}" has interval ${w.from}–${w.to}s; expected its own finite endpoints with 0 ≤ start < end`);
      continue;
    }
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
