import type { AlternateSet } from './map.ts';
import type { Switch, Switches } from './switch-types.ts';

type ChainPicks = Map<string, Array<AlternateSet | null>>;

/** Initialise holds from behind-the-torso drawings before filling gesture gaps. */
export function behindHolds(group: readonly AlternateSet[], switches: readonly Switch[], isBehind: (a: AlternateSet) => boolean, n: number): ChainPicks {
  const sets = new Map(group.map(a => [a.name, a]));
  const rows: ChainPicks = new Map();
  for (const a of group) {
    for (const chain of a.chains) if (!rows.has(chain)) rows.set(chain, Array<AlternateSet | null>(n).fill(null));
  }
  for (const sw of switches) {
    const set = sets.get(sw.set)!;
    if (!isBehind(set)) continue;
    for (const chain of sw.chains) rows.get(chain)!.fill(set, sw.frames[0], sw.frames[1] + 1);
  }
  return rows;
}

/** #360: no hold reaches a bound frame. */
export function appendHolds(out: NonNullable<Switches['chainHolds']>, rows: ChainPicks, blocked: readonly boolean[]): void {
  for (const [chain, row] of rows) {
    for (let i = 0; i < row.length;) {
      const set = row[i];
      if (set === null || blocked[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < row.length && !blocked[j + 1] && row[j + 1] === set) j++;
      out.push({ set: set.name, chain, frames: [i, j] });
      i = j + 1;
    }
  }
}
