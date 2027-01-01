import { bodyYawSets, faceYawSets } from './map-axes.ts';
import type { JointMap, RigSet, RigSets, RigSlots } from './map-model.ts';
import type { Problems } from './problems.ts';

export function knownSetsOf(map: JointMap, rigSets: RigSets = new Map()): Map<string, RigSet> {
  const out = new Map<string, RigSet>();
  for (const [k, v] of rigSets) out.set(k, v);
  for (const a of map.alternates) if (!out.has(a.name)) out.set(a.name, { slots: a.slots, hides: a.hides });
  return out;
}

/** Resolve the set names, then check the slots and attachments each declared set uses. */
export function resolveSets(p: Problems, map: JointMap, slots: RigSlots, rigSets: RigSets): void {
  const knownSets = knownSetsOf(map, rigSets);
  const allSets = [...knownSets.keys()];
  const setsListed = allSets.length === 0 ? 'none' : allSets.join(', ');
  const allSlots = [...slots.keys()];
  const slotsListed = allSlots.length === 0 ? 'none' : allSlots.length <= 40 ? allSlots.join(', ') : `${allSlots.slice(0, 40).join(', ')} … (${allSlots.length} in all)`;

  function checkSet(name: string, def: RigSet, uniqueHides: boolean): void {
    for (const [slot, att] of Object.entries(def.slots)) {
      const rs = slots.get(slot);
      if (rs === undefined) p.add('MAP_ALT_SLOT', `set "${name}" — slot "${slot}" is not in the rig; its slots are ${slotsListed}`);
      else if (!rs.attachments.has(att)) {
        const has = [...rs.attachments];
        p.add('MAP_ALT_ATTACHMENT', `set "${name}" — slot "${slot}" has no attachment "${att}" under any skin; it has ${has.length === 0 ? 'none' : has.join(', ')}`);
      }
    }
    const seen = uniqueHides ? new Set<string>() : null;
    for (const h of def.hides) {
      if (!slots.has(h)) p.add('MAP_ALT_HIDES', `set "${name}" hides slot "${h}", which is not in the rig; its slots are ${slotsListed}`);
      else if (seen?.has(h)) p.add('MAP_ALT_HIDES', `set "${name}" hides slot "${h}" twice`);
      seen?.add(h);
    }
  }

  for (const [label, declared] of [['"face.yaw.sets"', faceYawSets(map.face)], ['"body.sets"', bodyYawSets(map.body)]] as const) {
    if (declared === undefined) continue;
    for (const s of declared) {
      const def = knownSets.get(s.set);
      if (def === undefined) p.add('MAP_SET_EXISTS', `${label} — set "${s.set}" is not in the rig; its sets are ${setsListed}`);
      else if (slots.size > 0) checkSet(s.set, def, false);
    }
  }
  for (const a of map.alternates) checkSet(a.name, a, true);
}
