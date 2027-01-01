import { FLAT_BAND } from './depth.ts';
import type { ShadeHeldSpan, ShadeSegmentReading, ShadeUnreadSpan, Sign } from './depthshade-model.ts';
import type { DepthSegment } from './pose-model.ts';

/** Mirror depth-scale's last-decision policy, including unread leading/all-tie
 * observations. Reasons describe recorded ratio/sign only, never inferred facing. */
export function heldShadeSigns(segment: DepthSegment, values: ReadonlyArray<{ ratio: number; sign: -1 | 0 | 1 }>, loop: boolean): ShadeSegmentReading {
  let prior: Sign | null = null;
  let seed = -1;
  if (loop) values.forEach((v, i) => { if (v.sign !== 0) { prior = v.sign; seed = i; } });
  const held: ShadeHeldSpan[] = [];
  const unreadFrames: number[] = [];
  const unreadSpans: ShadeUnreadSpan[] = [];
  const unreadReason = values.some(v => v.sign !== 0) ? 'leading-undecided' : 'all-undecided';
  const signs = values.map((v, i) => {
    if (v.sign !== 0) { prior = v.sign; seed = i; return prior; }
    const reason: ShadeHeldSpan['reason'] = v.ratio > FLAT_BAND[1] ? 'above-band' : v.ratio >= FLAT_BAND[0] ? 'flat-band' : 'side-on-or-unread';
    if (prior === null) {
      unreadFrames.push(i);
      const last = unreadSpans.at(-1);
      if (last !== undefined && last.frames[1] === i - 1 && last.sourceReason === reason) last.frames[1] = i;
      else unreadSpans.push({ frames: [i, i], reason: unreadReason, sourceReason: reason });
      return null;
    }
    const last = held.at(-1);
    if (last !== undefined && last.frames[1] === i - 1 && last.sign === prior && last.seedFrame === seed && last.reason === reason) last.frames[1] = i;
    else held.push({ frames: [i, i], sign: prior, seedFrame: seed, reason });
    return prior;
  });
  return { segment, sourceSigns: values.map(v => v.sign), signs, held, unreadFrames, unreadSpans };
}
