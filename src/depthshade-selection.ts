import { LIMBS, type Limb } from './depth.ts';
import type { ShadeSelection } from './depthshade-model.ts';
import { refuse } from './depthshade-problems.ts';
import type { Chain, JointMap } from './map.ts';

/** A same-side limb segment, identified only by its anatomical joints. */
function shadeLimb(chain: Chain): Limb | undefined {
  return (Object.keys(LIMBS) as Limb[]).find(limb => {
    const side = limb.slice(0, 1);
    const allowed = limb.endsWith('arm') ? [`${side}_shoulder`, `${side}_elbow`, `${side}_wrist`] : [`${side}_hip`, `${side}_knee`, `${side}_ankle`];
    return new Set(chain.joints).size >= 2 && chain.joints.every(joint => allowed.includes(joint));
  });
}
/** Default legs follow map order; an explicit list keeps its first occurrence order. */
export function selectShadeChains(map: JointMap, requested?: readonly string[]): ShadeSelection {
  if (requested === undefined) return { mode: 'default-legs', requested: null, chains: map.chains.filter(chain => shadeLimb(chain)?.endsWith('leg')).map(chain => chain.name) };
  if (requested.length === 0 || requested.some(name => name.trim() === '')) refuse('DEPTH_SHADE_CHAINS', '--depth-shade-chains needs one or more nonempty comma-separated map chain names');
  const names = [...new Set(requested)];
  for (const name of names) {
    const chain = map.chains.find(chain => chain.name === name);
    if (chain === undefined) return refuse('DEPTH_SHADE_CHAINS', `--depth-shade-chains names unknown chain "${name}"; map chains: ${map.chains.map(chain => chain.name).join(', ') || 'none'}`);
    if (shadeLimb(chain) === undefined) refuse('DEPTH_SHADE_CHAINS', `--depth-shade-chains chain "${name}" has joints ${chain.joints.join(' -> ')}; expected at least two distinct joints of one same-side hip/knee/ankle or shoulder/elbow/wrist limb`);
  }
  return { mode: 'explicit', requested: [...names], chains: names };
}
/** Only selected direct mapped bones own RGB; other chains are not inspected. */
export function shadeSlots(map: JointMap, slots: ReadonlyArray<{ name: string; bone: string }>, selection: ShadeSelection = selectShadeChains(map)): Map<Limb, string[]> {
  const owners = new Map<string, Limb>();
  for (const name of selection.chains) {
    const chain = map.chains.find(chain => chain.name === name)!;
    const limb = shadeLimb(chain)!;
    for (const slot of slots.filter(s => chain.bones.includes(s.bone))) {
      const previous = owners.get(slot.name);
      if (previous !== undefined && previous !== limb) refuse('DEPTH_SHADE_MAP', `slot "${slot.name}" belongs to both ${previous} and ${limb}`);
      owners.set(slot.name, limb);
    }
  }
  const out = new Map<Limb, string[]>();
  for (const slot of slots) {
    const limb = owners.get(slot.name);
    if (limb !== undefined) out.set(limb, [...(out.get(limb) ?? []), slot.name]);
  }
  return out;
}
