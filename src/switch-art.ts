import type { AlternateSet, JointMap } from './map.ts';
import type { ShortSwitchInfo } from './switch-types.ts';
import { unaided, TURN_EPS } from './switch-distance.ts';
import { wrap } from './switch-angles.ts';
import { ownValue } from './switch-bridge.ts';

/**
 * rig-c/pose#355: whether an angle set's art may show on frame i: every bone it draws within the tolerance of its drawn
 * angle. The art turn is wrap(target − drawn), held inside the set's `turn` for the bone where it has one; a segment end-on
 * on the frame (its picture length under `--short`'s cutoff of its median, `shortInfo`) is held at the drawn angle while the
 * set shows, so its turn there is 0.
 */
export function artShows(a: AlternateSet, targets: ReadonlyMap<string, readonly number[]>, i: number, tolerance: number, shortInfo?: ShortSwitchInfo, map?: JointMap, raisedByHead = false): boolean {
  if (!Number.isFinite(tolerance) || tolerance < 0) return false;
  for (const [b, drawn] of Object.entries(a.drawn)) {
    if (map !== undefined && !unaided(a, b, map, raisedByHead)) continue;
    const frac = shortInfo?.fractions.get(b);
    if (frac !== undefined && shortInfo !== undefined && Number.isFinite(shortInfo.cutoff) && Object.hasOwn(frac, i) && frac[i]! < shortInfo.cutoff) continue;
    const row = targets.get(b);
    const target = row && Object.hasOwn(row, i) ? row[i] : undefined;
    if (target === undefined || !Number.isFinite(target) || !Number.isFinite(drawn)) return false;
    const diff = target - drawn;
    if (!Number.isFinite(diff)) return false;
    let t = wrap(diff);
    const lim = ownValue(a.turn, b);
    if (lim !== undefined) t = Math.min(Math.max(t, lim[0]), lim[1]);
    if (!Number.isFinite(t) || Math.abs(t) > tolerance + TURN_EPS) return false;
  }
  return true;
}
