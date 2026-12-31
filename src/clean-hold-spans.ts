import type { Body18 } from './joints.ts';
import { HOLD_EXCURSION, HOLD_SPEED_WINDOW, type Pt, type Series } from './clean-model.ts';
import { median1, windowAt } from './clean-filters.ts';

export function holdMeasurements(series: ReadonlyMap<Body18, Series>, times: readonly number[], trunk: number, speed: number, loop: boolean, names: readonly Body18[]) {
  const n = times.length;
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
  return { med, stillByJoint, secondsOf, spanOf };
}

export function holdSpans(
  group: readonly Body18[], series: ReadonlyMap<Body18, Series>,
  measurements: ReturnType<typeof holdMeasurements>,
  trunk: number, reach: number, minSeconds: number, n: number,
) {
  const { stillByJoint, secondsOf, spanOf } = measurements;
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
  return spans;
}
