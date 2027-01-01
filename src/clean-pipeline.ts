import { CLEAN_SPEC, type CleanRecord, type PoseSequence, TRAVEL_IN_PLACE } from './pose.ts';
import {
  type CleanParams, type Cleaned, type Series, type SpikeFound, type Occluded, type Floor,
  type HoldFound, type Unheld, type Seam, SPIKE_TRUNKS, OCCLUSION_SCORE, OCCLUSION_WINDOW,
  LEGS, HOLD_MIN_SECONDS, HOLD_BLEND,
} from './clean-model.ts';
import { Problems } from './problems.ts';
import { spikesOf, medianAt, savitzkyGolay, testedAt, jitterOf } from './clean-filters.ts';
import { BODY18, type Body18 } from './joints.ts';
import { holdStill } from './clean-holds.ts';
import { cleanInput } from './clean-pipeline-input.ts';
import { cleanFrames } from './clean-pipeline-output.ts';

/** Largest ankle y, without spreading a clip's samples as function arguments. */
function lowest(series: Map<Body18, Series>): number | null {
  let y: number | null = null;
  for (const ankle of ['r_ankle', 'l_ankle'] as const) {
    for (const q of series.get(ankle) ?? []) {
      if (q !== null) y = y === null ? q[1] : Math.max(y, q[1]);
    }
  }
  return y;
}

/**
 * Clean one person's track. Refuses (every reason at once) a window that is
 * not 1 or odd ≥ 5, a loop shorter than the widest window it reads, and a
 * sequence whose trunk is measured on no frame.
 */
export function clean(seq: PoseSequence, params: CleanParams, wanted: string | undefined, where: string): Cleaned {
  const p = new Problems();
  const { person, track, raw, trunk, trunkFrames, carried, figureScale } = cleanInput(seq, params, wanted, where);
  const n = track.length;
  const names = [...raw.keys()];
  const limit = SPIKE_TRUNKS * trunk;

  // 1. Spikes.
  const spikes: SpikeFound[] = [];
  const despiked = new Map<Body18, Series>();
  for (const name of names) {
    const xs = raw.get(name)!;
    const out = [...xs];
    for (const s of spikesOf(xs, limit, params.loop)) {
      if (!Number.isFinite(s.off)) p.add('POSE_CLEANED', `${where} joint "${name}" frame ${s.frame} spike distance is ${s.off}px; expected a finite distance`);
      out[s.frame] = s.at;
      spikes.push({ frame: s.frame, joint: name, off: s.off });
    }
    despiked.set(name, out);
  }
  spikes.sort((a, b) => a.frame - b.frame || BODY18.indexOf(a.joint) - BODY18.indexOf(b.joint));

  // 2. Occlusion.
  const occluded: Occluded[] = [];
  const missing: Cleaned['missing'] = [];
  const unhidden = new Map<Body18, Series>();
  for (const name of names) {
    const xs = despiked.get(name)!;
    const out = [...xs];
    xs.forEach((q, i) => {
      if (q === null) {
        const last = missing[missing.length - 1];
        if (last !== undefined && last.joint === name && last.to === i - 1) last.to = i;
        else missing.push({ joint: name, from: i, to: i });
        return;
      }
      const j = track[i]![name]!;
      const low = j.score !== undefined && j.score < OCCLUSION_SCORE;
      if ((j.state === 'observed' || j.state === 'inferred') && !low) return;
      const m = medianAt(xs, i, OCCLUSION_WINDOW, params.loop)!;
      out[i] = m;
      const moved = Math.hypot(m[0] - q[0], m[1] - q[1]);
      if (!Number.isFinite(moved)) p.add('POSE_JOINT_AT', `${where} frame ${i} joint "${name}" moved ${moved}px to [${m}]; occlusion needs a finite position and distance`);
      occluded.push({ joint: name, frame: i, moved, why: j.state !== 'observed' && j.state !== 'inferred' ? j.state : `score ${j.score!.toFixed(3)} < ${OCCLUSION_SCORE}` });
    });
    unhidden.set(name, out);
  }

  p.throwIfAny();

  // 3. Smoothing.
  let smoothed = new Map<Body18, Series>();
  for (const name of names) smoothed.set(name, savitzkyGolay(unhidden.get(name)!, LEGS.includes(name) ? params.legs : params.rest, params.loop));

  // 4. Floor (loop only).
  let floor: Floor | null = null;
  if (params.loop) {
    const before = lowest(unhidden);
    const after = lowest(smoothed);
    if (before !== null && after !== null) {
      const shift = before - after;
      floor = { before, after, shift };
      for (const name of names) smoothed.set(name, smoothed.get(name)!.map((q) => (q === null ? null : [q[0], q[1] + shift])));
    }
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
    smoothed = r.held;
  }

  const untested: number[] = [];
  for (let i = 0; i < n; i++) if (!testedAt(i, n, params.loop)) untested.push(i);
  const before = jitterOf([...raw.values()], params.loop);
  const after = jitterOf([...smoothed.values()], params.loop);
  for (const [stage, value] of [['before', before.value], ['after', after.value]] as const) {
    if (value !== null && !Number.isFinite(value)) p.add('POSE_CLEANED', `${where} person "${person}" jitter ${stage} clean is ${value}; measured jitter must be finite`);
  }
  for (const h of holds) {
    for (const [kind, value] of [['seconds', h.seconds], ['jitter before', h.jitter.before], ['jitter after', h.jitter.after]] as const) {
      if (value !== null && !Number.isFinite(value)) p.add('CLEAN_HOLD', `${where} joint "${h.joint}" frames ${h.frames.join('–')} has ${kind} ${value}; a hold needs a finite measurement`);
    }
  }
  for (const u of unheld) {
    if (u.value !== null && !Number.isFinite(u.value)) p.add('CLEAN_HOLD', `${where} joint "${u.joint}" frames ${u.frames.join('–')} failed ${u.test} with ${u.value}; the reading must be finite`);
  }
  for (const seam of seams) {
    if (!Number.isFinite(seam.step)) p.add('CLEAN_HOLD', `${where} joint "${seam.joint}" frame ${seam.frame} has seam step ${seam.step}; expected a finite step`);
  }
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
  const { frames, inferred, pelvis, depth } = cleanFrames(seq, smoothed, record, { person, carried, where, problems: p, params });
  const { cleaned: _was, ...rest } = seq;
  return {
    // #92: a loop is one cycle of a gait repeated in place, so it carries no travel of its own.
    seq: { ...rest, ...(params.loop ? { travel: TRAVEL_IN_PLACE } : {}), cleaned: record, frames },
    record,
    figureScale,
    person,
    trunk: { length: trunk, frames: trunkFrames },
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
