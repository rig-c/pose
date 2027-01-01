import type { Rest } from './map.ts';
import { reduceKeys, type ReduceBone } from './reduce.ts';
import type { MotionTrack, Retarget } from './retarget.ts';
import type { indexTracks } from './run-scaled-tracks.ts';

/** Reduce the unscaled rotations and the optional hip translation before solving scaled descendants. */
export function reduceDenseTracks(
  r: Retarget, rest: Rest, tracks: ReturnType<typeof indexTracks>, keep: ReadonlyMap<string, Set<number>>,
  tolerance: number, hipTolerance: number | undefined, own: (bone: string) => { tolerance?: number },
) {
  const { above, rotate, under, dense } = tracks;
  const bones: ReduceBone[] = [...rotate.values()].filter((tr) => !under(tr.bone)).map((tr) => ({ bone: tr.bone, above: above(tr.bone), dense: dense.get(tr.bone)!, keep: keep.get(tr.bone) ?? new Set<number>(), ...own(tr.bone) }));
  const hipTrack = r.origin === null || hipTolerance === undefined ? undefined : r.animation.tracks.find((tr): tr is MotionTrack => 'bone' in tr && tr.property === 'translate' && tr.bone === r.origin!.bone && tr.keys.every((k) => k.ease === undefined));
  const parent = hipTrack === undefined ? null : rest.get(hipTrack.bone)!.parent;
  const pm = parent === null ? null : rest.get(parent)!;
  const out = reduceKeys(r.times, bones, tolerance, hipTrack === undefined ? null : {
    bone: hipTrack.bone,
    dense: hipTrack.keys.map((k) => [k.v[0]!, k.v[1]!]),
    keep: new Set<number>(),
    parent: pm === null ? null : [pm.a, pm.b, pm.c, pm.d],
    tolerance: hipTolerance!,
  });
  for (const [bone, keys] of out.rotate) rotate.get(bone)!.keys = keys;
  if (hipTrack !== undefined && out.hip !== null) hipTrack.keys = out.hip;
  return { bones, out };
}
