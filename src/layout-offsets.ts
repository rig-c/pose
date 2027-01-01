import type { DrawOrderOffset, DrawOrderReading } from './draworder.ts';
import type { LayoutGroup } from './layout-report.ts';
import { keyAtFrame } from './switch.ts';

export interface Resolved {
  group: LayoutGroup;
  /** Offsets with the group in front of its target, and behind it; empty = the setup order. */
  front: DrawOrderOffset[];
  back: DrawOrderOffset[];
  lo: number;
  hi: number;
  /** #431: move only the declared forearm; keep all other slots' relative order. */
  pelvis?: boolean;
}

/** The run lo.. with `behind`'s slots first: each moved slot's offset from its setup index. */
export function arrangement(names: readonly string[], lo: number, behind: readonly string[], front: readonly string[]): DrawOrderOffset[] {
  return [...behind, ...front].flatMap((slot, k) => (lo + k - names.indexOf(slot) === 0 ? [] : [{ slot, offset: lo + k - names.indexOf(slot) }])).sort((x, y) => names.indexOf(x.slot) - names.indexOf(y.slot));
}

/** Merge the legs' complete keys with adjacent swaps and hip-line placements in setup order. */
export function composeGroupKeys(
  legs: DrawOrderReading, resolved: readonly Resolved[], times: readonly number[], names: readonly string[],
  perFrame: Array<Array<DrawOrderOffset[]>>, states: Array<Array<'front' | 'back' | null>>,
): DrawOrderReading['keys'] {
  const sorted = [...legs.keys].sort((a, b) => a.frame - b.frame);
  const legAt = (f: number): DrawOrderOffset[] => [...sorted].reverse().find((k) => k.frame <= f)?.offsets ?? [];
  const keys: DrawOrderReading['keys'] = [];
  let last = '[]';
  for (let f = 0; f < times.length; f++) {
    let offs = [...legAt(f), ...perFrame.flatMap((g) => g[f] ?? [])].sort((x, y) => names.indexOf(x.slot) - names.indexOf(y.slot));
    if (resolved.some((r) => r.pelvis && r.group.keyed)) {
      // Decode the legs' complete statement first, then compose all forearms in one total order.
      // Only forearms that must cross their target move; all non-forearm slots keep their relative order.
      const placed: Array<string | undefined> = Array(names.length).fill(undefined);
      for (const o of offs) placed[names.indexOf(o.slot) + o.offset] = o.slot;
      const moved = new Set(offs.map((o) => o.slot));
      const remaining = names.filter((n) => !moved.has(n));
      let total = placed.map((n) => n ?? remaining.shift()!);
      const targets = new Map<string, number[]>();
      resolved.forEach((r, i) => {
        if (!r.pelvis || !r.group.keyed) return;
        const id = JSON.stringify(r.group.target);
        targets.set(id, [...(targets.get(id) ?? []), i]);
      });
      for (const indexes of targets.values()) {
        const target = resolved[indexes[0]!]!.group.target;
        const before: string[] = [];
        const after: string[] = [];
        for (const i of [...indexes].sort((a, b) => names.indexOf(resolved[a]!.group.slots[0]!) - names.indexOf(resolved[b]!.group.slots[0]!))) {
          const r = resolved[i]!;
          const state = states[i]![f];
          const own = r.group.slots.map((n) => total.indexOf(n));
          const ts = target.map((n) => total.indexOf(n));
          if (state === 'front' && Math.min(...own) < Math.max(...ts)) after.push(...r.group.slots);
          if (state === 'back' && Math.max(...own) > Math.min(...ts)) before.push(...r.group.slots);
        }
        if (before.length + after.length === 0) continue;
        const moving = new Set([...before, ...after]);
        total = total.filter((n) => !moving.has(n));
        total.splice(Math.min(...target.map((n) => total.indexOf(n))), 0, ...before);
        total.splice(Math.max(...target.map((n) => total.indexOf(n))) + 1, 0, ...after);
      }
      // Re-encode once against setup: one offset per slot, no collisions or out-of-range destinations.
      offs = names.flatMap((slot, i) => total.indexOf(slot) === i ? [] : [{ slot, offset: total.indexOf(slot) - i }]);
    }
    const text = JSON.stringify(offs);
    if (text === last) continue;
    last = text;
    // A leg key on this frame that the groups leave as it is, is written as it is (whatever fields the legs' reading
    // marks it with); one they change keeps those fields, with the merged offsets.
    const leg = sorted.find((k) => k.frame === f);
    if (leg !== undefined && JSON.stringify(leg.offsets ?? []) === text) keys.push(leg);
    else {
      const { offsets: _o, ...own } = leg ?? { frame: f, t: keyAtFrame(times, f) };
      keys.push(offs.length === 0 ? { ...own, frame: f, t: keyAtFrame(times, f) } : { ...own, frame: f, t: keyAtFrame(times, f), offsets: offs });
    }
  }
  return keys;
}
