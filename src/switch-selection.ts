import type { Side } from './legs-model.ts';
import type { AlternateSet } from './map.ts';
import { Problems } from './problems.ts';
import { touches } from './switch-groups.ts';
import { boundMasks } from './switch-report-bind.ts';
import { isSpan } from './switch-report-values.ts';
import type { SwitchOptions } from './switch-types.ts';

export const SWITCH_LEAVE_HYSTERESIS = 15;

/** Phase picks and bound overlays are fixed before the angle sets compete. */
export function selectionInputs(sets: readonly AlternateSet[], n: number, opts: SwitchOptions) {
  const problems = new Problems();
  const hyst = opts.switchHysteresis ?? SWITCH_LEAVE_HYSTERESIS;
  for (const [name, value] of Object.entries({
    switchMin: opts.switchMin, switchTolerance: opts.switchTolerance, switchHysteresis: hyst,
  })) {
    if (!Number.isFinite(value) || value < 0) {
      problems.add(name === 'switchMin' ? 'POSE_TIME' : 'POSE_TARGET', `switch selection ${name} is ${value}; expected a finite nonnegative value`);
    }
  }
  // #286: the report's support spans describe one foot or neither on each frame.
  const supportAt: Array<Side | null> = Array(n).fill(null);
  const supports = opts.phaseSupports ?? [];
  for (let k = 0; k < supports.length; k++) {
    const sp = Object.hasOwn(supports, k) ? supports[k] : undefined;
    if (!sp || (sp.side !== 'r' && sp.side !== 'l') || !isSpan(sp.frames) || sp.frames[1] >= n) {
      problems.add('PHASE_FEET', `support ${k} has side ${sp?.side} and frames [${sp?.frames}]; expected r or l and ordered frame indices within ${n} frames`);
      continue;
    }
    for (let i = sp.frames[0]; i <= sp.frames[1]; i++) {
      if (supportAt[i] !== null && supportAt[i] !== sp.side) {
        problems.add('PHASE_FEET', `support ${k} names ${sp.side} on frame ${i}, already assigned to ${supportAt[i]}; expected one supporting side`);
        break;
      }
      supportAt[i] = sp.side;
    }
  }
  problems.throwIfAny();

  // #360: a bound set takes frames only from groups sharing its slots or offset bones.
  const bound = boundMasks(sets, n);
  const boundSets = sets.filter(a => a.bind !== undefined);
  const touching = (group: readonly AlternateSet[]): AlternateSet[] => {
    const ts = new Set(group.flatMap(touches));
    return boundSets.filter(b => touches(b).some(t => ts.has(t)));
  };
  return { hyst, supportAt, bound, boundSets, touching };
}

/** One value per run, with the index of each change for boundary timing. */
export function selectionSegments(pick: ReadonlyArray<AlternateSet | null>) {
  const vals: Array<AlternateSet | null> = [pick[0] ?? null];
  const pos: number[] = [];
  for (let i = 1; i < pick.length; i++) {
    if (pick[i] === pick[i - 1]) continue;
    pos.push(i);
    vals.push(pick[i] ?? null);
  }
  return { vals, pos };
}

/** Set and chain names can both contain colons. Keep the two keys distinct. */
export function heldBySet(holds: readonly { set: string; chain: string }[] = []): Map<string, Set<string>> {
  const held = new Map<string, Set<string>>();
  for (const { set, chain } of holds) {
    if (!held.has(set)) held.set(set, new Set());
    held.get(set)!.add(chain);
  }
  return held;
}
