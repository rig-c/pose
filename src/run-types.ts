import type { ClothWindow } from './compare.ts';
import type { RetargetOptions } from './retarget.ts';

export interface RetargetArgs extends RetargetOptions {
  /** #408: closed external calibration; absent preserves the legacy output. */
  shoulderLiftFile?: string;
  /** #34: fit the skirt's physics constraints to a reference cloth track (`rig-c-cloth-track/0`). Absent: no physics fit, output as before. */
  clothTrackFile?: string;
  /** #34: windows in seconds (`t0-t1,...`) over which the cloth fit evaluates lag, swing ratio, and overshoot. */
  clothWindows?: ClothWindow[];
  /** #34: comma-separated slot names whose drawn attachments form the skirt (default: discovered from slots naming `skirt` or `bottomwear`). */
  skirtSlots?: string[];
  rig: string;
  map: string;
  pose: string;
  out: string;
  name: string;
  coco: boolean;
  /** `--smooth`'s value when given: an alias since #67 — the cleaning carries the smoothing; it prints so and changes nothing. */
  smoothAlias?: string;
  person?: string;
  baseMotion?: string;
  /** Passed to rigc build as --images: the directory the rig spec's images resolve in, when rig.json's own `images` does not point there (a copied rig). */
  images?: string;
  profile: 'spine' | 'rig-play';
  /** Keep the gated build here. */
  build?: string;
  /**
   * With `build`: echoed verbatim into the build's record (`retarget.json`, #270) as `reference`;
   * never read, never checked to exist. Absent, the record has no `reference` key.
   */
  reference?: string;
  /** Keep rigc's render of the animation (frames, contact sheet, folds.json) here. */
  render?: string;
  /** @rig-c/parts' `parts.json` (or the directory holding it): the neighbour pairs the seam reading reads (#216). */
  parts?: string;
  /** Write the run's measurements as JSON here. */
  report?: string;
  /** Write the sequence's per-frame relative figure scale and pan as a sidecar JSON here (#161). */
  camera?: string;
  /** The rig's animation read as its idle (default: idle); naming one the motion spec lacks is refused. */
  idle?: string;
  /** Loop the idle's dropped tracks into the new animation (#43 item 2). */
  carryIdle?: boolean;
  /** A rig-pose-tracks/1 fragment merged into the new animation. */
  merge?: string;
  /** Thin the mapped bones' rotate keys within this many degrees (#32). */
  reduce?: number;
  /** With reduce: a map chain's own tolerance in degrees, by chain name, in place of `reduce` on its bones (#283). */
  reduceChains?: Record<string, number>;
  /** With reduce: thin the hip's translate keys within this many rig units. */
  reduceHip?: number;
  /** With reduce and plantFeet: keep each support span's frames on the supporting leg at its dense keys (#251). */
  reduceKeepPlanted?: boolean;
  /**
   * What stdout carries (rig-c/pose#238). `default`: the CLEAN line's hold record
   * as a count and each hinge's wrong-way frames as one line; `verbose`: every
   * line in full, as before #238; `summary`: the run line, one line per measure
   * (GATE, FEET, LIFT, JITTER, LAND) and the `wrote` lines. Refusals are the
   * same in all three and the gate is the same gate.
   */
  output?: 'default' | 'verbose' | 'summary';
  /** `--draw-order depth` (rig-c/pose#304): key the animation's draw order from the sequence's depth. Absent: no draw-order key, the output as before. */
  drawOrder?: 'depth';
  /** #446: optional light RGB shade from derived depth; absent keeps output bytes. */
  depthShade?: number;
  /** #446: exact mapped limb chain names; absent shades anatomical legs only. */
  depthShadeChains?: string[];
  /** `--contact-keys` (rig-c/pose#303): the hand contact keys' file, `rig-pose-contact-keys/1`. Absent: the support as read, the output as before. */
  contactKeysFile?: string;
}

export interface RunResult {
  lines: string[];
  written: boolean;
}
