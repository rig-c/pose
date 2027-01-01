import type { AlternateSet } from './map.ts';
import type { SwitchOptions } from './switch-types.ts';

interface SpanInputs {
  n: number;
  times: readonly number[];
  duration: number;
  opts: SwitchOptions;
  hyst: number;
  distances: ReadonlyMap<string, readonly number[]>;
  byChain: ReadonlyMap<string, ReadonlyMap<string, readonly number[]>>;
  droppedOn: ReadonlyMap<string, boolean[]>;
}

// A gap shorter than the minimum span between two runs of one set is that set
// too: the base art flashing for a frame between them is the flicker the
// minimum span exists to prevent (measured on the dancer: one-frame breaks at
// a blurred frame inside a span of one set).
export function bridgeSame(arr: Array<AlternateSet | null>, { n, times, opts }: SpanInputs): void {
  for (let i = 0; i < n;) {
    const a = arr[i];
    let j = i;
    while (j + 1 < n && arr[j + 1] === a) j++;
    const before = i > 0 ? arr[i - 1] : null;
    const after = j + 1 < n ? arr[j + 1] : null;
    if (before !== null && before !== undefined && before === after && a !== before) {
      const gap = times[j + 1]! - times[i]!;
      if (gap < opts.switchMin - 1e-9) for (let k = i; k <= j; k++) arr[k] = before;
    }
    i = j + 1;
  }
}

/** Apply the minimum span and leave hysteresis before the front/behind rule. */
export function filterSwitchSpans(pick: Array<AlternateSet | null>, input: SpanInputs): void {
  const { n, times, duration, opts, hyst, distances, byChain, droppedOn } = input;
  bridgeSame(pick, input);
  // #180: hysteresis on leaving a set — bridge internal excursions that stay within
  // tolerance + hyst (never exceeding tolerance + hyst for >= switchMin), then drop
  // runs shorter than switchMin, then hold trailing shelves within tolerance + hyst.
  const useHyst = (a: AlternateSet) =>
    hyst > 0 && (opts.switchHysteresis !== undefined || (a.chains.length >= 2 && opts.shortInfo !== undefined));
  if (hyst > 0) {
    const allowedOn = (a: AlternateSet, k: number) => a.frames === null || a.frames.some(([f, l]) => k >= f && k <= l);
    for (let i = 0; i < n;) {
      const a = pick[i];
      let j = i;
      while (j + 1 < n && pick[j + 1] === a) j++;
      const before = i > 0 ? pick[i - 1] : null;
      const after = j + 1 < n ? pick[j + 1] : null;
      if (a === null && before !== null && before !== undefined && before === after && useHyst(before)) {
        const ds = distances.get(before.name)!;
        let leftLong = false;
        for (let k = i; k <= j;) {
          if (!allowedOn(before, k) || ds[k]! > opts.switchTolerance + hyst) {
            let m = k;
            while (m + 1 <= j && (!allowedOn(before, m + 1) || ds[m + 1]! > opts.switchTolerance + hyst)) m++;
            const to = m + 1 < n ? times[m + 1]! : duration;
            if (!allowedOn(before, k) || to - times[k]! >= opts.switchMin - 1e-9) {
              leftLong = true;
              break;
            }
            k = m + 1;
          } else k++;
        }
        if (!leftLong) for (let k = i; k <= j; k++) pick[k] = before;
      }
      i = j + 1;
    }
  }
  // A run shorter than the minimum span shows the base art.
  for (let i = 0; i < n;) {
    const a = pick[i];
    let j = i;
    while (j + 1 < n && pick[j + 1] === a) j++;
    const to = j + 1 < n ? times[j + 1]! : duration;
    if (a !== null && a !== undefined && to - times[i]! < opts.switchMin - 1e-9) {
      const dropped = droppedOn.get(a.name)!;
      for (let k = i; k <= j; k++) {
        pick[k] = null;
        dropped[k] = true;
      }
    }
    i = j + 1;
  }
  if (hyst > 0) {
    const allowedOn = (a: AlternateSet, k: number) => a.frames === null || a.frames.some(([f, l]) => k >= f && k <= l);
    const anyWithinTol = (a: AlternateSet, k: number) => a.chains.some((cn) => (byChain.get(a.name)?.get(cn)?.[k] ?? Infinity) <= opts.switchTolerance);
    const hasShortAt = (a: AlternateSet, k: number) =>
      opts.shortInfo !== undefined &&
      Object.keys(a.drawn).some((b) => (opts.shortInfo!.fractions.get(b)?.[k] ?? 1) < 0.60);
    for (let i = 0; i < n;) {
      const a = pick[i];
      let j = i;
      while (j + 1 < n && pick[j + 1] === a) j++;
      if (a !== null && a !== undefined && useHyst(a)) {
        const ds = distances.get(a.name)!;
        let l = i;
        while (l - 1 >= 0 && pick[l - 1] === null && allowedOn(a, l - 1) && ds[l - 1]! <= opts.switchTolerance + hyst && anyWithinTol(a, l - 1) && hasShortAt(a, l - 1)) l--;
        let m = j;
        while (m + 1 < n && pick[m + 1] === null && allowedOn(a, m + 1) && ds[m + 1]! <= opts.switchTolerance + hyst && anyWithinTol(a, m + 1)) m++;
        if (i - l >= 1 || m - j >= 2 || (m - j === 1 && hasShortAt(a, j + 1))) {
          for (let k = l; k < i; k++) pick[k] = a;
          for (let k = j + 1; k <= m; k++) pick[k] = a;
          j = m;
        }
      }
      i = j + 1;
    }
    bridgeSame(pick, input);
  }
}
