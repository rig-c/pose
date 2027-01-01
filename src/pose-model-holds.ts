import type { Body18 } from './joints.ts';

/** The stillness hold's figures (#91): speed in trunk lengths per frame, reach in trunk lengths, the shortest hold in seconds, the blend in frames. */
export interface HoldParams {
  speed: number;
  reach: number;
  minSeconds: number;
  blend: number;
}

/**
 * One stillness hold of one joint: its frames (inclusive), and the joint's
 * jitter inside them before and after, px/f². `after` is 0 on a hold held at
 * its median throughout; on a hold that carries a seam's cross-fade it is the
 * ramp's own curvature, expected and not noise (the lines print "ramp").
 */
export interface CleanHold {
  joint: Body18;
  frames: [number, number];
  excursion?: [number, number];
  jitter: { before: number | null; after: number | null };
}

/** Two holds of one joint meeting (back to back, or a gap of under 6 frames): the second's first frame, the step between their medians in trunk lengths, and the gap in frames (cross-faded). */
export interface CleanSeam {
  joint: Body18;
  frame: number;
  step: number;
  gap: number;
}

/**
 * A run of frames (`frames`, inside a region the holds cover) on which a joint
 * has a position and no hold, with the test it fails there: `speed` (its
 * largest median speed, trunk lengths a frame; null where its speed is not
 * known on some frame), `reach` (its largest distance from its median over the
 * run, trunk lengths), `short` (it passes both and the run lasts under the
 * minimum; the figure is its seconds), or `span` (it passes all three and its
 * spans broke elsewhere; the figure is its reach).
 */
export interface CleanUnheld {
  joint: Body18;
  frames: [number, number];
  test: 'speed' | 'reach' | 'short' | 'span';
  value: number | null;
}

export const holdParamsOf = (h: HoldParams | 'off'): HoldParams | 'off' => (h === 'off' ? 'off' : { speed: h.speed, reach: h.reach, minSeconds: h.minSeconds, blend: h.blend });

export const copyHold = (h: CleanHold): CleanHold => ({ joint: h.joint, frames: [h.frames[0], h.frames[1]], ...(h.excursion !== undefined ? { excursion: [h.excursion[0], h.excursion[1]] as [number, number] } : {}), jitter: { before: h.jitter.before, after: h.jitter.after } });

export const copyUnheld = (u: CleanUnheld): CleanUnheld => ({ joint: u.joint, frames: [u.frames[0], u.frames[1]], test: u.test, value: u.value });
