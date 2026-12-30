import type { RawFrame, ClothPlant, ClothTrackDocument, ClothSwingWindow, ClothFrameRow } from './cloth-types.ts';
import type { ClothWindow, ClothFigures } from './compare.ts';
import { median, CLOTH, clothFigures, CLOTH_SPEC } from './compare.ts';
import { Problems, Refusal } from './problems.ts';

export const DEG = 180 / Math.PI;

/** Normalise raw per-frame readings by the median hip width `W_hip` and median mid-hip `(originX, originY)`, and compute window summaries. */
export function buildClothTrack(
  rawFrames: readonly RawFrame[],
  meta: { subject: string; method: string; source: string; fps: number; unit: 'picture px' | 'rig world units' },
  windows: readonly ClothWindow[] | undefined,
  p: Problems,
  plant?: ClothPlant,
): { doc: ClothTrackDocument; windows: ClothSwingWindow[] } {
  if (!(Number.isFinite(meta.fps) && meta.fps > 0)) {
    p.add('CLOTH_STEP', `${meta.source}: track rate is ${meta.fps} fps; required a positive finite frame rate`);
  }
  for (const f of rawFrames) {
    for (const [field, value] of Object.entries(f)) {
      if (!Number.isFinite(value)) {
        p.add(field.startsWith('hip') || field === 'tiltDeg' ? 'CLOTH_HIP' : 'CLOTH_GEOMETRY', `${meta.source}, frame ${f.i} (t=${f.t}s): ${field} is ${value}; required a finite measurement`);
      }
    }
  }
  p.throwIfAny();
  const widths = rawFrames.map((f) => f.hipW).filter((w) => Number.isFinite(w) && w > 0);
  if (widths.length === 0) {
    p.add('CLOTH_HIP', `${meta.source} has no positive hip width across ${rawFrames.length} frame(s)`);
    p.throwIfAny();
  }
  const hipWidth = median(widths);
  const originX = median(rawFrames.map((f) => f.hipX));
  const originY = median(rawFrames.map((f) => f.hipY));
  if (![hipWidth, originX, originY].every(Number.isFinite)) {
    p.add('CLOTH_HIP', `${meta.source}: median hip width ${hipWidth}, median hip origin (${originX}, ${originY}); required finite normalization values`);
    p.throwIfAny();
  }
  const normX = (x: number) => (x - originX) / hipWidth;
  const normY = (y: number) => (y - originY) / hipWidth;

  const frames: ClothFrameRow[] = rawFrames.map((f) => {
    const hemL = normX(f.hemL);
    const hemR = normX(f.hemR);
    return {
      i: f.i,
      t: Number(f.t.toFixed(5)),
      hip_x: Number(normX(f.hipX).toFixed(5)),
      hip_y: Number(normY(f.hipY).toFixed(5)),
      hip_w: Number((f.hipW / hipWidth).toFixed(5)),
      tilt_deg: Number(f.tiltDeg.toFixed(5)),
      hem_mid: Number((0.5 * (hemL + hemR)).toFixed(5)),
      hem_l: Number(hemL.toFixed(5)),
      hem_r: Number(hemR.toFixed(5)),
      hem_l_y: Number(normY(f.hemLY).toFixed(5)),
      hem_r_y: Number(normY(f.hemRY).toFixed(5)),
      hem_band_cx: Number(normX(f.hemBandCx).toFixed(5)),
      skirt_cx: Number(normX(f.skirtCx).toFixed(5)),
      skirt_top: Number(normY(f.skirtTop).toFixed(5)),
      skirt_bottom: Number(normY(f.skirtBottom).toFixed(5)),
    };
  });
  for (const f of frames) {
    for (const [field, value] of Object.entries(f)) {
      if (!Number.isFinite(value)) p.add('CLOTH_GEOMETRY', `${meta.source}, frame ${f.i} (t=${f.t}s): normalized ${field} is ${value}; required a finite track value`);
    }
  }
  p.throwIfAny();

  const n = frames.length;
  const times = frames.map((f) => f.t);
  const dts = times.slice(1).map((t, i) => t - times[i]!);
  const badInterval = dts.findIndex((dt) => !(dt > 0 && Number.isFinite(dt)));
  if (badInterval >= 0) {
    throw new Refusal([{ code: 'CLOTH_STEP', text: `${meta.source}: frames ${badInterval} and ${badInterval + 1} have written times ${times[badInterval]}s and ${times[badInterval + 1]}s; required a positive finite interval` }]);
  }
  const fpsEff = dts.length === 0 ? meta.fps : 1 / median(dts);
  const frameOf = (t: number) => Math.min(n, Math.max(0, Math.round((t - (times[0] ?? 0)) * fpsEff)));
  const swingWindows: ClothSwingWindow[] = [];

  if (windows !== undefined && windows.length > 0) {
    if (!(Number.isFinite(fpsEff) && fpsEff > 0)) {
      p.add('CLOTH_WINDOW', `${meta.source}: measured frame times give ${fpsEff} fps; window measurement requires a positive finite rate`);
      p.throwIfAny();
    }
    for (const w of windows) {
      const f0 = frameOf(w.from);
      const f1 = frameOf(w.to);
      if (f1 - f0 <= CLOTH.lagTo) {
        p.add('CLOTH_WINDOW', `window ${w.name} (${w.from}–${w.to} s) is frames ${f0}–${f1 - 1} of the ${n} measured, ${Math.max(0, f1 - f0)} frame(s); the lag search reaches ${CLOTH.lagTo} frames, so a window needs more than ${CLOTH.lagTo}`);
      }
    }
    p.throwIfAny();
    const hipSeries = frames.map((f) => f.hip_x);
    const hemSeries = frames.map((f) => f.hem_mid);
    for (const w of windows) {
      const f0 = frameOf(w.from);
      const f1 = frameOf(w.to);
      const fig: ClothFigures = clothFigures(hipSeries, hemSeries, f0, f1, CLOTH.stroke, plant?.lagSign ?? 1);
      checkClothFigures(fig, `${meta.source}, window ${w.name} (${w.from}–${w.to}s)`);
      swingWindows.push({
        name: w.name,
        t: [w.from, w.to],
        frames: [f0, f1 - 1],
        stroke: CLOTH.stroke,
        lag: fig.lag,
        xcorrPeak: fig.xcorrPeak,
        swingRatio: fig.swingRatio,
        overshoot: fig.overshoot,
        strokes: fig.strokes,
      });
    }
  }

  const skirtSwing = swingWindows.length === 0
    ? undefined
    : Object.fromEntries(
        swingWindows.map((w) => [
          w.name,
          {
            t: w.t,
            frames: w.frames,
            stroke: w.stroke,
            lag: w.lag,
            xcorrPeak: w.xcorrPeak,
            swingRatio: w.swingRatio,
            overshoot: w.overshoot,
            strokes: w.strokes,
          },
        ]),
      );

  const doc: ClothTrackDocument = {
    spec: CLOTH_SPEC,
    subject: meta.subject,
    method: meta.method,
    source: meta.source,
    fps: meta.fps,
    frames_count: frames.length,
    units: 'hip-widths',
    hipWidth: { median: hipWidth, unit: meta.unit },
    origin: [originX, originY],
    axes: { x: 'right', y: 'down' },
    ...(skirtSwing === undefined ? {} : { skirtSwing }),
    frames,
  };
  return { doc, windows: swingWindows };
}

/** Write `rig-c-cloth-track/0` JSON, numbers rounded once to 5 decimals at the writer (matching `docs/REFERENCE.md`). */
export function writeClothTrack(doc: ClothTrackDocument): string {
  const r = (v: number) => (Number.isFinite(v) ? Number(v.toFixed(5)) : null);
  return `${JSON.stringify(doc, (_k, v: unknown) => (typeof v === 'number' ? r(v) : v), 2)}\n`;
}

export function checkClothFigures(fig: ClothFigures, where: string): void {
  for (const [field, value] of Object.entries(fig)) {
    if (value !== null && !Number.isFinite(value)) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${where}: ${field} is ${value}; required a finite cloth figure` }]);
    }
  }
}
