import type { DrawOrderOffset } from './draworder.ts';
import { runsOf } from './layout-depth.ts';
import type { Resolved } from './layout-offsets.ts';
import type { GroupOrder } from './layout-report.ts';

type Side = 'front' | 'back';

/** At an explicit pelvis target, hold undecided depths across frames and across a loop seam. */
export function holdPelvisOrder(depth: readonly (number | null)[], tie: number | null, setup: Side, loop: boolean): Side[] {
  const pass = (start: Side): Side[] => {
    let chosen = start;
    return depth.map((v) => {
      if (v !== null && tie !== null && v !== 0 && Math.abs(v) >= tie) chosen = v > 0 ? 'front' : 'back';
      return chosen;
    });
  };
  const first = pass(setup);
  return loop && first.length > 0 ? pass(first[first.length - 1]!) : first;
}

export function groupFrames(r: Resolved, state: readonly (Side | null)[], z: Array<number | null>, tie: number | null): { offsets: DrawOrderOffset[][]; report: GroupOrder } {
  // Held missing depth is an order decision, never a measured front/back frame in the report.
  const reported = state.map((s, f) => z[f] === null || tie === null ? null : s);
  const offsets = state.map((s) => (!r.group.keyed || r.pelvis || s === null ? [] : s === 'front' ? r.front : r.back));
  const report = {
    ...r.group, tie,
    front: runsOf(reported.map((s) => s === 'front')),
    back: runsOf(reported.map((s) => s === 'back')),
    frames: {
      front: reported.filter((s) => s === 'front').length,
      back: reported.filter((s) => s === 'back').length,
      unread: reported.filter((s) => s === null).length,
    },
    depthPx: z,
  };
  return { offsets, report };
}
