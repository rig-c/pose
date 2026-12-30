import type { Flip } from './retarget-types.ts';
import { wrap } from './retarget-angles.ts';

type Spread = Omit<Flip, 'chain' | 'bone' | 'joints'>;

/**
 * The flip guard on one angle series (degrees), in place. A turn greater than
 * `threshold` from frame k−1 to frame k is spread: for the smallest h ≥ 1, the
 * angles of frames k−h…k+h−1 are replaced by the straight line from frame
 * k−h−1 to frame k+h, taken through the unwrapped series (each one-frame turn
 * the short way round, so the jump keeps its own direction), such that every
 * one-frame turn in frames k−h…k+h is at or under the threshold. It is centred
 * on the jump, so the step happens when the input put it, spread over 2h frames,
 * and both ends are the input's own angles. A window that would cross the first
 * or the last frame stops there (`clipped`). Windows that overlap — one replaces
 * a frame the other ends on — merge into one line over both, widened again
 * while that line still turns faster than the threshold. Returns the spreads.
 */
export function spreadFlips(angles: number[], threshold: number): Spread[] {
  const n = angles.length;
  if (n < 2) return [];
  const u: number[] = [angles[0]!];
  for (let i = 1; i < n; i++) u.push(u[i - 1]! + wrap(angles[i]! - angles[i - 1]!));
  const fits = (lo: number, hi: number) => Math.abs(u[hi]! - u[lo]!) <= threshold * (hi - lo);
  interface Win { lo: number; hi: number; h: number; start: boolean; end: boolean; turns: Array<{ frame: number; jump: number }> }
  const wins: Win[] = [];
  for (let k = 1; k < n; k++) {
    const jump = u[k]! - u[k - 1]!;
    if (Math.abs(jump) <= threshold) continue;
    let h = 1;
    let lo = Math.max(0, k - h - 1);
    let hi = Math.min(n - 1, k + h);
    while (!fits(lo, hi) && (lo > 0 || hi < n - 1)) {
      h++;
      lo = Math.max(0, k - h - 1);
      hi = Math.min(n - 1, k + h);
    }
    wins.push({ lo, hi, h, start: k - h - 1 < 0, end: k + h > n - 1, turns: [{ frame: k, jump }] });
  }
  // Merge overlapping windows; a merged line that turns too fast widens by one on each side, then merges again.
  for (let changed = true; changed;) {
    changed = false;
    wins.sort((a, b) => a.lo - b.lo);
    for (let i = 0; i + 1 < wins.length; i++) {
      const a = wins[i]!;
      const b = wins[i + 1]!;
      if (b.lo >= a.hi) continue;
      wins.splice(i, 2, { lo: a.lo, hi: Math.max(a.hi, b.hi), h: Math.max(a.h, b.h), start: a.start || b.start, end: a.end || b.end, turns: [...a.turns, ...b.turns].sort((x, y) => x.frame - y.frame) });
      changed = true;
      break;
    }
    if (changed) continue;
    for (const w of wins) {
      if (w.turns.length < 2 || fits(w.lo, w.hi) || (w.lo === 0 && w.hi === n - 1)) continue;
      if (w.lo === 0) w.start = true;
      if (w.hi === n - 1) w.end = true;
      w.lo = Math.max(0, w.lo - 1);
      w.hi = Math.min(n - 1, w.hi + 1);
      w.h++;
      changed = true;
    }
  }
  return wins.map((w) => {
    const step = (u[w.hi]! - u[w.lo]!) / (w.hi - w.lo);
    for (let i = w.lo + 1; i < w.hi; i++) angles[i] = wrap(u[w.lo]! + step * (i - w.lo));
    const top = w.turns.reduce((m, t) => (Math.abs(t.jump) > Math.abs(m.jump) ? t : m));
    return {
      jump: top.jump,
      turns: w.turns,
      frames: [w.lo + 1, w.hi - 1] as [number, number],
      h: w.h,
      step,
      clipped: w.start && w.end ? 'both' : w.start ? 'start' : w.end ? 'end' : null,
    };
  });
}

export function flipLine(f: Flip, times: readonly number[], threshold: number): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  const turns = f.turns.map((t) => `${sg(t.jump)} from frame ${t.frame - 1} to ${t.frame} (t=${times[t.frame - 1]!.toFixed(3)}–${times[t.frame]!.toFixed(3)}s)`).join(', ');
  const span = f.frames[0] > f.frames[1] ? 'no frame (the pose has none between the two)' : f.frames[0] === f.frames[1] ? `frame ${f.frames[0]}` : `frames ${f.frames[0]}–${f.frames[1]}`;
  const clip = f.clipped === null ? '' : f.clipped === 'both' ? '; the window was cut short by both ends of the pose' : `; the window was cut short at the ${f.clipped === 'start' ? 'first' : 'last'} frame of the pose`;
  const still = Math.abs(f.step) > threshold ? ` — still over ${threshold}°: the pose is too short to spread it` : '';
  return `chain "${f.chain}" bone "${f.bone}" (${f.joints[0]} → ${f.joints[1]}) turned ${turns}, over ${threshold}° in one frame; spread over ${span} (h=${f.h}), ${sg(f.step)} per frame${clip}${still}`;
}
