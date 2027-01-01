import type { Body18 } from './joints.ts';

/**
 * The limb segments a frame's `depth` names (rig-c/pose#281), each from its
 * proximal joint to its distal one: the sign is + when the distal joint is
 * nearer the camera than the proximal one.
 */
export const DEPTH_SEGMENTS = {
  r_upper_arm: ['r_shoulder', 'r_elbow'],
  r_forearm: ['r_elbow', 'r_wrist'],
  r_thigh: ['r_hip', 'r_knee'],
  r_shin: ['r_knee', 'r_ankle'],
  l_upper_arm: ['l_shoulder', 'l_elbow'],
  l_forearm: ['l_elbow', 'l_wrist'],
  l_thigh: ['l_hip', 'l_knee'],
  l_shin: ['l_knee', 'l_ankle'],
} as const satisfies Record<string, readonly [Body18, Body18]>;

export type DepthSegment = keyof typeof DEPTH_SEGMENTS;

export const DEPTH_SEGMENT_NAMES = Object.keys(DEPTH_SEGMENTS) as DepthSegment[];

/** Where a segment's depth came from: read off the picture's 2D lengths (`clean --depth`), or a 3D detector's. */
export const DEPTH_SOURCES = ['derived', 'measured'] as const;

export type DepthSource = (typeof DEPTH_SOURCES)[number];

/**
 * One segment's depth on one frame (rig-c/pose#281): `ratio` its drawn length ÷
 * its rest length; `sign` +1 when its distal joint is nearer the camera than its
 * proximal one, −1 farther, 0 flat (or not decided); `source` as above.
 */
export interface SegmentDepth {
  ratio: number;
  sign: -1 | 0 | 1;
  source: DepthSource;
}

export type FrameDepth = Partial<Record<DepthSegment, SegmentDepth>>;

/** The gait `clean --depth` was told the clip is (rig-c/pose#336): the signs are the same for both; it decides the joint `--draw-order depth` orders the legs by. */
export const DEPTH_GAITS = ['walk', 'run'] as const;

export type DepthGait = (typeof DEPTH_GAITS)[number];
