import { type Body18, BODY18 } from './joints.ts';
import {
  type Series,
  HOLD_MIN_SECONDS,
  type HoldFound,
  type Unheld,
  type Seam,
  HOLD_BLEND,
} from './clean-model.ts';
import { holdSpans } from './clean-hold-spans.ts';
import { blendHolds } from './clean-holds-blends.ts';
import { checkedMeasurements, checkPositions, finiteHold } from './clean-holds-checks.ts';
import { holdJitter, unheldRuns } from './clean-holds-report.ts';

export { holdRegions } from './clean-holds-report.ts';

/**
 * The stillness hold (#91), on the cleaned positions (after the smoothing and
 * the floor), joint by joint — except the face (`FACE`: nose, eyes, ears, #109),
 * which is held as one group (all of them or none, over the span where all of
 * them pass), so a piecewise hold does not turn the head.
 *
 * A joint's speed on frame i is its movement from frame i − 1 in trunk lengths
 * (wrapping with `loop`; none where either frame has no position), taken as a
 * `HOLD_SPEED_WINDOW`-frame (5) median. The joint is still on a frame where it
 * has a position and a median speed under `speed` (no speed in its window is
 * not still: its speed is not known).
 *
 * A hold of a joint is a span of its still frames lasting at least
 * `HOLD_MIN_SECONDS` (first frame's time to the end of the last) over which it
 * stays within `reach` trunk lengths of its own per-coordinate span median. The
 * span is chosen greedily, left to right, inside each run of still frames:
 * from a start it grows one frame at a time while the reach holds on the grown
 * span (its median re-read each time) and stops at the first frame that breaks
 * it; if what it reached lasts long enough it is a hold and the next start is
 * the frame after it, else the start moves one frame on. A still run not held
 * by that greedy pass that lasts at least `HOLD_MIN_SECONDS` and fails `reach`
 * only on one interior run of at most `HOLD_EXCURSION` (6) frames stays held
 * around that excursion (#108), provided the held frames themselves last at
 * least `HOLD_MIN_SECONDS` and stay within `reach` of their own median; the
 * excursion's frames blend from their cleaned positions toward the span median
 * over the `HOLD_BLEND` frames from either held side. A span never crosses the
 * loop's seam.
 *
 * On every held frame of a hold the joint takes its span median. It blends in over
 * the `HOLD_BLEND` (6) frames before (p + w (held − p), w = (6 − k)/6 on the
 * k-th frame before: the 6th stays as cleaned, the frame before is 5/6 of the
 * way) and out over the 6 frames after, mirrored (the frame after is 5/6 of the
 * way, the 6th after stays as cleaned). A blend frame outside the clip, or
 * inside another hold of the same joint, is not touched; where two blends of
 * the same joint meet, the frame takes the one with the larger weight (the
 * earlier hold on a tie). No position is invented: a joint without one on a
 * frame stays without one.
 *
 * A seam is two holds of a joint meeting: the first ending on frame k and the
 * next starting on k + 1 + g, with a gap of g < `HOLD_BLEND` frames between
 * them (0 when they are back to back). Their medians differ, and stepping from
 * one to the other across a frame or a short gap would be a jump. The seam
 * cross-fades over `HOLD_BLEND` + g frames, symmetric about the gap's centre:
 * frames k − 2 … k + 3 + g take m₁ + w (m₂ − m₁) with w = (2j + 1)/(2(6 + g))
 * on the j-th of them (for g = 0: 1/12, 3/12, … 11/12, the blend's 1/6 steps
 * placed symmetric about the seam), so no frame moves more than 1/(6 + g) of the
 * step. The cross-fade is written after the blends, so it replaces them on the
 * gap's frames; a frame outside the two holds and the gap is not touched, nor a
 * frame without a position; where two seams' frames meet (a hold of under 6
 * frames between them), the later seam is written last. Each seam is recorded
 * with the joint, the second hold's first frame, the step |m₂ − m₁| in trunk
 * lengths and the gap.
 *
 * A hold that carries a cross-fade's frames has a non-zero jitter after: the
 * ramp's own curvature, not noise. The lines say "ramp" beside it.
 *
 * Where joints are held, the others are read too, so the lines can say why
 * they were not: the frames any held span covers are joined into regions
 * (overlapping or touching spans), and every run of a region's frames on which
 * a joint has a position and no hold of its own is named with the test it
 * fails over that run — `speed` (its largest median speed there, null where
 * its speed is not known on some frame), else `reach` (its largest distance
 * from its median over the run), else `short` (it passes both, and the run
 * lasts under `HOLD_MIN_SECONDS`; the figure is its seconds), else `span` (it
 * passes all three over the run, and its greedy spans broke elsewhere; the
 * figure is its reach).
 */
/** The face joints (#109): held as one group (all of them or none, over the span where all of them pass), so a piecewise hold does not turn the head. */
export const FACE: readonly Body18[] = ['nose', 'r_eye', 'l_eye', 'r_ear', 'l_ear'];

export function holdStill(series: ReadonlyMap<Body18, Series>, times: readonly number[], trunk: number, speed: number, reach: number, loop: boolean, minSeconds = HOLD_MIN_SECONDS): { held: Map<Body18, Series>; holds: HoldFound[]; unheld: Unheld[]; seams: Seam[] } {
  const n = times.length;
  const names = BODY18.filter((name) => series.has(name));
  const measurements = checkedMeasurements(series, times, trunk, speed, reach, loop, minSeconds, names);
  const { med, secondsOf, spanOf } = measurements;
  const held = new Map<Body18, Series>();
  const holds: HoldFound[] = [];
  const seams: Seam[] = [];
  for (const name of names) {
    const xs = series.get(name)!;
    const sp = med.get(name)!;
    // #109: the face joints (nose, eyes, ears) are held as one group — all of them or none, over the span where all of them pass.
    const group: readonly Body18[] = FACE.includes(name) ? FACE : [name];
    const spans = holdSpans(group, series, measurements, trunk, reach, minSeconds, n);
    const { out, found } = blendHolds(name, xs, spans, spanOf);
    // The seams: two holds back to back, or with a gap of under HOLD_BLEND frames, cross-fade over the
    // HOLD_BLEND + gap frames centred on the gap's centre (one.b − 2 … two.a + 2), after the blends.
    for (let q = 0; q + 1 < found.length; q++) {
      const one = found[q]!;
      const two = found[q + 1]!;
      const gap = two.a - one.b - 1;
      if (gap < 0 || gap >= HOLD_BLEND) continue;
      const step = Math.hypot(two.at[0] - one.at[0], two.at[1] - one.at[1]) / trunk;
      seams.push({ joint: name, frame: two.a, step: finiteHold(step, `${name} frame ${two.a} seam step`), gap });
      const width = HOLD_BLEND + gap;
      for (let j = 0; j < width; j++) {
        const i = one.b - (HOLD_BLEND / 2 - 1) + j;
        if (i < one.a || i > two.b || out[i] === null) continue;
        const w = (2 * j + 1) / (2 * width);
        out[i] = [one.at[0] + w * (two.at[0] - one.at[0]), one.at[1] + w * (two.at[1] - one.at[1])];
      }
    }
    checkPositions(name, out, n);
    held.set(name, out);
    for (const f of found) {
      let fastest = 0;
      for (let i = f.a; i <= f.b; i++) if (xs[i] !== null && sp[i] !== null && sp[i] !== undefined) fastest = Math.max(fastest, sp[i]!);
      const range = (xs2: number[]): [number, number] | null => (xs2.length === 0 ? null : [Math.min(...xs2), Math.max(...xs2)]);
      holds.push({
        joint: name,
        frames: [f.a, f.b],
        excursion: f.exc,
        seconds: secondsOf(f.a, f.b),
        speed: fastest,
        reach: spanOf(name, f.a, f.b)!.reach,
        blendIn: range(f.in),
        blendOut: range(f.out),
        jitter: { before: holdJitter(name, xs, f.a, f.b), after: holdJitter(name, out, f.a, f.b) },
      });
    }
  }
  holds.sort((x, y) => x.frames[0] - y.frames[0] || BODY18.indexOf(x.joint) - BODY18.indexOf(y.joint));
  const unheld = unheldRuns(holds, names, series, measurements, speed, reach, minSeconds);
  seams.sort((x, y) => x.frame - y.frame || BODY18.indexOf(x.joint) - BODY18.indexOf(y.joint));
  return { held, holds, unheld, seams };
}
