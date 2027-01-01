import { type Series, type Pt, SPIKE_WINDOW, ORDER } from './clean-model.ts';
import { Refusal } from './problems.ts';

/**
 * rig-c/pose#288: a pelvis track smoothed as its own track — the quadratic
 * Savitzky–Golay over `window` frames (circular with loop), on the frames that
 * carry a reading; a declined frame (null) stays null and is not read. The angles
 * are taken about the first reading (each brought within ±180° of it) so a track
 * near ±180° (a figure facing away) is smoothed without the wrap, and wrapped
 * back into (-180, 180] after.
 */
export function smoothPelvis(tilt: ReadonlyArray<number | null>, window: number, loop: boolean): Array<number | null> {
  let first: number | undefined;
  const wrap = (d: number) => {
    let x = d % 360;
    if (x > 180) x -= 360;
    if (x <= -180) x += 360;
    return x;
  };
  const about: Series = Array.from({ length: tilt.length }, (_, frame): Pt | null => {
    const value = Object.hasOwn(tilt, frame) ? tilt[frame] : undefined;
    if (value === null) return null;
    if (value === undefined || !Number.isFinite(value) || value <= -180 || value > 180) {
      throw new Refusal([{ code: 'POSE_PELVIS', text: `frame ${frame} pelvis tilt is ${value}; expected its own finite reading in (-180, 180] degrees or an explicit null` }]);
    }
    first ??= value;
    return [first + wrap(value - first), 0];
  });
  return savitzkyGolay(about, window, loop).map((q) => (q === null ? null : wrap(q[0])));
}

/**
 * The windows `clean` accepts: 1, or odd and ≥ 5. A window of 3 is refused:
 * a quadratic fitted through 3 points passes through all three, so it would
 * change nothing (and at the ends the window cut to 2 frames is a line through
 * both). An even window has no centre frame.
 */
export function windowProblem(flag: string, n: number): string | null {
  if (!Number.isInteger(n) || n < 1) return `${flag} is "${n}"; it must be 1 (none) or an odd whole number ≥ 5`;
  if (n === 3) return `${flag} is "3"; a quadratic fitted through 3 points passes through all three, so a window of 3 changes nothing — it must be 1 (none) or an odd whole number ≥ 5`;
  if (n % 2 === 0) return `${flag} is "${n}"; an even window has no centre frame — it must be 1 (none) or an odd whole number ≥ 5`;
  return null;
}

function halfWidth(window: number): number {
  if (!Number.isSafeInteger(window) || window < 1 || window % 2 === 0) {
    throw new Refusal([{ code: 'CLEAN_WINDOW', text: `filter window is ${window}; expected a positive odd number of frames` }]);
  }
  return Math.floor(window / 2);
}

/** The frame offsets of a centred window at frame i over n frames: wrapped with loop, cut at the ends without. */
export function windowAt(i: number, n: number, size: number, loop: boolean): number[] {
  const h = halfWidth(size);
  if (n === 0) return [];
  if (!Number.isInteger(n) || n < 0 || n >= 2 ** 32 || !Number.isInteger(i) || i < 0 || i >= n) {
    throw new Refusal([{ code: 'CLEAN_WINDOW', text: `window centre is frame ${i} of ${n}; expected an integer index inside a frame array` }]);
  }
  if (loop && size >= 2 ** 32) {
    throw new Refusal([{ code: 'CLEAN_WINDOW', text: `circular window has ${size} frames; the frame indices must fit in an array` }]);
  }
  const out: number[] = [];
  const from = loop ? i - h : Math.max(0, i - h);
  const to = loop ? i + h : Math.min(n - 1, i + h);
  for (let j = from; j <= to; j++) {
    out.push(loop ? ((j % n) + n) % n : j);
  }
  return out;
}

export function median1(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The per-coordinate median of a joint's positions over the window around i; null when it has none there. */
export function medianAt(xs: Series, i: number, size: number, loop: boolean): Pt | null {
  const pts = windowAt(i, xs.length, size, loop).map((j) => xs[j]).filter((p): p is Pt => p !== null && p !== undefined);
  if (pts.length === 0) return null;
  return [median1(pts.map((p) => p[0])), median1(pts.map((p) => p[1]))];
}

/** Whether the spike step tests frame i: under loop always; without it, only where no clip end cuts the window. */
export function testedAt(i: number, n: number, loop: boolean, size = SPIKE_WINDOW): boolean {
  const h = Math.floor(size / 2);
  return loop ? n >= size : i - h >= 0 && i + h < n;
}

/**
 * Spikes on one joint: every frame where it lies more than `limit` px from its
 * `size`-frame median (read from `xs`, not from a replaced value). Returns the
 * frames, each with its median and distance; `xs` is not changed.
 */
export function spikesOf(xs: Series, limit: number, loop: boolean, size = SPIKE_WINDOW): Array<{ frame: number; at: Pt; off: number }> {
  const out: Array<{ frame: number; at: Pt; off: number }> = [];
  xs.forEach((p, i) => {
    if (p === null || !testedAt(i, xs.length, loop, size)) return;
    const m = medianAt(xs, i, size, loop)!;
    const off = Math.hypot(p[0] - m[0], p[1] - m[1]);
    if (off > limit) out.push({ frame: i, at: m, off });
  });
  return out;
}

/**
 * Savitzky–Golay, centred: at each frame with a position, the least-squares
 * polynomial of degree `ORDER` (2) through the window's frames that have one,
 * read at that frame. With `loop` the window wraps; without it, it is cut at
 * the ends. Fewer than three points drop the degree to fit them exactly. A
 * polynomial of degree ≤ 2 passes through unchanged; a window of 1 is the input.
 */
export function savitzkyGolay(xs: Series, window: number, loop: boolean): Series {
  const half = halfWidth(window);
  const n = xs.length;
  for (let i = 0; i < n; i++) {
    const p = Object.hasOwn(xs, i) ? xs[i] : undefined;
    if (p === null) continue;
    if (!Array.isArray(p) || p.length !== 2 || !Object.hasOwn(p, 0) || !Object.hasOwn(p, 1) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      throw new Refusal([{ code: 'POSE_JOINT_AT', text: `smoothing frame ${i} has position (${p?.[0]}, ${p?.[1]}); expected its own finite picture coordinates or an explicit null` }]);
    }
  }
  // Cut non-circular windows to the clip before iterating. Bit shifts
  // would truncate a valid wide window to a signed 32-bit integer.
  const h = loop ? half : Math.min(half, n - 1);
  const cache = new Map<string, number[]>();
  return Array.from({ length: n }, (_, i): Pt | null => {
    const p = xs[i]!;
    if (p === null) return null;
    if (window === 1) return [p[0], p[1]];
    const us: number[] = [];
    const at: Pt[] = [];
    for (let u = -h; u <= h; u++) {
      let j = i + u;
      if (loop) j = ((j % n) + n) % n;
      else if (j < 0 || j >= n) continue;
      const q = xs[j];
      if (q === null || q === undefined) continue;
      us.push(u);
      at.push(q);
    }
    const key = us.join(',');
    let w = cache.get(key);
    if (w === undefined) {
      w = sgWeights(us, Math.min(ORDER, us.length - 1));
      cache.set(key, w);
    }
    let x = 0;
    let y = 0;
    w.forEach((c, k) => {
      x += c * at[k]![0];
      y += c * at[k]![1];
    });
    return [x, y];
  });
}

/** The weights that read a least-squares polynomial of degree q over the offsets `us` at offset 0. */
function sgWeights(us: readonly number[], q: number): number[] {
  const m = q + 1;
  // Normal equations: A[j][l] = Σ u^(j+l); solve A z = e0, then w(u) = Σ z_j u^j.
  const A = Array.from({ length: m }, (_, j) => Array.from({ length: m + 1 }, (_, l) => {
    if (l === m) return j === 0 ? 1 : 0;
    let s = 0;
    for (const u of us) s += u ** (j + l);
    return s;
  }));
  for (let c = 0; c < m; c++) {
    let piv = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[piv]![c]!)) piv = r;
    [A[c], A[piv]] = [A[piv]!, A[c]!];
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = A[r]![c]! / A[c]![c]!;
      for (let l = c; l <= m; l++) A[r]![l]! -= f * A[c]![l]!;
    }
  }
  const z = A.map((row, j) => row[m]! / row[j]!);
  return us.map((u) => z.reduce((s, zj, j) => s + zj * u ** j, 0));
}

/** Mean |second difference| of y, px/f², over every series and every three consecutive frames with a position (wrapping with loop). */
export function jitterOf(all: readonly Series[], loop: boolean): { value: number | null; triples: number } {
  let sum = 0;
  let count = 0;
  for (const xs of all) {
    const n = xs.length;
    for (let i = 0; i < n; i++) {
      if (!loop && (i === 0 || i === n - 1)) continue;
      if (loop && n < 3) continue;
      const a = xs[(i - 1 + n) % n];
      const b = xs[i];
      const c = xs[(i + 1) % n];
      if (a === null || b === null || c === null || a === undefined || b === undefined || c === undefined) continue;
      sum += Math.abs(c[1] - 2 * b[1] + a[1]);
      count++;
    }
  }
  return { value: count === 0 ? null : sum / count, triples: count };
}
