import { own, type RigcKey, type RigcTrack } from './idle-targets.ts';
import { cutAt, keyCurveProblem, numeric, r6 } from './idle-loop-segment.ts';
import { isObject, Refusal, typeName } from './problems.ts';

export { numeric, r6 } from './idle-loop-segment.ts';

/** Timelines stepped by the format: a key carries no ease and no curve, and no value lies between two keys. */
const STEPPED_BY_NATURE = new Set(['attachment', 'inherit', 'reset']);

/** Two times this close are one time (key times are written to 1e-6 s). */
export const EPS = 1e-7;

function keyProblem(keys: readonly RigcKey[], interpolated: boolean, duration: number): string | undefined {
  let width: number | undefined;
  for (let i = 0; i < keys.length; i++) {
    const key = Object.hasOwn(keys, i) ? keys[i] : undefined;
    if (!isObject(key)) return `keys[${i}] is ${typeName(key)}; expected its own key object`;
    if (!Object.hasOwn(key, 't') || !Number.isFinite(key.t) || key.t < 0 || key.t > duration) {
      return `keys[${i}] at t=${key.t}s must have its own finite time within [0, ${duration}]`;
    }
    if (i > 0 && key.t <= keys[i - 1]!.t) return `keys[${i}] at t=${key.t}s must follow t=${keys[i - 1]!.t}s strictly`;
    if (!Object.hasOwn(key, 'v')) return `keys[${i}] at t=${key.t}s must have its own value`;
    if (!interpolated) continue;
    if (!numeric(key.v)) return `keys[${i}] at t=${key.t}s needs a list of finite numbers; a cut needs the value between two keys`;
    width ??= key.v.length;
    if (key.v.length !== width) return `keys[${i}] at t=${key.t}s has ${key.v.length} channels; expected ${width} like the first key`;
    const problem = keyCurveProblem(key, width);
    if (problem !== undefined) return `keys[${i}] at t=${key.t}s ${problem}`;
  }
}

/** Sample a linear/stepped/Bézier numeric track at `t`. */
export function sampleNumericTrack(track: RigcTrack, t: number, width: number, easings: Readonly<Record<string, readonly number[]>>): number[] {
  const refuse = (text: string): never => {
    throw new Refusal([{ code: 'IDLE_SAMPLE', text: `${track.property} at t=${t}s: ${text}` }]);
  };
  if (!Number.isFinite(t)) refuse('expected a finite sample time');
  if (!Number.isSafeInteger(width) || width < 0 || width >= 2 ** 32) refuse(`channel count ${width} must be a non-negative array length`);
  const keys = own(track, 'keys') as RigcKey[] | undefined;
  if (!Array.isArray(keys)) return refuse('expected its own key array');
  const problem = keyProblem(keys, true, Infinity);
  if (problem !== undefined) refuse(problem);
  if (keys.length === 0) return Array(width).fill(1) as number[];
  if (t <= keys[0]!.t + EPS) return [...(keys[0]!.v as number[]).slice(0, width)];
  const last = keys[keys.length - 1]!;
  if (t >= last.t - EPS) return [...(last.v as number[]).slice(0, width)];
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (Math.abs(t - a.t) <= EPS) return [...(a.v as number[]).slice(0, width)];
    if (Math.abs(t - b.t) <= EPS) return [...(b.v as number[]).slice(0, width)];
    if (t > a.t && t < b.t) {
      const c = cutAt({ ...a }, b, t, easings);
      if ('reason' in c) return refuse(c.reason);
      return c.v.slice(0, width);
    }
  }
  return [...(last.v as number[]).slice(0, width)];
}

/**
 * One idle track looped to `T` seconds: its keys repeated every `D` seconds and
 * cut at `T`, with the value interpolated there.
 *
 * - Where the idle's last key is at `D` and its first at 0 (a closed loop), the
 *   two are one key at each seam: the next cycle's first. A last key that
 *   differs from the first is a jump in the idle as a player loops it (at `D`
 *   it shows the first key), and the seam keys the first; `seams` says so.
 * - Where the last key is before `D`, the player holds it to `D`: it is keyed
 *   `stepped` (a timeline stepped by the format holds anyway).
 * - Where the first key is after 0, the player shows the setup value from each
 *   cycle's start to that key: a stepped setup key opens each later cycle. That
 *   needs the setup value as a key states it, which this reads only for a bone's
 *   translate, scale, shear and rotate (0, 1, 0, 0) and a slot's attachment.
 */
export function loopTrack(
  track: RigcTrack,
  D: number,
  T: number,
  easings: Readonly<Record<string, readonly number[]>>,
  setup: () => unknown,
): { track: RigcTrack; cycles: number; seams: string | null } | { reason: string } {
  if (track.lag !== undefined || track.stagger !== undefined) return { reason: `it carries ${track.lag !== undefined ? '"lag"' : '"stagger"'}, which shifts its keys per track or per member; a loop is cut by key time, so it is not carried` };
  const keys = own(track, 'keys') as RigcKey[] | undefined;
  if (!Array.isArray(keys)) return { reason: 'it needs its own key array' };
  if (keys.length === 0) return { reason: 'it has no keys' };
  const nature = STEPPED_BY_NATURE.has(track.property);
  if (!Number.isFinite(D) || D <= 0) return { reason: `the idle's duration is ${D}` };
  if (!Number.isFinite(T) || T < 0) return { reason: `the new animation's duration is ${T}; a cut needs a finite, non-negative time` };
  if ((T + EPS) / D >= 2 ** 32) return { reason: `a ${D}s idle over ${T}s exceeds the number of keys an array can hold` };
  if (T >= D && r6(D) === 0) return { reason: `the idle's ${D}s period rounds to zero at key precision` };
  const problem = keyProblem(keys, !nature, D);
  if (problem !== undefined) return { reason: problem };
  const first = keys[0]!.t;
  const last = keys[keys.length - 1]!.t;
  let setupKey: unknown;
  if (first > EPS) {
    setupKey = setup();
    if (setupKey === undefined) return { reason: `its first key is at t=${first}s, so a loop shows the setup value of ${track.property} before it in every cycle, and this package does not read that value for this target` };
    if (!nature && (!numeric(setupKey) || setupKey.length !== (keys[0]!.v as number[]).length)) {
      return { reason: `its first key at t=${first}s needs a setup value with ${(keys[0]!.v as number[]).length} finite channels for ${track.property}` };
    }
  }

  const shift = (k: RigcKey, off: number): RigcKey => {
    const out: RigcKey = { ...k, t: r6(off + k.t) };
    if (Array.isArray(k.curve)) out.curve = k.curve.map((x, i) => (i % 2 === 0 ? r6(off + x) : x));
    return out;
  };
  const hold = (k: RigcKey): void => {
    if (nature) return;
    delete k.curve;
    k.ease = 'stepped';
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const out: RigcKey[] = [];
  const jumps: number[] = [];
  let cycles = 0;
  for (let k = 0; k * D <= T + EPS; k++) {
    const off = k * D;
    const seam = r6(off);
    if (!Number.isFinite(seam)) return { reason: `cycle ${k} at ${off}s needs a finite start after rounding, found ${seam}` };
    if (k > 0) {
      const prev = out[out.length - 1]!;
      const opens: unknown = first > EPS ? setupKey : keys[0]!.v;
      if (prev.t >= seam - EPS) {
        // The key that ends the last cycle sits on the seam: the loop shows the next cycle's start there.
        out.pop();
        if (!same(prev.v, opens)) jumps.push(seam);
      } else hold(prev);
      if (first > EPS) {
        const s: RigcKey = { t: seam, v: setupKey };
        if (!nature) s.ease = 'stepped';
        out.push(s);
      }
    }
    for (const [i, key] of keys.entries()) {
      const shifted = shift(key, off);
      if (!Number.isFinite(shifted.t) || (out.length > 0 && shifted.t <= out[out.length - 1]!.t)) {
        return { reason: `cycle ${k} keys[${i}] at t=${shifted.t}s must have a finite, strictly increasing time after rounding` };
      }
      if (Array.isArray(shifted.curve) && !shifted.curve.every(Number.isFinite)) {
        return { reason: `cycle ${k} keys[${i}] at t=${shifted.t}s needs finite curve handles after rounding` };
      }
      out.push(shifted);
    }
    cycles++;
    if (out[out.length - 1]!.t > T + EPS) break;
  }

  // The cut at T.
  const kept = out.filter((x) => x.t <= T + EPS);
  if (kept.length === 0) return { reason: `its first key, at t=${first}s, is past the new animation's ${T}s` };
  for (const x of kept) if (Math.abs(x.t - T) <= EPS) x.t = T;
  const after = out[kept.length];
  const end = kept[kept.length - 1]!;
  if (after !== undefined && end.t < T - EPS && !nature) {
    const c = cutAt(end, after, T, easings);
    if ('reason' in c) return c;
    kept.push({ t: T, v: c.v });
  }
  const tail = kept[kept.length - 1]!;
  delete tail.ease;
  delete tail.curve;
  const seams = jumps.length === 0 ? null : `the idle's last key (t=${last}s, ${JSON.stringify(keys[keys.length - 1]!.v)}) is not what it shows at its start (${JSON.stringify(first > EPS ? setupKey : keys[0]!.v)}); the loop keys the start at each seam, so it jumps at t=${jumps.map((t) => t.toFixed(3)).join(', ')}s`;
  return { track: { ...track, keys: kept }, cycles, seams };
}
