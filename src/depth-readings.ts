import { checkFrames, facingOf, segmentOf, type Joints } from './depth-geometry.ts';
import { DEPTH_SEGMENT_NAMES, type DepthGait, type DepthSegment, type DepthSource, type FrameDepth } from './pose.ts';
import { Refusal } from './problems.ts';

/** The limbs `layers` orders, each by its segments from the trunk out. */
export const LIMBS = {
  r_arm: ['r_upper_arm', 'r_forearm'],
  l_arm: ['l_upper_arm', 'l_forearm'],
  r_leg: ['r_thigh', 'r_shin'],
  l_leg: ['l_thigh', 'l_shin'],
} as const satisfies Record<string, readonly [DepthSegment, DepthSegment]>;
export type Limb = keyof typeof LIMBS;
export const LIMB_NAMES = Object.keys(LIMBS) as Limb[];

/** One frame's layers: the limbs nearest first, equal depths sharing a layer, and each limb's depth (px, + toward the camera). */
export interface FrameLayers {
  order: Limb[][];
  depth: Partial<Record<Limb, number>>;
}

function depthOf(frame: { depth?: FrameDepth }): FrameDepth | undefined {
  return Object.hasOwn(frame, 'depth') ? frame.depth : undefined;
}

function checkAligned(rows: readonly unknown[], label: string, expected: number): void {
  if (rows.length !== expected) {
    throw new Refusal([{ code: 'POSE_DEPTH', text: `${label} has ${rows.length} frame(s), expected ${expected} to match the depth frames` }]);
  }
  checkFrames(rows, label);
}

/**
 * rig-c/pose#336: the frames of a derived depth on which a shin leans the way the trunk faces — the sign table before
 * #336, where a walk's foreshortened shin read forward. The table since leans it back (−facing) in both gaits, and a run's
 * never changed, so only a record a release before #336 cleaned with `--depth walk` carries one. A record with no
 * foreshortened shin reads the same under both tables and is not listed.
 */
export function forwardShinFrames(track: readonly Joints[], frames: ReadonlyArray<{ depth?: FrameDepth }>): number[] {
  checkFrames(frames, 'depth');
  checkAligned(track, 'joint track', frames.length);
  const out: number[] = [];
  frames.forEach((f, i) => {
    const depth = depthOf(f);
    if (depth === undefined) return;
    const face = facingOf(track[i]!);
    if (face === 0) return;
    for (const s of ['r_shin', 'l_shin'] as const) {
      const d = segmentOf(depth, s);
      if (d !== undefined && Object.hasOwn(d, 'source') && Object.hasOwn(d, 'sign') && d.source === 'derived' && d.sign === face) {
        out.push(i);
        break;
      }
    }
  });
  return out;
}

/** The DEPTH_RECLEAN refusal (#336): the file, the gait it records, the frames (the first five), and what to run. */
export function depthRecleanText(file: string, gait: DepthGait | null, frames: readonly number[]): string {
  const shown = frames.slice(0, 5).join(', ') + (frames.length > 5 ? `, … +${frames.length - 5} more` : '');
  const g = gait ?? 'walk';
  return `${file} carries derived depth (clean --depth ${gait ?? '?'}) whose foreshortened shin leans forward, the way the trunk faces, on ${frames.length} frame(s) (${shown}): the sign table before rig-c/pose#336, where a walk's lifted foot read forward. --draw-order depth reads a walk at the ankle and would draw that foot in front of the supporting leg. Clean it again with this version (rig-pose clean --depth ${g}), which leans a foreshortened shin back in both gaits; a sequence cleaned with --depth run by an earlier release is read as it is (its signs did not change), and measured depth is not checked`;
}

/** A frame's layers as text: "r_arm > l_arm = r_leg > l_leg". */
export const orderText = (order: Limb[][]): string => order.map((g) => g.join(' = ')).join(' > ');

/** The source a sequence's depth came from, or null when its frames carry none. */
export function depthSourceOf(frames: ReadonlyArray<{ depth?: FrameDepth }>): DepthSource | null {
  checkFrames(frames, 'depth');
  for (const f of frames) {
    const depth = depthOf(f);
    if (depth === undefined) continue;
    for (const name of DEPTH_SEGMENT_NAMES) {
      const d = segmentOf(depth, name);
      if (d !== undefined && Object.hasOwn(d, 'source')) return d.source;
    }
  }
  return null;
}

/**
 * retarget's DEPTH line (rig-c/pose#281): where the depth came from, on how many
 * frames the limbs were ordered, and which limb was in front alone how often.
 */
export function depthLine(layers: readonly FrameLayers[], frames: ReadonlyArray<{ depth?: FrameDepth }>, gait: DepthGait | null): string {
  checkAligned(layers, 'layers', frames.length);
  const source = depthSourceOf(frames);
  const from = source === null ? 'the sequence\'s depth (no segment named)' : source === 'derived' ? `the sequence's derived depth (clean --depth ${gait ?? '?'})` : 'the sequence\'s measured depth';
  const ordered = layers.filter((l) => l.order.length > 0).length;
  const front = LIMB_NAMES.map((limb) => `${limb} ${layers.filter((l) => l.order[0]?.length === 1 && l.order[0][0] === limb).length}`).join(', ');
  const tied = layers.filter((l) => (l.order[0]?.length ?? 0) > 1).length;
  return `DEPTH  layers from ${from}: the limbs ordered front to back on ${ordered} of ${layers.length} frame(s); in front alone: ${front}; tied in front on ${tied} (the report's layers)`;
}
