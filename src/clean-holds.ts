import { type Body18, BODY18 } from './joints.ts';
import {
  type Series,
  HOLD_MIN_SECONDS,
  type HoldFound,
  type Unheld,
  type Seam,
  HOLD_SPEED_WINDOW,
  type Pt,
  HOLD_EXCURSION,
  HOLD_BLEND,
} from './clean-model.ts';
import { windowAt, median1, jitterOf } from './clean-filters.ts';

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
  const endOf = (i: number): number => (i + 1 < n ? times[i + 1]! : n > 1 ? 2 * times[i]! - times[i - 1]! : times[i]!);
  const secondsOf = (a: number, b: number): number => Math.round((endOf(b) - times[a]!) * 1e6) / 1e6;
  const med = new Map<Body18, Array<number | null>>();
  const stillByJoint = new Map<Body18, boolean[]>();
  for (const name of names) {
    const xs = series.get(name)!;
    const v: Array<number | null> = xs.map((p, i) => {
      if (p === null || n < 2) return null;
      if (!loop && i === 0) return null;
      const q = xs[(i - 1 + n) % n];
      if (q === null || q === undefined) return null;
      return Math.hypot(p[0] - q[0], p[1] - q[1]) / trunk;
    });
    const sp = v.map((_, i) => {
      const w = windowAt(i, n, HOLD_SPEED_WINDOW, loop).map((j) => v[j]).filter((x): x is number => x !== null && x !== undefined);
      return w.length === 0 ? null : median1(w);
    });
    med.set(name, sp);
    stillByJoint.set(name, xs.map((p, i) => p !== null && sp[i] !== null && sp[i] !== undefined && sp[i]! < speed));
  }
  /** One joint's distance (largest) from its per-coordinate median over a..b, trunk lengths, and that median; null where it has no position there. */
  const spanOf = (name: Body18, a: number, b: number): { reach: number; at: Pt } | null => {
    const s = series.get(name);
    if (s === undefined) return null;
    const pts = s.slice(a, b + 1).filter((p): p is Pt => p !== null);
    if (pts.length === 0) return null;
    const m: Pt = [median1(pts.map((p) => p[0])), median1(pts.map((p) => p[1]))];
    let worst = 0;
    for (const p of pts) worst = Math.max(worst, Math.hypot(p[0] - m[0], p[1] - m[1]) / trunk);
    return { reach: worst, at: m };
  };
  const held = new Map<Body18, Series>();
  const holds: HoldFound[] = [];
  const seams: Seam[] = [];
  for (const name of names) {
    const xs = series.get(name)!;
    const sp = med.get(name)!;
    // #109: the face joints (nose, eyes, ears) are held as one group — all of them or none, over the span where all of them pass.
    const group: readonly Body18[] = FACE.includes(name) ? FACE : [name];
    const still = Array.from({ length: n }, (_, i) => group.every((g) => stillByJoint.get(g)?.[i] === true));
    const spans: Array<{ a: number; b: number; exc: [number, number] | null }> = [];
    let s = 0;
    while (s < n) {
      if (!still[s]) {
        s++;
        continue;
      }
      let e = s;
      while (e + 1 < n && still[e + 1] && group.every((g) => spanOf(g, s, e + 1)!.reach <= reach)) e++;
      if (secondsOf(s, e) >= minSeconds - 1e-9) {
        spans.push({ a: s, b: e, exc: null });
        s = e + 1;
      } else s++;
    }
    // #108: a still run not held above that fails the reach only on one interior run of ≤ HOLD_EXCURSION frames
    // stays held around that excursion, provided the held frames themselves last ≥ minSeconds and stay within reach.
    const coveredByPass1 = (i: number) => spans.some((x) => i >= x.a && i <= x.b);
    let u = 0;
    while (u < n) {
      if (!still[u] || coveredByPass1(u)) {
        u++;
        continue;
      }
      let v = u;
      while (v + 1 < n && still[v + 1] && !coveredByPass1(v + 1)) v++;
      if (secondsOf(u, v) >= minSeconds - 1e-9) {
        const ats = new Map(group.map((g) => [g, spanOf(g, u, v)!.at]));
        let e0 = -1;
        let e1 = -1;
        let single = true;
        for (let i = u; i <= v; i++) {
          const over = group.some((g) => {
            const p = series.get(g)![i]!;
            const at = ats.get(g)!;
            return Math.hypot(p[0] - at[0], p[1] - at[1]) / trunk > reach;
          });
          if (over) {
            if (e0 === -1) e0 = i;
            else if (i > e1 + 1) {
              single = false;
              break;
            }
            e1 = i;
          }
        }
        if (single && e0 > u && e1 < v && e1 - e0 + 1 <= HOLD_EXCURSION && secondsOf(u, e0 - 1) + secondsOf(e1 + 1, v) >= minSeconds - 1e-9) {
          const ok = group.every((g) => {
            const kept = series.get(g)!.slice(u, v + 1).filter((p, k): p is Pt => p !== null && (u + k < e0 || u + k > e1));
            const km: Pt = [median1(kept.map((p) => p[0])), median1(kept.map((p) => p[1]))];
            return kept.every((p) => Math.hypot(p[0] - km[0], p[1] - km[1]) / trunk <= reach);
          });
          if (ok) spans.push({ a: u, b: v, exc: [e0, e1] });
        }
      }
      u = v + 1;
    }
    spans.sort((x, y) => x.a - y.a);
    const out: Series = xs.map((p) => (p === null ? null : [p[0], p[1]] as Pt));
    const inHold = (i: number) => spans.some(({ a, b, exc }) => i >= a && i <= b && (exc === null || i < exc[0] || i > exc[1]));
    // The blends: on each frame outside a hold, the largest weight any hold of this joint gives it (the earlier hold on a tie).
    const blend = new Map<number, { w: number; at: Pt }>();
    const found: Array<{ a: number; b: number; exc: [number, number] | null; at: Pt; in: number[]; out: number[] }> = [];
    for (const { a, b, exc } of spans) {
      const { at } = spanOf(name, a, b)!;
      const ins: number[] = [];
      const outs: number[] = [];
      for (let k = 1; k < HOLD_BLEND; k++) {
        const w = (HOLD_BLEND - k) / HOLD_BLEND;
        for (const [i, list] of [[a - k, ins], [b + k, outs]] as const) {
          if (i < 0 || i >= n || inHold(i)) continue;
          list.push(i);
          const was = blend.get(i);
          if (was === undefined || w > was.w) blend.set(i, { w, at });
        }
      }
      if (exc !== null) {
        const [e0, e1] = exc;
        for (let k = 1; k < HOLD_BLEND; k++) {
          const w = (HOLD_BLEND - k) / HOLD_BLEND;
          for (const i of [e0 - 1 + k, e1 + 1 - k]) {
            if (i < e0 || i > e1) continue;
            const was = blend.get(i);
            if (was === undefined || w > was.w) blend.set(i, { w, at });
          }
        }
      }
      found.push({ a, b, exc, at, in: ins, out: outs });
    }
    for (const { a, b, exc, at } of found) {
      for (let i = a; i <= b; i++) {
        if (exc !== null && i >= exc[0] && i <= exc[1]) continue;
        if (out[i] !== null) out[i] = [at[0], at[1]];
      }
    }
    for (const [i, { w, at }] of blend) {
      const p = xs[i];
      if (p === null || p === undefined) continue;
      out[i] = [p[0] + w * (at[0] - p[0]), p[1] + w * (at[1] - p[1])];
    }
    // The seams: two holds back to back, or with a gap of under HOLD_BLEND frames, cross-fade over the
    // HOLD_BLEND + gap frames centred on the gap's centre (one.b − 2 … two.a + 2), after the blends.
    for (let q = 0; q + 1 < found.length; q++) {
      const one = found[q]!;
      const two = found[q + 1]!;
      const gap = two.a - one.b - 1;
      if (gap < 0 || gap >= HOLD_BLEND) continue;
      seams.push({ joint: name, frame: two.a, step: Math.hypot(two.at[0] - one.at[0], two.at[1] - one.at[1]) / trunk, gap });
      const width = HOLD_BLEND + gap;
      for (let j = 0; j < width; j++) {
        const i = one.b - (HOLD_BLEND / 2 - 1) + j;
        if (i < one.a || i > two.b || out[i] === null) continue;
        const w = (2 * j + 1) / (2 * width);
        out[i] = [one.at[0] + w * (two.at[0] - one.at[0]), one.at[1] + w * (two.at[1] - one.at[1])];
      }
    }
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
        jitter: { before: jitterOf([xs.slice(f.a, f.b + 1)], false).value, after: jitterOf([out.slice(f.a, f.b + 1)], false).value },
      });
    }
  }
  holds.sort((x, y) => x.frames[0] - y.frames[0] || BODY18.indexOf(x.joint) - BODY18.indexOf(y.joint));
  const unheld: Unheld[] = [];
  for (const [a, b] of holdRegions(holds)) {
    for (const name of names) {
      const xs = series.get(name)!;
      const sp = med.get(name)!;
      const covered = (i: number) => holds.some((h) => h.joint === name && i >= h.frames[0] && i <= h.frames[1]);
      const runs: Array<[number, number]> = [];
      for (let i = a; i <= b; i++) {
        if (xs[i] === null || covered(i)) continue;
        const last = runs[runs.length - 1];
        if (last !== undefined && last[1] === i - 1) last[1] = i;
        else runs.push([i, i]);
      }
      for (const [s0, s1] of runs) {
        let fastest: number | null = 0;
        for (let i = s0; i <= s1; i++) {
          const v = sp[i];
          if (v === null || v === undefined) {
            fastest = null;
            break;
          }
          fastest = Math.max(fastest, v);
        }
        const r = spanOf(name, s0, s1)!;
        const seconds = secondsOf(s0, s1);
        if (fastest === null || fastest >= speed) unheld.push({ joint: name, frames: [s0, s1], test: 'speed', value: fastest });
        else if (r.reach > reach) unheld.push({ joint: name, frames: [s0, s1], test: 'reach', value: r.reach });
        else if (seconds < minSeconds - 1e-9) unheld.push({ joint: name, frames: [s0, s1], test: 'short', value: seconds });
        else unheld.push({ joint: name, frames: [s0, s1], test: 'span', value: r.reach });
      }
    }
  }
  unheld.sort((x, y) => x.frames[0] - y.frames[0] || BODY18.indexOf(x.joint) - BODY18.indexOf(y.joint));
  seams.sort((x, y) => x.frame - y.frame || BODY18.indexOf(x.joint) - BODY18.indexOf(y.joint));
  return { held, holds, unheld, seams };
}

/** The regions the holds cover: their spans joined where they overlap or touch, in frame order. */
export function holdRegions(holds: ReadonlyArray<{ frames: readonly [number, number] }>): Array<[number, number]> {
  const spans = holds.map((h) => [h.frames[0], h.frames[1]] as [number, number]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const [a, b] of spans) {
    const last = out[out.length - 1];
    if (last !== undefined && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
