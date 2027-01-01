/** A change of support needs the other ankle this many leg lengths lower … */
export const PLANT_SWITCH = 0.02;

/** … for at least this long, in seconds (first frame's time to the end of the last, as END-ON times a run). */
export const PLANT_SWITCH_SECONDS = 0.1;

/** A change of support (and a landing) blends the hip over this many frames. */
export const PLANT_BLEND = 3;

/** Both ankles and mid_hip more than this many leg lengths above their rolling floors: a jump. */
export const JUMP_RISE = 0.05;

/** A rolling floor: this percentile of the picture y around the frame. */
export const FLOOR_PERCENTILE = 0.95;

/** The points a jump reads, each above its rolling floor by more than `JUMP_RISE` leg lengths. */
export const JUMP_POINTS = ['r_ankle', 'l_ankle', 'mid_hip'] as const;

/** A jump lasts at least this many frames. */
export const JUMP_FRAMES = 2;

/** A rolling floor: `FLOOR_PERCENTILE` of the picture y over ± this many seconds around the frame. */
export const FLOOR_SECONDS = 1.0;

/** A supporting ankle moving more than this many leg lengths a frame is stepping: its plant is released. */
export const STEP_SPEED = 0.03;

/** A released ankle re-plants once it moves less than this many leg lengths a frame … */
export const STILL_SPEED = 0.01;

/** … for this many frames. */
export const STILL_FRAMES = 2;

/**
 * rig-c/pose#369: the most height a frontal view draws between two feet on the
 * floor, in leg lengths (the clip's mean). Seen from the front a foot's depth is
 * drawn as height, so a planted foot behind may sit above one in front — by a
 * step's depth foreshortened by the camera's elevation: 0.14 on the tests'
 * synthetic frontal walk (#280), where that is the gap on every frame both feet
 * are down. A foot higher than the other by this much or more is in the air and
 * the vertical speed does not read it down. Near the top of a run's swing the
 * lifted foot is nearly still while the landed foot still settles, so on a run's
 * short stances it read as moving with the ground and was planted (0.36 above
 * on the tests' frontal run carried on a floor, 0.72 on a frontal run
 * reference); ankle height reads those frames.
 */
export const DEPTH_BAND = 0.25;
