import type { Problems } from './problems.ts';
import { RANGE_GAP } from './retarget-alternates.ts';
import { r6 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { WristSpan } from './retarget-placement-span.ts';
import { r3 } from './retarget-readings.ts';
import { type ArtRange, RANGE_SLACK, runsOf } from './switch.ts';

interface TurnReadings {
  upperAsked: number[];
  upperOver: number[];
  foreAsked: number[];
  foreOver: number[];
  heldMiss: number[];
}

function roundedOverflow(arm: WristSpan, bone: string, frame: number, overflow: number, p: Problems): number | null {
  const rounded = r3(overflow);
  if (Number.isFinite(rounded)) return rounded;
  p.add('MAP_ALT_TURN', `set "${arm.set.name}", chain "${arm.job.chain.name}", bone "${bone}", frame ${frame}: art turn overflow ${overflow}° must be finite at report precision`);
  return null;
}

/** Read requested turns and shortfalls from the preceding solve, in switch frame order. */
export function reportPlacedArt(
  art: ArtRange[], arm: WristSpan, { endOf, keyTimes, p }: RetargetInput,
  { upperAsked, upperOver, foreAsked, foreOver, heldMiss }: TurnReadings, heldMissLimit: number,
): void {
  const { set, up, job: { sw: s, chain: c }, b0, b1, turn0, turn1 } = arm;
  // A held upper arm whose re-aimed forearm leaves the wrist more than the held miss limit short of its placed point: ART-RANGE on the upper arm, with the shortfall.
  if (turn0 !== undefined && set.symmetric !== true) {
    for (const [a, b] of runsOf(heldMiss.map((m) => m > heldMissLimit), RANGE_GAP)) {
      let worst = a;
      for (let k = a; k <= b; k++) if (heldMiss[k]! > heldMiss[worst]!) worst = k;
      const first = s.frames[0] + a;
      const last = s.frames[0] + b;
      const maxOverflow = roundedOverflow(arm, b0, s.frames[0] + worst, upperOver[worst]!, p);
      if (maxOverflow === null) continue;
      art.push({ set: set.name, chain: c.name, bone: b0, frames: [first, last], seconds: r6(endOf(last) - keyTimes[first]!), maxOverflow, turn: r3(upperAsked[worst]!), limits: turn0, clamped: true, shortfall: r3(heldMiss[worst]!), ...(up ? {} : { anchor: 'hip' as const }) });
    }
  }
  if (turn1 !== undefined && set.symmetric !== true) {
    for (const [a, b] of runsOf(foreOver.map((o) => o > RANGE_SLACK), RANGE_GAP)) {
      let worst = a;
      for (let k = a; k <= b; k++) if (foreOver[k]! > foreOver[worst]!) worst = k;
      const first = s.frames[0] + a;
      const last = s.frames[0] + b;
      const maxOverflow = roundedOverflow(arm, b1, s.frames[0] + worst, foreOver[worst]!, p);
      if (maxOverflow === null) continue;
      art.push({ set: set.name, chain: c.name, bone: b1, frames: [first, last], seconds: r6(endOf(last) - keyTimes[first]!), maxOverflow, turn: r3(foreAsked[worst]!), limits: turn1, clamped: true });
    }
  }
}
