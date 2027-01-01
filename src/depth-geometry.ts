import type { Body18 } from './joints.ts';
import { DEPTH_SEGMENTS, type DepthSegment, type FrameDepth, type Joint, type SegmentDepth } from './pose.ts';
import { Refusal } from './problems.ts';

/** The trunk is side-on when its shoulders and hips are drawn, on average, less than this many trunk lengths (neck → mid_hip) wide. */
export const SIDE_ON = 0.1;

export type Joints = Partial<Record<Body18, Joint>>;

export function checkFrames(frames: readonly unknown[], label: string): void {
  for (let i = 0; i < frames.length; i++) {
    if (!Object.hasOwn(frames, i) || frames[i] == null) {
      throw new Refusal([{ code: 'POSE_DEPTH', text: `${label} frame ${i} is missing, expected an entry on every frame` }]);
    }
  }
}

export function segmentOf(depth: FrameDepth, name: DepthSegment): SegmentDepth | undefined {
  return Object.hasOwn(depth, name) ? depth[name] : undefined;
}

function at(joints: Joints, name: Body18): [number, number] | null {
  const j = Object.hasOwn(joints, name) ? joints[name] : undefined;
  return j === undefined || j.state === 'missing' || !Object.hasOwn(j, 'at') ? null : j.at ?? null;
}

/** A segment's drawn length on a frame; null where a joint is not placed. */
export function drawn(joints: Joints, s: DepthSegment): number | null {
  const [a, b] = DEPTH_SEGMENTS[s];
  const pa = at(joints, a);
  const pb = at(joints, b);
  return pa === null || pb === null ? null : Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
}

/** The trunk's facing on a frame: +1 toward the camera, −1 away, 0 side-on or not placed. */
export function facingOf(joints: Joints): -1 | 0 | 1 {
  return facingAt(joints);
}

/** A standalone reading can be undecided. Derivation names a bad coordinate before writing a sign. */
export function facingAt(joints: Joints, frame?: number): -1 | 0 | 1 {
  const p = (n: Body18) => {
    const point = at(joints, n);
    if (point === null || (Number.isFinite(point[0]) && Number.isFinite(point[1]))) return point;
    if (frame === undefined) return null;
    throw new Refusal([{ code: 'POSE_DEPTH', text: `frame ${frame} joint "${n}" is [${point}], expected finite trunk coordinates` }]);
  };
  const [rs, ls, rh, lh, neck] = [p('r_shoulder'), p('l_shoulder'), p('r_hip'), p('l_hip'), p('neck')];
  if (rs === null || ls === null || rh === null || lh === null || neck === null) return 0;
  // A common power-of-two scale preserves the width/trunk ratio when coordinate sums would overflow.
  const large = [rs[0], ls[0], ...rh, ...lh, ...neck].some(v => Math.abs(v) > Number.MAX_VALUE / 4);
  const scale = large ? 0.125 : 1;
  const trunk = Math.hypot(
    neck[0] * scale - (rh[0] * scale + lh[0] * scale) / 2,
    neck[1] * scale - (rh[1] * scale + lh[1] * scale) / 2,
  );
  if (!(trunk > 0)) return 0;
  const width = (ls[0] * scale - rs[0] * scale + (lh[0] * scale - rh[0] * scale)) / 2 / trunk;
  return width > SIDE_ON ? 1 : width < -SIDE_ON ? -1 : 0;
}

/** The depth one segment adds to its distal joint over its proximal one, px: sign × rest × √(1 − ratio²). */
export function segmentDepth(d: SegmentDepth, length: number): number {
  if (d.sign === 0 || !(d.ratio > 0)) return 0;
  const r = Math.min(d.ratio, 1);
  return d.sign * (length / d.ratio) * Math.sqrt(1 - r * r);
}

/** Consumers of a limb can use a knee alone. Never order an unreadable joint as if it were flat. */
export function jointDepth(d: SegmentDepth, length: number, base: number): number | null {
  if (!Number.isFinite(length) || !Object.hasOwn(d, 'ratio') || !Number.isFinite(d.ratio) || d.ratio < 0 ||
      !Object.hasOwn(d, 'sign') || ![-1, 0, 1].includes(d.sign)) return null;
  const value = base + segmentDepth(d, length);
  return Number.isFinite(value) ? value : null;
}
