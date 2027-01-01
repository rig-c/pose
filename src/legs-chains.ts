import type { Chain, JointMap } from './map.ts';

export type Side = 'r' | 'l';

export const SIDES: readonly Side[] = ['r', 'l'];

/** A segment of one side's hip, knee and ankle. */
export function isLegSegment(a: string, b: string): boolean {
  const side = (x: string) => (x.startsWith('r_') ? 'r' : x.startsWith('l_') ? 'l' : null);
  if (a === b || side(a) === null || side(a) !== side(b)) return false;
  const LEG = ['hip', 'knee', 'ankle'];
  return LEG.includes(a.slice(2)) && LEG.includes(b.slice(2));
}

export interface Leg {
  side: Side;
  chain: Chain;
  /** The chain's last bone: its x axis ends at the ankle (`<bone>:tip`). */
  ankleBone: string;
}

/**
 * Each side's leg: the (non-reach) chain whose last joint is that side's
 * ankle. Every refusal names what it found.
 */
export function legsOf(map: JointMap, why: string): { legs: Record<Side, Leg> } | { problems: string[] } {
  const problems: string[] = [];
  const legs: Partial<Record<Side, Leg>> = {};
  for (const side of SIDES) {
    const ankle = `${side}_ankle`;
    const found = map.chains.filter((c) => !c.reach && c.joints[c.joints.length - 1] === ankle);
    if (found.length !== 1) {
      problems.push(`${why} needs one chain ending at "${ankle}" (its last bone's x axis ends at the ankle); the map has ${found.length === 0 ? 'none' : found.map((c) => `"${c.name}"`).join(', ')}`);
      continue;
    }
    const chain = found[0]!;
    const k = chain.bones.length - 1;
    if (chain.aim[k] !== 'x') problems.push(`${why}: chain "${chain.name}" ends at "${ankle}" with bone "${chain.bones[k]}" aimed ${JSON.stringify(chain.aim[k])}; the ankle is read as that bone's tip, so it must be aimed along its own x axis ("x")`);
    legs[side] = { side, chain, ankleBone: chain.bones[k]! };
  }
  return problems.length > 0 ? { problems } : { legs: legs as Record<Side, Leg> };
}
