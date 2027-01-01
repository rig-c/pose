import type { DepthGait } from './pose.ts';

/** How the nod's baseline was read (rig-c/pose#241): none on an in-place sequence (frame 0, no clamp), else the ±0.5 s detrend window, wrapped on a `clean --loop` sequence or cut at the clip's ends. */
export type NodWindow = 'in-place' | 'wrapped' | 'cut';

export interface HeadNodReading {
  bone: string;
  /** The chain that carries the eye line (rig-c/pose#241). */
  chain: string;
  maxNod: number;
  rawY: number[];
  clampedY: number[];
  residual: number[];
  /** The baseline's window (#241), and its half width in frames (0 in place). */
  window: NodWindow;
  halfWin: number;
  /** Whether a translate track was keyed (false: the eyes did not move against the neck past the writer's rounding). */
  keyed: boolean;
}

/** Why the eye-line chain keys no nod (rig-c/pose#241): switched off in the map, or a reading it cannot take. */
export interface NodSkipped {
  bone: string;
  chain: string;
  why: string;
}

/**
 * rig-c/pose#344: in an in-place walk the upper body is the anchor and the pelvis sways under it. The pelvis bone
 * carries the torso (its child), so its turn and its travel would swing the chest around it; the first spine bone
 * (`bone`: the pelvis bone's child on the way to the trunk chain's bone) is keyed with the counter: a rotate of minus
 * the pelvis's turn (none when it is the trunk bone itself, whose aim is already in the world), and a translate that
 * puts its origin back where the pelvis's turn moved it from, up and down, and sideways where it carries `point`
 * (the trunk chain's aim bone: the top of the trunk) on the drawn neck's own sideways path: about the world x `x`
 * (the setup x plus the pelvis's mean travel), the picture's `joint` x less its mean, times `factor` — the pelvis's
 * sideways sway in the rig against the drawing's (`joints[0]`, mid_hip), each its standard deviation over the frames,
 * so the neck sways against the pelvis as the drawing's does; the figure's scale where the drawing's pelvis does not
 * sway. The pelvis's own keys are as read; `neck` is the carried path's peak-to-peak and `sway` the first spine bone's
 * sideways counter's, world units.
 */
export interface TorsoAnchor {
  gait: DepthGait;
  bone: string;
  point: string;
  joint: string;
  x: number;
  factor: number;
  neck: number;
  sway: number;
}

/**
 * rig-c/pose#288: where the pelvis bone's rotation came from. `source` is the
 * track's (`silhouette`, `waistband`, `keys`) or "hip line"; `bone`/`chain` the
 * map's pelvis chain (null without one, when nothing is keyed); `swing` the
 * peak-to-peak of its rotate keys, degrees (null when not keyed); `track` and
 * `hipLine` how many frames each keyed; `trackSource` the track's source when the
 * sequence carries one (also when it read no frame and the hip line was keyed).
 */
export interface PelvisReading {
  source: string;
  trackSource: string | null;
  bone: string | null;
  chain: string | null;
  swing: number | null;
  track: number;
  hipLine: number;
  /** The frames keyed from the hip line on a sequence that carries a track: the frames its reading declined. */
  declined: Array<[number, number]>;
  /** rig-c/pose#344: the torso held over the swaying pelvis, in an in-place walk only. */
  anchor?: TorsoAnchor;
}

export interface FigureScaleFrame {
  frame: number;
  t: number;
  /** Continuous rate-limited figure scale relative to frame 0 (`s[0] = 1`, step ≤ 1%/frame, held on frozen spans). */
  s: number;
  /** Raw standing-height ratio relative to frame 0 (`raw[i] / raw[0]`). */
  rawS: number;
}

export interface FigureScaleReading {
  /** Largest frame-to-frame relative change `|s[i] - s[i-1]| / s[i-1]` and the frame `i` where it occurs. */
  maxStep: { step: number; frame: number; t: number };
  /** Ending scale over frame 0 (`s[n-1] / s[0]`). */
  endOverStart: number;
  /** Per-frame continuous scale `s` and raw scale `rawS`. */
  frames: FigureScaleFrame[];
}
