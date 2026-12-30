import {
  type PoseSequence,
  personTrack,
  type Joint,
  type CleanRecord,
  CLEAN_SPEC,
  type PoseFrame,
  sortedJoints,
  TRAVEL_IN_PLACE,
} from './pose.ts';
import {
  type CleanParams,
  type Cleaned,
  SPIKE_WINDOW,
  type Pt,
  type Series,
  SPIKE_TRUNKS,
  type SpikeFound,
  type Occluded,
  OCCLUSION_SCORE,
  OCCLUSION_WINDOW,
  LEGS,
  type Floor,
  type HoldFound,
  type Unheld,
  type Seam,
  HOLD_MIN_SECONDS,
  HOLD_BLEND,
} from './clean-model.ts';
import { Problems } from './problems.ts';
import {
  windowProblem,
  median1,
  spikesOf,
  medianAt,
  savitzkyGolay,
  testedAt,
  jitterOf,
  smoothPelvis,
} from './clean-filters.ts';
import { measureFigureScale } from './figurescale.ts';
import { depthSourceOf, type DerivedDepth, deriveDepth } from './depth.ts';
import { BODY18, type Body18 } from './joints.ts';
import { holdStill } from './clean-holds.ts';

/**
 * Clean one person's track. Refuses (every reason at once) a window that is
 * not 1 or odd ≥ 5, a loop shorter than the widest window it reads, and a
 * sequence whose trunk is measured on no frame.
 */
export function clean(seq: PoseSequence, params: CleanParams, wanted: string | undefined, where: string): Cleaned {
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
  const track = personTrack(seq, wanted, where);
  const figureScale = measureFigureScale(track);
  const n = track.length;
  // rig-c/pose#281: depth a sequence already carries — a 3D detector's is carried through, clean's own is read again or refused.
  const carried = depthSourceOf(seq.frames);
  if (carried === 'measured' && params.depth !== undefined) p.add('CLEAN_DEPTH', `${where} carries measured depth (a 3D detector's) and --depth ${params.depth} asks to derive it; a derived reading would replace a measurement — clean without --depth, which carries the measured depth through`);
  if (carried === 'derived' && params.depth === undefined) p.add('CLEAN_DEPTH', `${where} carries derived depth (clean --depth), read off positions this clean moves; give --depth walk|run to read it again on the cleaned positions`);
  const person = wanted ?? [...new Set(seq.frames.flatMap((f) => f.people.map((q) => q.id)))].sort()[0]!;
  if (params.loop) {
    const widest = Math.max(SPIKE_WINDOW, params.legs, params.rest);
    if (n < widest) p.add('CLEAN_LOOP', `--loop over ${n} frame(s) of ${where}: a circular window of ${widest} frames would read a frame twice; a cycle needs ≥ ${widest} frames (the spike median reads ${SPIKE_WINDOW}, --legs ${params.legs}, --rest ${params.rest})`);
  }
  const at = (j: Joint | undefined): Pt | null => (j === undefined || j.state === 'missing' || j.at === undefined ? null : [j.at[0], j.at[1]]);
  const names = BODY18.filter((name) => track.some((f) => f[name] !== undefined));
  const raw = new Map<Body18, Series>(names.map((name) => [name, track.map((f) => at(f[name]))]));

  // The trunk: neck → mid_hip, its median picture length.
  const lengths: number[] = [];
  for (let i = 0; i < n; i++) {
    const neck = raw.get('neck')?.[i] ?? null;
    const r = raw.get('r_hip')?.[i] ?? null;
    const l = raw.get('l_hip')?.[i] ?? null;
    if (neck === null || r === null || l === null) continue;
    lengths.push(Math.hypot(neck[0] - (r[0] + l[0]) / 2, neck[1] - (r[1] + l[1]) / 2));
  }
  if (lengths.length === 0) p.add('CLEAN_TRUNK', `${where} person "${person}": neck, r_hip and l_hip have a position together on none of its ${n} frame(s); the spike limit is ${SPIKE_TRUNKS} trunk lengths (neck → mid_hip), so there is no limit to read`);
  const trunk = lengths.length === 0 ? 0 : median1(lengths);
  if (lengths.length > 0 && (!Number.isFinite(trunk) || trunk <= 0)) {
    p.add('CLEAN_TRUNK', `${where} person "${person}": median neck → mid_hip length over ${lengths.length} frame(s) is ${trunk}px; the spike and hold thresholds require a finite trunk length > 0px`);
  }
  p.throwIfAny();
  const limit = SPIKE_TRUNKS * trunk;

  // 1. Spikes.
  const spikes: SpikeFound[] = [];
  const despiked = new Map<Body18, Series>();
  for (const name of names) {
    const xs = raw.get(name)!;
    const out = [...xs];
    for (const s of spikesOf(xs, limit, params.loop)) {
      out[s.frame] = s.at;
      spikes.push({ frame: s.frame, joint: name, off: s.off });
    }
    despiked.set(name, out);
  }
  spikes.sort((a, b) => a.frame - b.frame || BODY18.indexOf(a.joint) - BODY18.indexOf(b.joint));

  // 2. Occlusion.
  const occluded: Occluded[] = [];
  const unhidden = new Map<Body18, Series>();
  for (const name of names) {
    const xs = despiked.get(name)!;
    const out = [...xs];
    xs.forEach((q, i) => {
      if (q === null) return;
      const j = track[i]![name]!;
      const low = j.score !== undefined && j.score < OCCLUSION_SCORE;
      if ((j.state === 'observed' || j.state === 'inferred') && !low) return;
      const m = medianAt(xs, i, OCCLUSION_WINDOW, params.loop)!;
      out[i] = m;
      occluded.push({ joint: name, frame: i, moved: Math.hypot(m[0] - q[0], m[1] - q[1]), why: j.state !== 'observed' && j.state !== 'inferred' ? j.state : `score ${j.score!.toFixed(3)} < ${OCCLUSION_SCORE}` });
    });
    unhidden.set(name, out);
  }

  // 3. Smoothing.
  const smoothed = new Map<Body18, Series>();
  for (const name of names) smoothed.set(name, savitzkyGolay(unhidden.get(name)!, LEGS.includes(name) ? params.legs : params.rest, params.loop));

  // 4. Floor (loop only).
  let floor: Floor | null = null;
  if (params.loop) {
    const lowest = (m: Map<Body18, Series>): number | null => {
      const ys = (['r_ankle', 'l_ankle'] as const).flatMap((a) => (m.get(a) ?? []).filter((q): q is Pt => q !== null).map((q) => q[1]));
      return ys.length === 0 ? null : Math.max(...ys);
    };
    const before = lowest(unhidden);
    const after = lowest(smoothed);
    if (before !== null && after !== null) {
      const shift = before - after;
      floor = { before, after, shift };
      for (const name of names) smoothed.set(name, smoothed.get(name)!.map((q) => (q === null ? null : [q[0], q[1] + shift])));
    }
  }

  const missing: Cleaned['missing'] = [];
  for (const name of names) {
    raw.get(name)!.forEach((q, i) => {
      if (q !== null) return;
      const last = missing[missing.length - 1];
      if (last !== undefined && last.joint === name && last.to === i - 1) last.to = i;
      else missing.push({ joint: name, from: i, to: i });
    });
  }

  // 5. The stillness hold (#91).
  const hold = params.hold;
  let holds: HoldFound[] = [];
  let unheld: Unheld[] = [];
  let seams: Seam[] = [];
  if (hold !== undefined && hold !== 'off') {
    const r = holdStill(smoothed, seq.frames.map((f) => f.t), trunk, hold.speed, hold.reach, params.loop);
    holds = r.holds;
    unheld = r.unheld;
    seams = r.seams;
    for (const name of names) smoothed.set(name, r.held.get(name)!);
  }

  const untested = Array.from({ length: n }, (_, i) => i).filter((i) => !testedAt(i, n, params.loop));
  const before = jitterOf([...raw.values()], params.loop);
  const after = jitterOf([...smoothed.values()], params.loop);
  const record: CleanRecord = {
    spec: CLEAN_SPEC,
    params: {
      loop: params.loop,
      legs: params.legs,
      rest: params.rest,
      ...(params.hipsInferred === true ? { hipsInferred: { by: 'declared' as const } } : {}),
      ...(hold === undefined ? {} : { hold: hold === 'off' ? ('off' as const) : { speed: hold.speed, reach: hold.reach, minSeconds: HOLD_MIN_SECONDS, blend: HOLD_BLEND } }),
    },
    spikes: { found: spikes.map((s) => ({ frame: s.frame, joint: s.joint })), untested },
    jitter: { before: before.value, after: after.value },
    ...(hold === undefined || hold === 'off' ? {} : {
      holds: holds.map((h) => ({
        joint: h.joint,
        frames: [h.frames[0], h.frames[1]] as [number, number],
        ...(h.excursion === null ? {} : { excursion: [h.excursion[0], h.excursion[1]] as [number, number] }),
        jitter: { before: h.jitter.before, after: h.jitter.after },
      })),
      unheld: unheld.map((u) => ({ joint: u.joint, frames: [u.frames[0], u.frames[1]] as [number, number], test: u.test, value: u.value })),
      seams: seams.map((x) => ({ joint: x.joint, frame: x.frame, step: x.step, gap: x.gap })),
    }),
  };
  const inferred = params.hipsInferred === true ? { r_hip: 0, l_hip: 0 } : null;
  const frames: PoseFrame[] = seq.frames.map((f, i) => {
    const q = f.people.find((x) => x.id === person);
    if (q === undefined) return { t: f.t, people: [] };
    const joints: Partial<Record<Body18, Joint>> = {};
    for (const [name, j] of Object.entries(q.joints) as Array<[Body18, Joint]>) {
      const moved = smoothed.get(name)?.[i] ?? null;
      const out: Joint = moved === null ? { ...j } : { ...j, at: [moved[0], moved[1]] };
      if (inferred !== null && (name === 'r_hip' || name === 'l_hip') && out.state !== 'missing' && out.at !== undefined) {
        out.state = 'inferred';
        inferred[name]++;
      }
      joints[name] = out;
    }
    return { t: f.t, people: [{ id: person, joints: sortedJoints(joints) }] };
  });
  // rig-c/pose#288: the pelvis track, its own track over the legs' window (the hips' window), not re-read from the hips.
  let pelvis: Cleaned['pelvis'] = null;
  if (seq.pelvisSource !== undefined) {
    const tilt = seq.frames.map((f) => f.pelvisTilt ?? null);
    const smooth = smoothPelvis(tilt, params.legs, params.loop);
    let moved = 0;
    tilt.forEach((v, i) => {
      const w = smooth[i];
      if (v !== null && w !== null && w !== undefined) {
        let d = Math.abs(w - v) % 360;
        if (d > 180) d = 360 - d;
        moved = Math.max(moved, d);
      }
    });
    smooth.forEach((v, i) => (frames[i]!.pelvisTilt = v));
    record.params.pelvis = { window: params.legs };
    pelvis = { source: seq.pelvisSource, window: params.legs, read: tilt.filter((v) => v !== null).length, frames: n, moved };
  }
  // rig-c/pose#281: derived on the cleaned positions, or a measured depth carried through as read.
  let depth: DerivedDepth | null = null;
  if (params.depth !== undefined) {
    depth = deriveDepth(frames.map((f) => f.people[0]?.joints ?? {}));
    depth.frames.forEach((d, i) => (frames[i]!.depth = d));
    record.params.depth = { gait: params.depth };
  } else if (carried === 'measured') seq.frames.forEach((f, i) => (frames[i]!.depth = f.depth ?? {}));
  const { cleaned: _was, ...rest } = seq;
  return {
    // #92: a loop is one cycle of a gait repeated in place, so it carries no travel of its own.
    seq: { ...rest, ...(params.loop ? { travel: TRAVEL_IN_PLACE } : {}), cleaned: record, frames },
    record,
    figureScale,
    person,
    trunk: { length: trunk, frames: lengths.length },
    spikes,
    occluded,
    missing,
    untested,
    floor,
    triples: before.triples,
    inferred,
    holds,
    unheld,
    seams,
    pelvis,
    depth,
  };
}
