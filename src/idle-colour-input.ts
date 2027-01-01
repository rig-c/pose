import { own, type RigcTrack } from './idle-targets.ts';
import { r6 } from './idle-loop.ts';
import { Refusal } from './problems.ts';

export function finiteChannels(values: unknown, width: number): values is number[] {
  if (!Array.isArray(values) || values.length !== width) return false;
  for (let i = 0; i < width; i++) if (!Object.hasOwn(values, i) || !Number.isFinite(values[i])) return false;
  return true;
}

/** Check before projecting away channels or splitting segments. Raw curves use four handles per channel. */
export function trackProblem(track: RigcTrack, width: number): string | undefined {
  if (!Object.hasOwn(track, 'property') || typeof track.property !== 'string' || !track.property) return 'a track needs its own property name';
  if (!Object.hasOwn(track, 'keys')) return `${track.property} needs its own keys`;
  const { property, keys } = track;
  if (!Array.isArray(keys) || !keys.length) return `${property} has no keys`;
  for (const [i, k] of keys.entries()) {
    const label = `${property} keys[${i}]`;
    if (!Object.hasOwn(keys, i) || !k || typeof k !== 'object') return `${label} is missing or not a key`;
    if (!Object.hasOwn(k, 't') || !Number.isFinite(k.t) || k.t < 0 || !Number.isFinite(r6(k.t)) || (i > 0 && r6(k.t) <= r6(keys[i - 1]!.t))) {
      return `${label} at t=${k.t}s needs a finite non-negative time in strictly increasing order at motion precision`;
    }
    if (!Object.hasOwn(k, 'v') || !finiteChannels(k.v, width)) return `${label} needs ${width} finite channels`;
    for (const field of ['ease', 'curve'] as const) {
      if (field in k && !Object.hasOwn(k, field)) return `${label} inherits ${field}; interpolation must be stated on the key`;
    }
    if (k.ease !== undefined && (typeof k.ease !== 'string' || !k.ease || k.curve !== undefined)) {
      return `${label} needs one easing name or one raw curve`;
    }
    if (k.curve !== undefined && !stepped(k.curve) && !finiteChannels(k.curve, width * 4)) {
      return `${label} needs ${width * 4} finite curve numbers`;
    }
    if (i === keys.length - 1 && (k.ease !== undefined || k.curve !== undefined)) return `${label} has no next key to ease to`;
  }
}

// The motion reader can also supply rig-c's raw spelling, curve: "stepped".
export const stepped = (curve: unknown) => curve === 'stepped';

export function easingHandles(easings: Readonly<Record<string, readonly number[]>>, name: string) {
  const h = own(easings, name);
  if (h === undefined) return { reason: `its easing "${name}" is not in the motion spec's easings` };
  if (!finiteChannels(h, 4)) return { reason: `its easing "${name}" needs four finite handles` };
  return h;
}

/** Slice channels `[start, end)` from a numeric track's values and raw curves. */
export function sliceTrackChannels(track: RigcTrack, property: string, start: number, end: number): RigcTrack {
  const sample = track.keys?.[0]?.v;
  const width = track.property === 'rgba' ? 4 : Array.isArray(sample) ? sample.length : 0;
  const problem = trackProblem(track, width);
  if (problem || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= end || end > width) {
    throw new Refusal([{ code: 'IDLE_COLOUR', text: problem ?? `${track.property} channels [${start}, ${end}) for ${property} must be a nonempty integer window within [0, ${width})` }]);
  }
  return {
    ...track,
    property,
    keys: track.keys.map(k => {
      const out = { ...k, v: (k.v as number[]).slice(start, end) };
      if (Array.isArray(k.curve)) out.curve = k.curve.slice(start * 4, end * 4);
      if (stepped(k.curve)) {
        delete out.curve;
        out.ease = 'stepped';
      }
      return out;
    }),
  };
}
