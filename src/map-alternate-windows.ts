import { isObject, type Problems, typeName } from './problems.ts';
import type { SetBind } from './map-model.ts';

export function readAlternateWindows(p: Problems, label: string, a: Record<string, unknown>) {
  let frames: Array<[number, number]> | null = null;
  if ('frames' in a) {
    const f = a.frames;
    const pair = (w: unknown): w is [number, number] => Array.isArray(w) && w.length === 2 && w.every((x) => Number.isInteger(x) && (x as number) >= 0) && (w[0] as number) <= (w[1] as number);
    if (!Array.isArray(f) || f.length === 0 || !f.every(pair)) {
      p.add('MAP_ALT_FRAMES', `${label} "frames" is ${JSON.stringify(f)}; it must be a non-empty list of windows [[first, last], …], whole frame numbers ≥ 0 with first ≤ last`);
    } else frames = (f as Array<[number, number]>).map((w) => [w[0], w[1]]);
  }
  // rig-c/pose#360: the frames a set is bound to. Inside the sequence is read against the pose (`bindProblems`).
  let bind: SetBind | undefined;
  if ('bind' in a) {
    const b = a.bind;
    const whole = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
    const pair = (w: unknown): w is [number, number] => Array.isArray(w) && w.length === 2 && whole(w[0]) && whole(w[1]) && (w[0] as number) <= (w[1] as number);
    const SHAPE = 'it is a non-empty list of inclusive pose-frame ranges [[first, last], …], or { "cycle": N, "at": [[first, last], …] } with the ranges counted from the start of each N-frame cycle; whole frame numbers ≥ 0 with first ≤ last';
    if (Array.isArray(b)) {
      if (b.length === 0 || !b.every(pair)) p.add('MAP_ALT_BIND', `${label} "bind" is ${JSON.stringify(b)}; ${SHAPE}`);
      else bind = { cycle: null, at: (b as Array<[number, number]>).map((w) => [w[0], w[1]]) };
    } else if (isObject(b)) {
      const extra = Object.keys(b).filter((k) => k !== 'cycle' && k !== 'at');
      const cycle = b.cycle;
      const at = b.at;
      if (extra.length > 0) p.add('MAP_ALT_BIND', `${label} "bind" names ${extra.map((k) => `"${k}"`).join(', ')}; a cycle-relative bind is { "cycle": N, "at": [[first, last], …] }`);
      else if (!Number.isInteger(cycle) || (cycle as number) < 1) p.add('MAP_ALT_BIND', `${label} "bind" "cycle" is ${JSON.stringify(cycle)}; it must be the cycle's length in frames, a whole number ≥ 1`);
      else if (!Array.isArray(at) || at.length === 0 || !at.every(pair)) p.add('MAP_ALT_BIND', `${label} "bind" "at" is ${JSON.stringify(at)}; ${SHAPE}`);
      else {
        const n = cycle as number;
        const bad = (at as Array<[number, number]>).filter(([f, l]) => f >= n || l - f + 1 > n);
        if (bad.length > 0) p.add('MAP_ALT_BIND', `${label} "bind" "at" range(s) ${bad.map((w) => JSON.stringify(w)).join(', ')} with "cycle" ${n}: a cycle-relative range starts inside the cycle (first ≤ ${n - 1}) and spans at most one cycle (last − first + 1 ≤ ${n}); a last past ${n - 1} runs into the next cycle`);
        else bind = { cycle: n, at: (at as Array<[number, number]>).map((w) => [w[0], w[1]]) };
      }
    } else p.add('MAP_ALT_BIND', `${label} "bind" is ${typeName(b)}; ${SHAPE}`);
    if ('frames' in a) p.add('MAP_ALT_BIND', `${label} names both "bind" and "frames"; a bound set shows exactly on its bound frames and nowhere else, so a window would mean nothing — drop one`);
    if ('phase' in a) p.add('MAP_ALT_BIND', `${label} names both "bind" and "phase"; a bound set shows on its bound frames and a phase set on its supporting foot's spans — drop one`);
    if ('frames' in a || 'phase' in a) bind = undefined;
  }
  return { frames, bind };
}
