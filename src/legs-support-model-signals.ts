import type { Side } from './legs-chains.ts';

/** A foot's contact on one frame, read from the ankles' vertical speed: one side, both, or neither (null). */
export type Contact = Side | 'both' | null;

export interface SpeedSignal {
  /** Each side's ground speed: the median of its ankle's vertical step (picture px a frame, y down) over the frames outside every jump. */
  ground: Record<Side, number>;
  /** Per frame: the feet that move with the ground, on the step into the frame or the step out of it, and are not `DEPTH_BAND` or more above the other (null on a jump frame or where neither does). */
  contact: Contact[];
  /** The frames the two signals contradict: the lower ankle (by ≥ `PLANT_SWITCH` leg lengths) leaves the ground's speed while the higher moves with it. */
  contradict: number[];
  /** The frames both signals read: outside every jump. */
  read: number;
}

/** rig-c/pose#280: the two support signals of a clip, and which one decided each frame's support. */
export interface SupportSignal {
  /** The frames the signals contradict (`speedSignalOf`), of `read` frames both read. */
  contradict: number[];
  read: number;
  /** Each side's ankle range in the picture, relative to its hip (5th to 95th percentile), px: the stride shows in y on a frontal view and in x on a side view. */
  range: Record<Side, { x: number; y: number }>;
  /** The stride shows in depth (y range over x range on both sides), the signals contradict on more than `FRONTAL_DISAGREE` of the frames, and the ground's motion is resolved (`groundResolved`): the support comes from the vertical speed. */
  frontal: boolean;
  /** Each side's ground speed (`speedSignalOf`): the median vertical step of its ankle, picture px a frame, y down. */
  ground: Record<Side, number>;
  /** The hips' ground speed: the median vertical step of mid_hip outside every jump, picture px a frame, y down (the body approaching a fixed camera, rig-c/pose#379). */
  hipStep: number;
  /**
   * rig-c/pose#379: the ground moves in the picture by at least `STILL_SPEED` a
   * frame — each side's planted feet slide that fast (a gait in place), or the
   * hips do (a gait travelling toward a fixed camera). Only then can the vertical
   * speed tell a still ankle (a heel held on its toe, a swing foot at its apex
   * or hovering before it lands) from one moving with the ground, and only then
   * does it decide. False: the clip is read by ankle height whatever the
   * contradictions, which the `support:` line then says.
   */
  groundResolved: boolean;
  /** Per frame, the vertical speed's reading: the side down, both, or null (a jump, or neither foot moving with the ground). */
  contact: Contact[];
  /** Per frame, ankle height's reading (the support before #280). */
  height: Array<Side | null>;
  /** Per frame, the signal that decided the support: `speed`, `height`, or null where no foot supports. */
  by: Array<'speed' | 'height' | null>;
}
