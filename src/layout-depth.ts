import type { Body18 } from './joints.ts';
import { DEPTH_SEGMENTS, type DepthSegment, type FrameDepth, type Joint } from './pose.ts';

export type Joints = Partial<Record<Body18, Joint>>;
export const drawnOf = (j: Joints, s: DepthSegment): number | null => {
  const [a, b] = DEPTH_SEGMENTS[s].map((n) => j[n]);
  return a?.at === undefined || b?.at === undefined || a.state === 'missing' || b.state === 'missing' ? null : Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
};

/** The segment's rest length as the depth states it (drawn ÷ ratio), the median over the frames that name it; null where none does. */
export function restLength(track: readonly Joints[], depth: ReadonlyArray<FrameDepth | undefined>, s: DepthSegment): number | null {
  const vals = track.flatMap((j, i) => {
    const d = depth[i]?.[s];
    const len = drawnOf(j, s);
    return d === undefined || !(d.ratio > 0) || len === null ? [] : [len / d.ratio];
  });
  if (vals.length === 0) return null;
  vals.sort((x, y) => x - y);
  const m = vals.length >> 1;
  return vals.length % 2 === 1 ? vals[m]! : (vals[m - 1]! + vals[m]!) / 2;
}

export const runsOf = (on: readonly boolean[]): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  on.forEach((v, f) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last !== undefined && last[1] === f - 1) last[1] = f;
    else out.push([f, f]);
  });
  return out;
};
