import type { AlternateSet } from './map.ts';
import { finitePair } from './map-alternates-values.ts';
import { Refusal } from './problems.ts';
import { wrap } from './switch-angles.ts';
import { ownValue } from './switch-bridge-input.ts';
import { RANGE_SLACK } from './switch-coverage.ts';

/** One bone's requested turn correction, before easing at the span edges. */
export function turnAdjustment(set: AlternateSet, bone: string, targets: Map<string, number[]>) {
  const label = `set "${set.name}" bone "${bone}"`;
  const limits = ownValue(set.turn, bone);
  if (!finitePair(limits) || limits[0] > limits[1]) {
    throw new Refusal([{ code: 'MAP_ALT_TURN', text: `${label} has turn limits [${limits}]; expected two finite angles with min ≤ max` }]);
  }
  const drawn = ownValue(set.drawn, bone);
  if (drawn === undefined || !Number.isFinite(drawn)) {
    throw new Refusal([{ code: 'MAP_ALT_TURN', text: `${label} has drawn angle ${drawn}; a turn needs its own finite drawn angle` }]);
  }
  const target = targets.get(bone);
  if (!target) {
    throw new Refusal([{ code: 'MAP_ALT_TURN', text: `${label} has no targets; a turn needs one angle per frame` }]);
  }
  const delta = (i: number): number => {
    const value = Object.hasOwn(target, i) ? target[i] : undefined;
    const t = value !== undefined && Number.isFinite(value) ? wrap(value - drawn) : NaN;
    if (!Number.isFinite(t)) {
      throw new Refusal([{ code: 'MAP_ALT_TURN', text: `${label} on frame ${i} has target ${value}° and drawing ${drawn}°; the turn must be finite` }]);
    }
    const c = Math.min(Math.max(t, limits[0]), limits[1]);
    return Math.abs(c - t) > RANGE_SLACK ? c - t : 0;
  };
  const apply = (i: number, adjustment: number): void => {
    const angle = wrap(target[i]! + adjustment);
    if (!Number.isFinite(angle)) {
      throw new Refusal([{ code: 'MAP_ALT_TURN', text: `${label} on frame ${i} has target ${target[i]}° and adjustment ${adjustment}°; the clamped angle must be finite` }]);
    }
    target[i] = angle;
  };
  return { delta, apply, n: target.length, tightHold: limits[1] - limits[0] <= 10 };
}
