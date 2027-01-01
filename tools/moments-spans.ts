import { CROSS_PAST, DEPTH_RATIO, FACE_UNITS, GAP, HAND_SCORE, MEET_GAP, MIN_FRAMES, REASONS, TURN_RATIO, r4, type Reason } from './moments-criteria.ts';
import type { Group } from './moments-geometry.ts';
import type { PoseMarks } from './moments-marks.ts';
import { overlappingMoments } from './moments-overlap.ts';

export interface Moment {
  reason: Reason;
  part: string;
  groups: Group[];
  from: number;
  to: number;
  flagged: number;
  measured: Record<string, number | string>;
}

export function momentSpans(readings: PoseMarks, S: number) {
  const { marks, groupsOf, segments, turnFrame0, faceUnit, shoulderW } = readings;
  // Moments per (reason, part)
  const moments: Moment[] = [];
  let dropped = 0;
  const droppedBy: Record<string, number> = {};
  const split = (k: string) => k.split('\u0000') as [Reason, string];
  const keys = [...marks.keys()].sort((x, y) => {
    const [rx, px] = split(x);
    const [ry, py] = split(y);
    return REASONS.indexOf(rx) - REASONS.indexOf(ry) || (px < py ? -1 : px > py ? 1 : 0);
  });
  const segOf = new Map(segments.map((s) => [s.part, s]));
  const measure = (reason: Reason, part: string, xs: ReadonlyArray<readonly [number, number]>): Record<string, number | string> => {
    const argmin = () => xs.reduce((m, x) => (x[1] < m[1] ? x : m));
    const argmax = () => xs.reduce((m, x) => (x[1] > m[1] ? x : m));
    if (reason === 'turn') {
      const m = xs.reduce((a, x) => (Math.abs(x[1]) < Math.abs(a[1]) ? x : a));
      return { min_ratio: r4(Math.abs(m[1])), at_frame: m[0], threshold: TURN_RATIO, reversed_frames: xs.filter((x) => x[1] < 0).length, frame0_ratio: turnFrame0[part] ?? '-' };
    }
    if (reason === 'depth') {
      const m = argmin();
      const s = segOf.get(part)!;
      return { min_ratio: r4(m[1]), at_frame: m[0], threshold: DEPTH_RATIO, ref_frame: s.refFrame, ref_length_px: r4(s.refLen), proportion_rig_vs_dancer: r4((s.refLen * S) / s.rigLen) };
    }
    if (reason === 'order') {
      if (part.endsWith('over the face')) {
        const m = argmin();
        return { min_distance_in_face_units: r4(m[1]), at_frame: m[0], threshold: FACE_UNITS, face_unit_px: r4(faceUnit) };
      }
      if (part.endsWith('across the torso')) {
        const m = argmax();
        return { max_past_mid_shoulder_in_shoulder_widths: r4(m[1]), at_frame: m[0], threshold: CROSS_PAST, shoulder_width_px: r4(shoulderW) };
      }
      const m = argmin();
      return { min_wrist_gap_in_shoulder_widths: r4(m[1]), at_frame: m[0], threshold: MEET_GAP, shoulder_width_px: r4(shoulderW) };
    }
    if (reason === 'hand') {
      return { candidate: 'a hand shape would be seen here; which shape is not read', min_hand_score: r4(Math.min(...xs.map((x) => x[1]))), score_threshold: HAND_SCORE };
    }
    return { fold_frames: xs.length };
  };
  for (const k of keys) {
    const [reason, part] = split(k);
    const fm = marks.get(k)!;
    const idx = [...fm.keys()].sort((a, b) => a - b);
    const runs: number[][] = [];
    for (const i of idx) {
      const last = runs[runs.length - 1];
      if (last !== undefined && i - last[last.length - 1]! - 1 <= GAP) last.push(i);
      else runs.push([i]);
    }
    for (const run of runs) {
      const from = run[0]!;
      const to = run[run.length - 1]!;
      if (to - from + 1 < MIN_FRAMES) {
        dropped++;
        droppedBy[reason] = (droppedBy[reason] ?? 0) + 1;
        continue;
      }
      moments.push({ reason, part, groups: groupsOf.get(k)!, from, to, flagged: run.length, measured: measure(reason, part, run.map((i) => [i, fm.get(i)!.value] as const)) });
    }
  }

  // Combined: overlapping in time AND sharing a body part, transitively.
  const combined = overlappingMoments(moments)
    .map((members) => {
      const ms = [...members].sort((a, b) => a.from - b.from || a.to - b.to || REASONS.indexOf(a.reason) - REASONS.indexOf(b.reason) || (a.part < b.part ? -1 : a.part > b.part ? 1 : 0));
      return { from: Math.min(...ms.map((m) => m.from)), to: Math.max(...ms.map((m) => m.to)), members: ms };
    })
    .sort((a, b) => a.from - b.from || a.to - b.to);
  return { moments, dropped, droppedBy, combined };
}
