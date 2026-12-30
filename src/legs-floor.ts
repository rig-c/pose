import type { LegScale, Side, FreeAnkleShift, AnkleShift, Pt } from './legs-model.ts';
import { FLOOR_SECONDS, percentile, FLOOR_PERCENTILE, SIDES } from './legs-model.ts';
import { Refusal } from './problems.ts';

/**
 * rig-c/pose#237: per side and frame, the free ankle's world y as keyed less
 * its world y with that side's leg segments at the picture's scale — on a frame
 * the side is free (`freeOf`) and at least one of its segments' keyed scale is
 * not the picture's; null on every other frame. `tipY` poses the legs by a
 * scale lookup and returns that side's ankle world y; both poses share every
 * other bone's scale, so the supporting leg cancels.
 */
export function freeAnkleShiftOf(n: number, legScale: readonly LegScale[], freeOf: (i: number) => Side | null, tipY: (i: number, side: Side, scaleOf: (bone: string) => number | null) => number): Record<Side, Array<number | null>> {
  const out: Record<Side, Array<number | null>> = { r: new Array<number | null>(n).fill(null), l: new Array<number | null>(n).fill(null) };
  const sideOf = (ls: LegScale): Side => (ls.joints[0].startsWith('r_') ? 'r' : 'l');
  const byBone = new Map(legScale.map((ls) => [ls.bone, ls]));
  for (let i = 0; i < n; i++) {
    const f = freeOf(i);
    if (f === null) continue;
    const own = legScale.filter((ls) => sideOf(ls) === f);
    if (!own.some((ls) => ls.scale[i] !== ls.picture[i])) continue;
    const keyed = (b: string): number | null => byBone.get(b)?.scale[i] ?? null;
    const picture = (b: string): number | null => {
      const ls = byBone.get(b);
      if (ls === undefined) return null;
      return sideOf(ls) === f ? ls.picture[i]! : ls.scale[i]!;
    };
    out[f][i] = tipY(i, f, keyed) - tipY(i, f, picture);
  }
  return out;
}

/** The frames of `frames` with a shift on `side`, as a `FreeAnkleShift` in that side's rig leg `leg` (world units); null when none has one. */
export function shiftOver(side: Side, frames: readonly number[], shift: Record<Side, ReadonlyArray<number | null>>, leg: number): FreeAnkleShift | null {
  const hit = frames.filter((i) => shift[side][i] !== null && shift[side][i] !== undefined);
  if (hit.length === 0) return null;
  const vs = hit.map((i) => shift[side][i]!);
  const up = Math.max(0, ...vs);
  const down = Math.max(0, ...vs.map((v) => -v));
  const of = (u: number): AnkleShift => {
    const legLengths = u / leg;
    if (!(leg > 0) || !Number.isFinite(leg) || !Number.isFinite(legLengths)) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `side "${side}" has a ${u}-unit ankle shift and a setup hip-to-ankle length of ${leg}; the shift needs a finite ratio to a positive setup length` }]);
    }
    return { units: u, legLengths };
  };
  return { side, frames: runsOf(hit), count: hit.length, above: vs.some((v) => v > 0) ? of(up) : null, below: vs.some((v) => v < 0) ? of(down) : null };
}

/** Consecutive runs of a sorted list of frames. */
function runsOf(xs: readonly number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const x of xs) {
    const last = out[out.length - 1];
    if (last !== undefined && last[1] === x - 1) last[1] = x;
    else out.push([x, x]);
  }
  return out;
}

export function runs(flags: readonly boolean[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue;
    let j = i;
    while (j + 1 < flags.length && flags[j + 1]) j++;
    out.push([i, j]);
    i = j;
  }
  return out;
}

/** Each frame's rolling floor of a picture-y series: its `FLOOR_PERCENTILE` over the frames within ± `FLOOR_SECONDS`. */
export function rollingFloor(ys: readonly number[], times: readonly number[]): number[] {
  // Sorted frame times give a monotone inclusive window. Keep the original
  // subtraction at both edges and the original sample order for percentile.
  let ordered = times.length >= ys.length;
  for (let i = 0; ordered && i < ys.length; i++) {
    ordered = Number.isFinite(times[i]) && (i === 0 || times[i]! >= times[i - 1]!);
  }
  let left = 0;
  let right = 0;
  return ys.map((_, i) => {
    if (ordered) {
      while (left < i && Math.abs(times[left]! - times[i]!) > FLOOR_SECONDS + 1e-9) left++;
      while (right < ys.length && Math.abs(times[right]! - times[i]!) <= FLOOR_SECONDS + 1e-9) right++;
      return percentile(ys.slice(left, right), FLOOR_PERCENTILE);
    }
    const w: number[] = [];
    for (let j = 0; j < ys.length; j++) if (Math.abs(times[j]! - times[i]!) <= FLOOR_SECONDS + 1e-9) w.push(ys[j]!);
    return percentile(w, FLOOR_PERCENTILE);
  });
}

/** Each side's ankle range relative to its hip, px, x and y (5th to 95th percentile). */
export function rangeOf(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>): Record<Side, { x: number; y: number }> {
  const span = (xs: number[]) => percentile(xs, 0.95) - percentile(xs, 0.05);
  const out = {} as Record<Side, { x: number; y: number }>;
  for (const s of SIDES) out[s] = { x: span(ankle[s].map((a, i) => a[0] - hip[s][i]![0])), y: span(ankle[s].map((a, i) => a[1] - hip[s][i]![1])) };
  return out;
}

/** rig-c/pose#379: the hips' ground speed — the median vertical step of mid_hip over the steps outside every jump, picture px a frame (0 with none). */
export function hipStepOf(hip: Record<Side, readonly Pt[]>, jumps: readonly (readonly [number, number])[]): number {
  const n = hip.r.length;
  const jump = new Array<boolean>(n).fill(false);
  for (const [a, b] of jumps) for (let i = a; i <= b; i++) jump[i] = true;
  const steps: number[] = [];
  for (let i = 1; i < n; i++) {
    if (jump[i] || jump[i - 1]) continue;
    steps.push((hip.r[i]![1] + hip.l[i]![1]) / 2 - (hip.r[i - 1]![1] + hip.l[i - 1]![1]) / 2);
  }
  return steps.length === 0 ? 0 : percentile(steps, 0.5);
}
