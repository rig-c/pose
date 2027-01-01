import type { AlternateSet } from './map.ts';
import { bridgeSame } from './switch-spans.ts';

interface Layer {
  isFront: (a: AlternateSet) => boolean;
  isBehind: (a: AlternateSet) => boolean;
}

/** #136: drop a short front-set window between two behind-set windows. */
export function dropShortFront(pick: Array<AlternateSet | null>, layer: Layer, spanInputs: Parameters<typeof bridgeSame>[1]): void {
  const { n, times, duration, distances, opts } = spanInputs;
  let dropped = false;
  for (let i = 0; i < n;) {
    const a = pick[i] ?? null;
    let j = i;
    while (j + 1 < n && (pick[j + 1] ?? null) === a) j++;
    if (a !== null && layer.isFront(a)) {
      let p = i - 1;
      while (p >= 0 && (pick[p] ?? null) === null) p--;
      let q = j + 1;
      while (q < n && (pick[q] ?? null) === null) q++;
      const prev = p >= 0 ? (pick[p] ?? null) : null;
      const next = q < n ? (pick[q] ?? null) : null;
      const to = j + 1 < n ? times[j + 1]! : duration;
      if (prev !== null && next !== null && layer.isBehind(prev) && layer.isBehind(next) && to - times[i]! < 2 * opts.switchMin - 1e-9) {
        let fill: AlternateSet | null = null;
        if (prev === next && p === i - 1 && q === j + 1) {
          const row = distances.get(prev.name)!;
          fill = prev;
          for (let k = i; k <= j; k++) {
            if (row[k]! > opts.switchTolerance) {
              fill = null;
              break;
            }
          }
        }
        for (let k = i; k <= j; k++) pick[k] = fill;
        dropped = true;
      }
    }
    i = j + 1;
  }
  if (dropped) bridgeSame(pick, spanInputs);
}
