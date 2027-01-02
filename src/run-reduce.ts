import type { JointMap, Rest } from './map.ts';
import { reduceScale, SCALE_REDUCE, smoothTrunk, type Reduced, type ReduceRow } from './reduce.ts';
import type { retarget } from './retarget.ts';
import { reductionBoundaries, supportBatches } from './run-boundaries.ts';
import { reduceDenseTracks } from './run-dense.ts';
import { indexTracks, reduceScaledTracks } from './run-scaled-tracks.ts';

/**
 * The retarget's rotate tracks (and with a hip tolerance, its translate) thinned
 * in place (#32), on the final keys: the plant, the one floor, the stretches and
 * the in-place closure all live inside `retarget`, so they are done (#94).
 */
export function reduceTracks(r: ReturnType<typeof retarget>, map: JointMap, rest: Rest, tolerance: number, hipTolerance: number | undefined, keepPlanted: boolean, tolOf: (bone: string) => number = () => tolerance): Reduced {
  const n = r.times.length;
  const { keep, add } = reductionBoundaries(r, map);
  const mapped = new Set(r.targets.keys());
  if (keepPlanted && r.feet !== null && r.ankles !== null) {
    for (const s of r.feet.supports) {
      for (const frames of supportBatches(s.frames)) {
        for (let b: string | null = r.ankles.bones[s.side]; b !== null; b = rest.get(b)!.parent) {
          if (mapped.has(b)) add(b, ...frames);
          if (b === r.origin?.bone) break;
        }
      }
    }
  }
  const tracks = indexTracks(r, rest, mapped);
  const { rotate, scalex, under } = tracks;
  // #283: a bone whose chain --reduce names carries its own tolerance; every other takes the run's.
  const own = (b: string): { tolerance?: number } => (tolOf(b) === tolerance ? {} : { tolerance: tolOf(b) });
  const { bones, out } = reduceDenseTracks(r, rest, tracks, keep, tolerance, hipTolerance, own);
  if (scalex.size === 0) return out;

  // #116: smooth the trunk-and-head chain within the stated tolerance while keeping limb landings and jitter within 0.04.
  const trunkBones = new Set(
    map.chains
      .filter((c) => c.bones.length === 1 && !(c.joints.includes('r_hip') && c.joints.includes('l_hip')))
      .map((c) => c.bones[0]!),
  );
  smoothTrunk(r.times, bones, tolerance, out, trunkBones);
  for (const [bone, keys] of out.rotate) rotate.get(bone)!.keys = keys;

  // #94: the scales of the bones the key formula holds for, then the bones under a scaled bone, parents first.
  const rows = new Map<string, ReduceRow>();
  for (const row of out.rows) if (row.kind === 'angle') rows.set(`rotate ${row.bone}`, row);
  const scaleAt = new Map<string, number[]>();
  const keepOf = (b: string) => keep.get(b) ?? new Set<number>();
  for (const [bone, tr] of scalex) {
    if (under(bone)) continue;
    const red = reduceScale(r.times, bone, r.scales.get(bone) ?? tr.keys.map((k) => k.v[0]!), keepOf(bone), SCALE_REDUCE);
    tr.keys = red.keys;
    scaleAt.set(bone, red.at);
    rows.set(`scalex ${bone}`, red.row);
  }
  return reduceScaledTracks({ r, rest, mapped, tracks, n, tolerance, own, keepOf, out, scaleAt, rows });
}
