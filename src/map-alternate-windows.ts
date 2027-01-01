import { isObject, type Problems, typeName } from './problems.ts';
import type { SetBind } from './map-model.ts';
import { denseList } from './map-alternates-values.ts';

const whole = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
function windows(raw: unknown): raw is [number, number][] {
  const pair = (w: unknown): w is [number, number] => denseList(w, whole) && w.length === 2 && w[0]! <= w[1]!;
  return denseList(raw, pair) && raw.length > 0;
}

export function readAlternateWindows(p: Problems, label: string, a: Record<string, unknown>) {
  let frames: Array<[number, number]> | null = null;
  if (Object.hasOwn(a, 'frames')) {
    const f = a.frames;
    if (!windows(f)) {
      p.add('MAP_ALT_FRAMES', `${label} "frames" is ${JSON.stringify(f)}; it must be a non-empty list of windows [[first, last], …], whole frame numbers ≥ 0 with first ≤ last`);
    } else frames = f.map((w) => [w[0], w[1]]);
  }
  // rig-c/pose#360: the frames a set is bound to. Inside the sequence is read against the pose (`bindProblems`).
  let bind: SetBind | undefined;
  if (Object.hasOwn(a, 'bind')) {
    const b = a.bind;
    const SHAPE = 'it is a non-empty list of inclusive pose-frame ranges [[first, last], …], or { "cycle": N, "at": [[first, last], …] } with the ranges counted from the start of each N-frame cycle; whole frame numbers ≥ 0 with first ≤ last';
    if (Array.isArray(b)) {
      if (!windows(b)) p.add('MAP_ALT_BIND', `${label} "bind" is ${JSON.stringify(b)}; ${SHAPE}`);
      else bind = { cycle: null, at: b.map((w) => [w[0], w[1]]) };
    } else if (isObject(b)) {
      const extra = Object.keys(b).filter((k) => k !== 'cycle' && k !== 'at');
      const cycle = Object.hasOwn(b, 'cycle') ? b.cycle : undefined;
      const at = Object.hasOwn(b, 'at') ? b.at : undefined;
      if (extra.length > 0) p.add('MAP_ALT_BIND', `${label} "bind" names ${extra.map((k) => `"${k}"`).join(', ')}; a cycle-relative bind is { "cycle": N, "at": [[first, last], …] }`);
      else if (!whole(cycle) || cycle < 1) p.add('MAP_ALT_BIND', `${label} "bind" "cycle" is ${JSON.stringify(cycle)}; it must be the cycle's length in frames, a whole number ≥ 1`);
      else if (!windows(at)) p.add('MAP_ALT_BIND', `${label} "bind" "at" is ${JSON.stringify(at)}; ${SHAPE}`);
      else {
        const n = cycle;
        const bad = at.filter(([f, l]) => f >= n || l - f + 1 > n);
        if (bad.length > 0) p.add('MAP_ALT_BIND', `${label} "bind" "at" range(s) ${bad.map((w) => JSON.stringify(w)).join(', ')} with "cycle" ${n}: a cycle-relative range starts inside the cycle (first ≤ ${n - 1}) and spans at most one cycle (last − first + 1 ≤ ${n}); a last past ${n - 1} runs into the next cycle`);
        else bind = { cycle: n, at: at.map((w) => [w[0], w[1]]) };
      }
    } else p.add('MAP_ALT_BIND', `${label} "bind" is ${typeName(b)}; ${SHAPE}`);
    if (Object.hasOwn(a, 'frames')) p.add('MAP_ALT_BIND', `${label} names both "bind" and "frames"; a bound set shows exactly on its bound frames and nowhere else, so a window would mean nothing — drop one`);
    if (Object.hasOwn(a, 'phase')) p.add('MAP_ALT_BIND', `${label} names both "bind" and "phase"; a bound set shows on its bound frames and a phase set on its supporting foot's spans — drop one`);
    if (Object.hasOwn(a, 'frames') || Object.hasOwn(a, 'phase')) bind = undefined;
  }
  return { frames, bind };
}
