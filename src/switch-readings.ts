import type { Side } from './legs-model.ts';
import { PHASE_SIDE, type AlternateSet, type JointMap } from './map.ts';
import { Problems, Refusal } from './problems.ts';
import { chainDistances } from './switch-distance.ts';
import { median, runsOf } from './switch-report.ts';
import { r3, r6 } from './switch-timing.ts';
import type { FrameRun, Move, ShortSwitchInfo, Switch } from './switch-types.ts';

/** Check the time grid and the segments actually used by the sets, including bound and phase sets. */
export function switchReadings(map: JointMap, targets: ReadonlyMap<string, readonly number[]>, times: readonly number[], duration: number, shortInfo?: ShortSwitchInfo) {
  const n = times.length;
  const problems = new Problems();
  for (let i = 0; i < n; i++) {
    const t = Object.hasOwn(times, i) ? times[i] : undefined;
    if (t === undefined || !Number.isFinite(r6(t)) || t < 0 || (i > 0 && t <= times[i - 1]!)) {
      problems.add('POSE_TIME', `switch frame ${i} has time ${t}s; key times must increase and stay finite at microsecond precision`);
      break;
    }
  }
  if (!Number.isFinite(r3(duration)) || duration < (times[n - 1] ?? 0)) {
    problems.add('POSE_TIME', `switch duration ${duration}s must reach the last frame and stay finite at millisecond precision`);
  }
  const checked = new Set<string>();
  for (const a of map.alternates) {
    if (a.chains.length === 0) {
      problems.add('MAP_ALT_POSE', `set "${a.name}" declares no chains; switching needs at least one chain`);
      continue;
    }
    for (const [bone, angle] of Object.entries(a.drawn)) {
      if (!Number.isFinite(angle)) {
        problems.add('MAP_ALT_TURN', `set "${a.name}" bone "${bone}" has non-finite drawn angle ${angle}°`);
      }
    }
    for (const name of a.chains) {
      const chain = map.chains.find(c => c.name === name);
      if (chain === undefined) {
        problems.add('MAP_ALT_POSE', `set "${a.name}" references missing chain "${name}"`);
        continue;
      }
      chain.bones.forEach((bone, k) => {
        const from = chain.joints[k]!;
        const to = chain.joints[k + 1]!;
        const p = a.pose[from]!;
        const q = a.pose[to]!;
        if (!Number.isFinite(q[0] - p[0]) || !Number.isFinite(q[1] - p[1])) {
          problems.add('MAP_ALT_POSE', `set "${a.name}" segment ${from} → ${to} goes from [${p}] to [${q}]; its direction needs finite differences`);
        }
        if (checked.has(bone)) return;
        checked.add(bone);
        const row = targets.get(bone);
        for (let i = 0; i < n; i++) {
          const value = row && Object.hasOwn(row, i) ? row[i] : undefined;
          if (!Number.isFinite(value)) {
            problems.add('POSE_TARGET', `set "${a.name}" bone "${bone}" has target ${value}° on frame ${i}; switching needs a finite angle per frame`);
            break;
          }
        }
      });
    }
  }
  problems.throwIfAny();

  // Reuse the per-chain measurements needed by the bridges. A set's distance
  // is the largest of those measurements on each frame.
  const byChain = chainDistances(map, targets, n, shortInfo);
  const distances = new Map<string, number[]>();
  for (const [set, chains] of byChain) {
    const row = new Array<number>(n).fill(-Infinity);
    for (const ds of chains.values()) {
      for (let i = 0; i < n; i++) row[i] = Math.max(row[i]!, ds[i]!);
    }
    distances.set(set, row);
  }
  return { byChain, distances };
}

export function frameRuns(flags: readonly boolean[], times: readonly number[], duration: number): FrameRun[] {
  return runsOf(flags, 0).map(([i, j]) => ({
    frames: [i, j], count: j - i + 1,
    seconds: r3((j + 1 < times.length ? times[j + 1]! : duration) - times[i]!),
  }));
}

/** Only offsets that will be keyed must survive the writer's three-place rounding. */
export function checkOffsets(switches: readonly Switch[]): void {
  const problems = new Problems();
  for (const sw of switches) {
    for (const [bone, offset] of Object.entries(sw.offsets)) {
      if (!Number.isFinite(r3(offset[0])) || !Number.isFinite(r3(offset[1]))) {
        problems.add('MAP_ALT_OFFSET', `set "${sw.set}" bone "${bone}" on frame ${sw.frames[0]} has offset [${offset}]; its translate key must stay finite after rounding`);
      }
    }
  }
  problems.throwIfAny();
}

/** Report the selected interval after its two boundary moves, in pose frame order. */
export function switchSpan(
  a: AlternateSet, on: Move | undefined, off: Move | undefined, times: readonly number[], duration: number,
  support: readonly (Side | null)[], distances: readonly number[],
): Switch {
  const first = on?.frame[1] ?? 0;
  const end = off?.frame[1] ?? times.length;
  const ds = distances.slice(first, end);
  if (ds.length === 0) {
    throw new Refusal([{ code: 'SWITCH_REPORT', text: `set "${a.name}" has empty switch span [${first}, ${end - 1}]` }]);
  }
  const phase = a.phase === undefined ? undefined : {
    step: a.phase, side: PHASE_SIDE[a.phase],
    on: first === 0 ? null : { frame: first, from: support[first - 1] ?? null },
    off: end < times.length ? { frame: end, to: support[end] ?? null } : null,
  };
  return {
    set: a.name, chains: a.chains, slots: a.slots, hides: a.hides, offsets: a.offsets,
    from: times[first]!, to: times[end] ?? duration, frames: [first, end - 1],
    distance: { max: r3(ds.reduce((max, d) => Math.max(max, d))), median: r3(median(ds)) },
    artTurn: {}, moved: { on: on ?? null, off: off ?? null },
    ...(phase === undefined ? {} : { phase }), ...(a.bind === undefined ? {} : { bound: true as const }),
  };
}
