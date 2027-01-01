/**
 * Who said the hips are `inferred` (#63): `declared` — the person running
 * `rig-pose clean --hips-inferred` said so; `measured` (#86) — a tool read the
 * pelvis line off the picture (`tools/pelvis.py`, after clean) and turned the
 * hip pair to a measured angle on every frame. The exact shape:
 *
 *   { by: "measured", method: string, fit?: { frames, gain, corr },
 *     read: Run[], interpolated: Run[], scaled?: Run[], held: Run[], unmeasured?: Run[],
 *     declined: Array<{ frames: Run, why: string }> }      Run = [first, last]
 *
 * `method` names the reading. Runs are integer frame indices inside the
 * sequence, first ≤ last, increasing and not overlapping within each list.
 * Every frame of the sequence is in exactly one of `read` (the frame's own
 * reading), `interpolated` (a declined frame between two reads close in time,
 * the angle interpolated), `scaled` (#106: a longer declined run taking the
 * detector hip line scaled by `fit.gain`), `held` (the earlier read carried to
 * the end of its run; at the clip's start, the later read) and `unmeasured`
 * (#106: a longer declined run when `fit.corr` < 0.9). `declined` lists, with
 * the reason, exactly the non-read frames. Anything else is refused by name
 * (POSE_CLEANED).
 */
export type Run = [number, number];

export interface PelvisFit {
  frames: number;
  gain: number | null;
  corr: number | null;
}

export type HipsInferred =
  | { by: 'declared' }
  | {
      by: 'measured';
      method: string;
      fit?: PelvisFit;
      read: Run[];
      interpolated: Run[];
      scaled?: Run[];
      held: Run[];
      unmeasured?: Run[];
      declined: Array<{ frames: Run; why: string }>;
    };

/** A copy of the record, in the writer's key order. */
export function copyHipsInferred(h: HipsInferred): HipsInferred {
  const runs = (rs: Run[]): Run[] => rs.map(([a, b]) => [a, b]);
  if (h.by === 'declared') return { by: 'declared' };
  return {
    by: 'measured',
    method: h.method,
    ...(h.fit !== undefined ? { fit: { frames: h.fit.frames, gain: h.fit.gain, corr: h.fit.corr } } : {}),
    read: runs(h.read),
    interpolated: runs(h.interpolated),
    ...(h.scaled !== undefined ? { scaled: runs(h.scaled) } : {}),
    held: runs(h.held),
    ...(h.unmeasured !== undefined ? { unmeasured: runs(h.unmeasured) } : {}),
    declined: h.declined.map((d) => ({ frames: [d.frames[0], d.frames[1]], why: d.why })),
  };
}

/** The frames a `measured` record gives an angle on (read, interpolated, scaled, held), as a set; null for any other record or none. */
export function measuredFrames(h: HipsInferred | undefined): Set<number> | null {
  if (h === undefined || h.by !== 'measured') return null;
  const out = new Set<number>();
  for (const rs of [h.read, h.interpolated, h.scaled ?? [], h.held]) for (const [a, b] of rs) for (let f = a; f <= b; f++) out.add(f);
  return out;
}
