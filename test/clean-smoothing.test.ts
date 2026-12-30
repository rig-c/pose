import { afterEach, describe, expect, test } from 'bun:test';
import { BODY18 } from '../src/joints.ts';
import { clean, jitterOf, LEGS, savitzkyGolay, type Series } from '../src/clean.ts';
import { type PoseSequence } from '../src/pose.ts';
import { cleanup, type Pt, type Wave, SMOOTH, seqDoc, seqOf, atOf } from './clean-fixture.ts';

afterEach(cleanup);

describe('smoothing: a quadratic Savitzky–Golay per joint (moved here from retarget, #67)', () => {
  /** A deterministic uniform noise in [−1, 1] (a linear congruential generator). */
  const noise = (seed: number) => {
    let x = seed >>> 0;
    return (): number => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return (x / 2 ** 32) * 2 - 1;
    };
  };
  const quadratic = (u: number): Pt => [-0.3 * u ** 2 + 2 * u + 5, 0.02 * u ** 2 + u];

  // Moved from retarget.test.ts's "a cubic passes through unchanged": the filter is a quadratic now (the card).
  test('a quadratic passes through unchanged, ends included, at every window, and across a gap', () => {
    const xs: Series = Array.from({ length: 40 }, (_, u) => quadratic(u));
    for (const w of [1, 5, 7, 9, 11]) {
      const out = savitzkyGolay(xs, w, false);
      const worst = Math.max(...out.map((p, i) => Math.hypot(p![0] - xs[i]![0], p![1] - xs[i]![1])));
      expect(worst).toBeLessThan(1e-6);
    }
    const gappy: Series = xs.map((p, i) => (i === 10 || i === 11 || i === 30 ? null : p));
    const out = savitzkyGolay(gappy, 7, false);
    expect(out[10]).toBeNull();
    expect(Math.max(...out.map((p, i) => (p === null ? 0 : Math.hypot(p[0] - xs[i]![0], p[1] - xs[i]![1]))))).toBeLessThan(1e-6);
  });

  // Moved from retarget.test.ts: a centred quadratic has the centred cubic's weights, so the same gains hold.
  test('noise around a quadratic: its variance drops to about the filter\'s gain (0.486 at 5, 0.255 at 9)', () => {
    const rnd = noise(8);
    const n = 400;
    const base = Array.from({ length: n }, (_, u) => quadratic(u / 10));
    const e: Pt[] = base.map(() => [rnd(), rnd()]);
    const noisy: Series = base.map((p, i): Pt => [p[0] + e[i]![0], p[1] + e[i]![1]]);
    const variance = (pts: Pt[]) => pts.reduce((s, p) => s + p[0] ** 2 + p[1] ** 2, 0) / pts.length;
    const before = variance(e);
    const ratio = (w: number) => variance(savitzkyGolay(noisy, w, false).map((p, i): Pt => [p![0] - base[i]![0], p![1] - base[i]![1]])) / before;
    expect(ratio(5)).toBeLessThan(0.6);
    expect(ratio(9)).toBeLessThan(0.35);
    expect(ratio(9)).toBeLessThan(ratio(5));
    expect(ratio(1)).toBeCloseTo(1, 12);
  });

  // Moved from retarget.test.ts unchanged in meaning.
  test('a centred filter keeps a peak in time: a symmetric bump\'s top stays on its frame', () => {
    const xs: Series = Array.from({ length: 41 }, (_, i): Pt => [Math.exp(-(((i - 20) / 3) ** 2)), 0]);
    const out = savitzkyGolay(xs, 7, false);
    const top = out.reduce((b, p, i) => (p![0] > out[b]![0] ? i : b), 0);
    expect(top).toBe(20);
  });

  test('the legs (hips, knees, ankles) take --legs, every other joint --rest', () => {
    expect(LEGS).toEqual(['r_hip', 'r_knee', 'r_ankle', 'l_hip', 'l_knee', 'l_ankle']);
    const rnd = noise(3);
    const input = seqOf(seqDoc(40, (k, i) => [SMOOTH(k, i)[0] + 3 * rnd(), SMOOTH(k, i)[1] + 3 * rnd()]));
    const c = clean(input, { loop: false, legs: 1, rest: 7 }, undefined, 'mem');
    for (const name of BODY18) {
      const changed = Array.from({ length: 40 }, (_, i) => atOf(c.seq, i, name)![1] !== atOf(input, i, name)![1]).some(Boolean);
      expect([name, changed]).toEqual([name, !LEGS.includes(name)]);
    }
  });
});

describe('--loop: the windows wrap, and the floor is re-pinned', () => {
  const N = 32;
  /** One gait-like cycle: every joint swings on a whole period, the ankles 30 px up and down. */
  const CYCLE: Wave = (k, i) => [10 * Math.sin((2 * Math.PI * i) / N + k), (k === 10 || k === 13 ? 30 : 8) * Math.sin((2 * Math.PI * i) / N + 0.3 * k)];
  const amplitude = (s: PoseSequence, name: string, from = 0, to = N - 1): number => {
    const ys = Array.from({ length: to - from + 1 }, (_, u) => atOf(s, from + u, name)![1]);
    return Math.max(...ys) - Math.min(...ys);
  };

  test('a periodic signal keeps its amplitude within 2% under --loop; the control without it is cut at the ends', () => {
    const input = seqOf(seqDoc(N, CYCLE));
    const looped = clean(input, { loop: true, legs: 5, rest: 7 }, undefined, 'mem');
    const open = clean(input, { loop: false, legs: 5, rest: 7 }, undefined, 'mem');
    for (const name of ['r_wrist', 'r_ankle', 'nose'] as const) {
      const a0 = amplitude(input, name);
      const a1 = amplitude(looped.seq, name);
      expect(Math.abs(a1 / a0 - 1)).toBeLessThan(0.02);
    }
    // The control: the same interior, different ends. Frames ≥ 3 from either end see a whole window in both runs
    // (the looped run's floor shift, one constant in y, taken out).
    const shift = looped.floor!.shift;
    for (let i = 0; i < N; i++) {
      const p = atOf(looped.seq, i, 'r_wrist')!;
      const a: Pt = [p[0], p[1] - shift];
      const b = atOf(open.seq, i, 'r_wrist')!;
      if (i >= 3 && i <= N - 4) expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-9);
    }
    // At the ends the cut window fits fewer frames: the first and last frames are not the circular result.
    for (const i of [0, N - 1]) {
      const p = atOf(looped.seq, i, 'r_wrist')!;
      const a: Pt = [p[0], p[1] - shift];
      const b = atOf(open.seq, i, 'r_wrist')!;
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(1e-3);
    }
    // And the end of the open run is closer to the input than the circular run is (a shrunk window smooths less).
    const rnd = noise(5);
    const noisy = seqOf(seqDoc(N, (k, i) => [CYCLE(k, i)[0] + 4 * rnd(), CYCLE(k, i)[1] + 4 * rnd()]));
    const lj = clean(noisy, { loop: true, legs: 5, rest: 7 }, undefined, 'mem').record.jitter;
    const oj = clean(noisy, { loop: false, legs: 5, rest: 7 }, undefined, 'mem').record.jitter;
    expect(lj.after!).toBeLessThan(lj.before!);
    expect(oj.after!).toBeLessThan(oj.before!);
  });

  test('the floor: the lowest ankle over the cycle is at its height before smoothing; the figure moves by one constant', () => {
    const rnd = noise(11);
    const input = seqOf(seqDoc(N, (k, i) => [CYCLE(k, i)[0] + 3 * rnd(), CYCLE(k, i)[1] + 3 * rnd()]));
    const c = clean(input, { loop: true, legs: 5, rest: 7 }, undefined, 'mem');
    const lowest = (s: PoseSequence) => Math.max(...Array.from({ length: N }, (_, i) => Math.max(atOf(s, i, 'r_ankle')![1], atOf(s, i, 'l_ankle')![1])));
    expect(c.floor).not.toBeNull();
    expect(Math.abs(lowest(c.seq) - lowest(input))).toBeLessThan(1e-9);
    expect(Math.abs(c.floor!.shift)).toBeGreaterThan(1e-3);
    // Control: without --loop nothing is re-pinned.
    expect(clean(input, { loop: false, legs: 5, rest: 7 }, undefined, 'mem').floor).toBeNull();
  });

  function noise(seed: number) {
    let x = seed >>> 0;
    return (): number => {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      return (x / 2 ** 32) * 2 - 1;
    };
  }
});

describe('jitter: the mean |second difference| of y, px/f²', () => {
  test('a known figure: y = i² has second difference 2 everywhere; a still joint 0; wrapping only with loop', () => {
    const square: Series = Array.from({ length: 10 }, (_, i): Pt => [0, i * i]);
    const still: Series = Array.from({ length: 10 }, (): Pt => [0, 7]);
    expect(jitterOf([square], false)).toEqual({ value: 2, triples: 8 });
    expect(jitterOf([square, still], false)).toEqual({ value: 1, triples: 16 });
    // A gap removes the three triples that need it.
    expect(jitterOf([square.map((p, i) => (i === 5 ? null : p))], false)).toEqual({ value: 2, triples: 5 });
    // With loop the two wrapping triples count: |81 - 0 - 0 ...| at the seam.
    expect(jitterOf([square], true).triples).toBe(10);
    expect(jitterOf([[[0, 1], [0, 2]]], false)).toEqual({ value: null, triples: 0 });
  });
});
