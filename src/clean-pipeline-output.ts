import type { Cleaned, CleanParams, Series } from './clean-model.ts';
import { smoothPelvis } from './clean-filters.ts';
import { type DerivedDepth, deriveDepth } from './depth.ts';
import type { Body18 } from './joints.ts';
import { type CleanRecord, type DepthSource, type Joint, type PoseFrame, type PoseSequence, sortedJoints } from './pose.ts';
import type { Problems } from './problems.ts';

/** Assemble only the selected person and carry or derive the auxiliary tracks. */
export function cleanFrames(
  seq: PoseSequence, smoothed: ReadonlyMap<Body18, Series>, record: CleanRecord,
  context: { person: string; carried: DepthSource | null; where: string; problems: Problems; params: CleanParams },
) {
  const { person, carried, where, problems: p, params } = context;
  const n = seq.frames.length;
  const inferred = params.hipsInferred === true ? { r_hip: 0, l_hip: 0 } : null;
  const frames: PoseFrame[] = seq.frames.map((f, i) => {
    const q = f.people.find((x) => x.id === person);
    if (q === undefined) return { t: f.t, people: [] };
    const joints: Partial<Record<Body18, Joint>> = {};
    for (const [name, j] of Object.entries(q.joints) as Array<[Body18, Joint]>) {
      const moved = smoothed.get(name)?.[i] ?? null;
      if (moved !== null && (!Number.isFinite(moved[0]) || !Number.isFinite(moved[1]))) {
        p.add('POSE_JOINT_AT', `${where} person "${person}" frame ${i} joint "${name}" cleaned to [${moved}]; its position needs two finite picture coordinates`);
      }
      const out: Joint = moved === null ? { ...j } : { ...j, at: [moved[0], moved[1]] };
      if (inferred !== null && (name === 'r_hip' || name === 'l_hip') && out.state !== 'missing' && out.at !== undefined) {
        out.state = 'inferred';
        inferred[name]++;
      }
      joints[name] = out;
    }
    return { t: f.t, people: [{ id: person, joints: sortedJoints(joints) }] };
  });
  p.throwIfAny();
  // rig-c/pose#288: the pelvis track, its own track over the legs' window (the hips' window), not re-read from the hips.
  let pelvis: Cleaned['pelvis'] = null;
  if (seq.pelvisSource !== undefined) {
    const tilt = seq.frames.map((f) => f.pelvisTilt ?? null);
    const smooth = smoothPelvis(tilt, params.legs, params.loop);
    let moved = 0;
    let read = 0;
    tilt.forEach((v, i) => {
      const w = smooth[i];
      frames[i]!.pelvisTilt = w;
      if (v !== null && w !== null) {
        read++;
        let d = Math.abs(w - v) % 360;
        if (d > 180) d = 360 - d;
        moved = Math.max(moved, d);
      }
    });
    record.params.pelvis = { window: params.legs };
    pelvis = { source: seq.pelvisSource, window: params.legs, read, frames: n, moved };
  }
  // rig-c/pose#281: derived on the cleaned positions, or a measured depth carried through as read.
  let depth: DerivedDepth | null = null;
  if (params.depth !== undefined) {
    depth = deriveDepth(frames.map((f) => f.people[0]?.joints ?? {}));
    depth.frames.forEach((d, i) => {
      for (const [segment, value] of Object.entries(d)) {
        if (!Number.isFinite(value.ratio)) p.add('CLEAN_DEPTH', `${where} frame ${i} segment "${segment}" has derived ratio ${value.ratio}; depth needs a finite length ratio`);
      }
      frames[i]!.depth = d;
    });
    p.throwIfAny();
    record.params.depth = { gait: params.depth };
  } else if (carried === 'measured') seq.frames.forEach((f, i) => (frames[i]!.depth = f.depth ?? {}));
  return { frames, inferred, pelvis, depth };
}
