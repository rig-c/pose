import type { Feet, FloorShift, Pt, Side } from './legs-model.ts';
import { trackedSides } from './legs-support-runs.ts';
import { Refusal } from './problems.ts';

/** One placement owns its callbacks and shares the same tracked spans across both passes. */
export function plantInputs(feet: Feet, track?: (i: number, s: Side) => number, held?: (i: number, s: Side, at: number) => Pt) {
  const hole = feet.support.findIndex(side => side === undefined);
  if (hole >= 0) throw new Refusal([{ code: 'LEGS_MAP', text: `missing support on frame ${hole}; hip placement needs a side or explicit null` }]);
  return { track, held, tracked: trackedSides(feet, feet.support.length) };
}

export function floorShifts(feet: Feet, heights: readonly number[], y: number): FloorShift[] {
  return feet.supports.map(({ side, frames }, k) => {
    const shift = y - heights[k]!;
    if (!Number.isFinite(shift)) throw new Refusal([{ code: 'LEGS_MAP', text: `side "${side}" on frame ${frames[0]} has floor ${y} and height ${heights[k]}; the shift must be finite` }]);
    return { side, frames: [frames[0], frames[1]], shift };
  });
}

/** Check the entire correction before applying it to the caller's coordinates. */
export function applyDrift(hip: Pt[], perFrame: number) {
  const n = hip.length;
  const drift = perFrame * (n - 1);
  if (!Number.isFinite(drift)) throw new Refusal([{ code: 'LEGS_MAP', text: `hip drift ${drift} over ${n} frames; loop closure needs finite drift` }]);
  for (let i = 0; i < n; i++) {
    const x = hip[i]![0] - perFrame * i;
    if (!Number.isFinite(x)) throw new Refusal([{ code: 'LEGS_MAP', text: `hip x ${x} on frame ${i} after correcting drift ${drift}; loop closure needs finite coordinates` }]);
  }
  for (let i = 0; i < n; i++) hip[i]![0] -= perFrame * i;
  return { drift, frames: n };
}
