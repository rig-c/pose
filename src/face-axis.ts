import type { FaceAxis } from './map.ts';
import type { FaceAxisReading } from './face-model.ts';
import { corrOf, r3, spanOf } from './face-stats.ts';

/** A finite reading too large to scale by 1000 already has no fractional digits. */
export function roundReading(value: number): number {
  return Math.abs(value) > Number.MAX_VALUE / 1000 ? value : r3(value);
}

/** Project compressed degrees onto the declared track and report both sides of the mapping. */
export function axisReading(
  axis: FaceAxis, raw: readonly number[], degs: readonly number[], rawMin: number, rawMax: number, knee: number,
): FaceAxisReading {
  const limits = axis.range;
  const kNeg = rawMin < limits[0] && rawMin < -1e-9 ? limits[0] / rawMin : 1;
  const kPos = rawMax > limits[1] && rawMax > 1e-9 ? limits[1] / rawMax : 1;
  const win = axis.sliderWindow;
  const keys =
    win === undefined
      ? degs.map(r3)
      : degs.map((d) => {
          const span = limits[1] - limits[0];
          // Both endpoints are finite, but the width of a range straddling zero can overflow.
          const u = !Number.isFinite(span)
            ? (d / 2 - limits[0] / 2) / (limits[1] / 2 - limits[0] / 2)
            : span > 1e-9 ? (d - limits[0]) / span : 0.5;
          return r3(win[0] + Math.max(0, Math.min(1, u)) * (win[1] - win[0]));
        });
  return {
    bone: axis.bone,
    ...(axis.slider === undefined ? {} : { slider: axis.slider }),
    ...(axis.sliderTrack === undefined ? {} : { sliderTrack: axis.sliderTrack }),
    limits: [limits[0], limits[1]],
    knee: [roundReading(knee * limits[0]), roundReading(knee * limits[1])],
    read: spanOf(raw),
    mapped: spanOf(keys),
    scale: [r3(kNeg), r3(kPos)],
    corr: corrOf(raw, keys),
    raw: [...raw],
    keys,
  };
}
