import type { LayoutPlacement, LayoutTarget } from './layout-report.ts';
import { stringList } from './layoutmap.ts';
import { isObject } from './problems.ts';

function readTarget(value: unknown): LayoutTarget | null {
  if (!isObject(value) || Object.keys(value).length !== 1) return null;
  if (typeof value.limb === 'string') return { limb: value.limb };
  if (typeof (value.limb ?? value.part) === 'string') return { part: value.part as string };
  return null;
}

/** Decode the producer's fields and retain their wire order. */
export function readPlacement(row: Record<string, unknown>): LayoutPlacement | null {
  const side = 'before' in row === 'after' in row ? null : 'before' in row ? 'before' : 'after';
  const target = side === null ? null : readTarget(row[side]);
  if (typeof row.limb !== 'string' || !stringList(row.parts) || side === null || target === null || !stringList(row.slots) || !stringList(row.target_slots)) return null;
  return { limb: row.limb, parts: [...row.parts], [side]: target, slots: [...row.slots], target_slots: [...row.target_slots] };
}

export const targetText = (t: LayoutTarget): string => ('limb' in t ? `limb "${t.limb}"` : `part "${t.part}"`);
