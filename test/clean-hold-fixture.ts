import { BODY18 } from '../src/joints.ts';
import { clean } from '../src/clean.ts';
import { type Pt, type Wave, seqOf } from './clean-fixture.ts';

/**
 * The stillness hold (#91), per joint. A figure whose mid-hip travels
 * `path(i)` px in x, every joint carrying its own small deterministic
 * "detector noise" (under 0.4 px a coordinate, so a still joint's 5-frame
 * median speed stays under the 1.5 px/frame that 0.015 trunk lengths is at a
 * 100 px trunk). 30 frames a second.
 */
export const noise = (k: number, i: number): Pt => [0.4 * Math.sin(k * 7.13 + i * 3.71), 0.4 * Math.cos(k * 5.27 + i * 2.93)];
export const travel = (path: (i: number) => number, own?: (k: number, i: number) => number): Wave => (k, i) => {
  const e = noise(k, i);
  return [path(i) + (own?.(k, i) ?? 0) + e[0], e[1]];
};
export const HOLD = { speed: 0.015, reach: 0.03 };
export const runClean = (doc: Record<string, unknown>, hold?: { speed: number; reach: number } | 'off') => clean(seqOf(doc), { loop: false, legs: 1, rest: 1, ...(hold !== undefined ? { hold } : {}) }, undefined, 'mem');
export const R_WRIST = BODY18.indexOf('r_wrist');

/** Moves 3 px a frame (0.03 trunk) for 20 frames, then stands still to the end. */
export const STOPS = travel((i) => 3 * Math.min(i, 20));
/** As STOPS, but the right wrist keeps drifting 0.7 px a frame (0.007 trunk, under the speed limit) after the stop. */
export const WRIST_DRIFTS = travel((i) => 3 * Math.min(i, 20), (k, i) => (k === R_WRIST ? 0.7 * Math.max(0, i - 20) : 0));
/** Moves 3 px a frame to frame 20, stands still to frame 44, moves again from 45. */
export const STOPS_AND_GOES = travel((i) => 3 * (i <= 20 ? i : i <= 44 ? 20 : i - 24));
/** Moves 3 px a frame to frame 20, then drifts 0.3 px a frame: still by speed, and a 3 px reach chops it into holds back to back. */
export const CHOPPED = travel((i) => (i <= 20 ? 3 * i : 60 + 0.3 * (i - 20)));
/** Drifts 1 px a frame (0.01 trunk, under the speed limit) for the whole clip: a 0.5 s span spans 14 px. */
export const DRIFT = travel((i) => 1 * i);
/** Moves 3 px a frame, stopping on one frame (30 repeats 29). */
export const ONE_FRAME_PAUSE = travel((i) => 3 * (i < 30 ? i : i - 1));
/** Moves 3 px a frame, stopping for 0.2 s (frames 30–35 repeat 29): a pause, under the 0.5 s minimum. */
export const SHORT_PAUSE = travel((i) => 3 * (i < 30 ? i : i <= 35 ? 29 : i - 6));

export const spansOf = (c: ReturnType<typeof runClean>): Record<string, Array<[number, number]>> => {
  const out: Record<string, Array<[number, number]>> = {};
  for (const h of c.holds) (out[h.joint] ??= []).push(h.frames);
  return out;
};
