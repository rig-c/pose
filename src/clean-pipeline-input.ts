import { type CleanParams, type Pt, type Series, SPIKE_TRUNKS, SPIKE_WINDOW } from './clean-model.ts';
import { windowProblem } from './clean-filters.ts';
import { depthSourceOf } from './depth.ts';
import { measureFigureScale } from './figurescale.ts';
import { BODY18, type Body18 } from './joints.ts';
import { sortedMedian } from './measurement-math.ts';
import { personTrack, type DepthSource, type Joint, type PoseSequence } from './pose.ts';
import { Problems, Refusal } from './problems.ts';

/** Keep holes distinct from frames where the detector found nobody. */
function selectedTrack(seq: PoseSequence, wanted: string | undefined, where: string, p: Problems) {
  const prior = p.list.length;
  let first: string | undefined;
  for (let i = 0; i < seq.frames.length; i++) {
    const f = seq.frames[i];
    if (!Object.hasOwn(seq.frames, i) || f === undefined) {
      p.add('POSE_FRAME_SHAPE', `${where} frames[${i}] is absent; a frame is { t, people }`);
      continue;
    }
    for (let j = 0; j < f.people.length; j++) {
      if (!Object.hasOwn(f.people, j) || f.people[j] === undefined) {
        p.add('POSE_PERSON_SHAPE', `${where} frames[${i}] people[${j}] is absent; a person is { id, joints }`);
      } else first ??= f.people[j]!.id;
    }
  }
  if (p.list.length > prior) p.throwIfAny();
  try {
    // personTrack verifies there is exactly one id when none was requested.
    const track = personTrack(seq, wanted, where);
    // The reader supplies plain joint tables. Keep only own entries on custom
    // tables as well, so the figure scale and the filters see the same joints.
    for (let i = 0; i < track.length; i++) {
      const joints = track[i]!;
      if (Object.getPrototypeOf(joints) !== Object.prototype) track[i] = { ...joints };
    }
    return { person: wanted ?? first!, track };
  } catch (e) {
    if (e instanceof Refusal && p.any) throw new Refusal([...p.list, ...e.problems]);
    throw e;
  }
}

/** Validate the options and measure the reference before moving a joint. */
export function cleanInput(seq: PoseSequence, params: CleanParams, wanted: string | undefined, where: string) {
  const p = new Problems();
  for (const [flag, v] of [['--legs', params.legs], ['--rest', params.rest]] as const) {
    const why = windowProblem(flag, v);
    if (why !== null) p.add('CLEAN_WINDOW', why);
  }
  if (params.hold !== undefined && params.hold !== 'off') {
    for (const key of ['speed', 'reach'] as const) {
      const value = params.hold[key];
      if (!Number.isFinite(value) || value <= 0) p.add('CLEAN_HOLD', `${where} --hold-${key} is ${value}; the hold requires a finite number > 0`);
    }
  }
  const { person, track } = selectedTrack(seq, wanted, where, p);
  const n = track.length;
  // With no placed segments the gait record still identifies derived depth.
  const carried: DepthSource | null = depthSourceOf(seq.frames) ?? (seq.cleaned?.params.depth === undefined ? null : 'derived');
  if (carried === 'measured' && params.depth !== undefined) p.add('CLEAN_DEPTH', `${where} carries measured depth (a 3D detector's) and --depth ${params.depth} asks to derive it; a derived reading would replace a measurement — clean without --depth, which carries the measured depth through`);
  if (carried === 'derived' && params.depth === undefined) p.add('CLEAN_DEPTH', `${where} carries derived depth (clean --depth), read off positions this clean moves; give --depth walk|run to read it again on the cleaned positions`);
  if (params.loop) {
    const widest = Math.max(SPIKE_WINDOW, params.legs, params.rest);
    if (n < widest) p.add('CLEAN_LOOP', `--loop over ${n} frame(s) of ${where}: a circular window of ${widest} frames would read a frame twice; a cycle needs ≥ ${widest} frames (the spike median reads ${SPIKE_WINDOW}, --legs ${params.legs}, --rest ${params.rest})`);
  }
  const at = (j: Joint | undefined): Pt | null => (j === undefined || j.state === 'missing' || j.at === undefined ? null : [j.at[0], j.at[1]]);
  const raw = new Map<Body18, Series>();
  for (const name of BODY18) {
    if (track.some((f) => f[name] !== undefined)) raw.set(name, track.map((f) => at(f[name])));
  }

  // The trunk: neck → mid_hip, its median picture length.
  const lengths: number[] = [];
  for (let i = 0; i < n; i++) {
    const neck = raw.get('neck')?.[i] ?? null;
    const r = raw.get('r_hip')?.[i] ?? null;
    const l = raw.get('l_hip')?.[i] ?? null;
    if (neck === null || r === null || l === null) continue;
    lengths.push(Math.hypot(neck[0] - sortedMedian([r[0], l[0]]), neck[1] - sortedMedian([r[1], l[1]])));
  }
  if (lengths.length === 0) p.add('CLEAN_TRUNK', `${where} person "${person}": neck, r_hip and l_hip have a position together on none of its ${n} frame(s); the spike limit is ${SPIKE_TRUNKS} trunk lengths (neck → mid_hip), so there is no limit to read`);
  const trunk = lengths.length === 0 ? 0 : sortedMedian(lengths.sort((a, b) => a - b));
  if (lengths.length > 0 && (!Number.isFinite(trunk) || trunk <= 0)) {
    p.add('CLEAN_TRUNK', `${where} person "${person}": median neck → mid_hip length over ${lengths.length} frame(s) is ${trunk}px; the spike and hold thresholds require a finite trunk length > 0px`);
  }
  p.throwIfAny();
  return { person, track, raw, trunk, trunkFrames: lengths.length, carried, figureScale: measureFigureScale(track) };
}
