import type { JointMap, Rest, RigSliders, RigSets, RigSlots } from './map-model.ts';
import { resolveAxes } from './map-resolve-axes.ts';
import { resolveChains, resolveTranslation } from './map-resolve-geometry.ts';
import { resolveSets } from './map-resolve-sets.ts';
import { Problems } from './problems.ts';

export { knownSetsOf } from './map-resolve-sets.ts';

/** Check every name the map gives against the rig; every miss is named. */
export function resolveMap(
  map: JointMap, rest: Rest, where: string, slots: RigSlots = new Map(), rigSets: RigSets = new Map(), sliders: RigSliders = new Map(),
): void {
  const p = new Problems();
  const all = [...rest.keys()];
  const listed = all.length <= 40 ? all.join(', ') : `${all.slice(0, 40).join(', ')} … (${all.length} in all)`;
  const owner = resolveChains(p, map, rest, listed);
  resolveTranslation(p, map, rest, listed, owner);
  resolveAxes(p, map, rest, listed, owner, sliders);
  resolveSets(p, map, slots, rigSets);
  if (p.any) p.list.unshift({ code: 'MAP_RESOLVES', text: `${where} does not resolve against the rig` });
  p.throwIfAny();
}
