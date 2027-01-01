import type { JointMap } from './map.ts';
import type { Retarget } from './retarget.ts';

/** Frame indices that must survive thinning, including both sides of each switch. */
export function reductionBoundaries(r: Retarget, map: JointMap) {
  const keep = new Map<string, Set<number>>();
  const add = (bone: string, ...frames: number[]) => {
    const set = keep.get(bone) ?? new Set<number>();
    for (const frame of frames) if (frame >= 0 && frame < r.times.length) set.add(frame);
    keep.set(bone, set);
  };
  for (const sw of r.switches) {
    const [first, last] = sw.frames;
    for (const chain of map.chains) {
      if (!sw.chains.includes(chain.name)) continue;
      for (const bone of chain.bones) add(bone, first - 1, first, last, last + 1);
    }
  }
  for (const spans of [r.flips, r.short, r.range]) {
    for (const span of spans) add(span.bone, span.frames[0], span.frames[1]);
  }
  return { keep, add };
}

/** Bound the spread argument list independently of the duration of a plant. */
export function* supportBatches([first, last]: readonly [number, number]) {
  const batch = 1024;
  for (let start = first; start <= last; start += batch) {
    yield Array.from({ length: Math.min(batch, last - start + 1) }, (_, i) => start + i);
  }
}
