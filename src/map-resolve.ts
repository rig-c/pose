import { Problems } from './problems.ts';
import {
  type AlternateSet, type FaceAxis, type JointMap, type RigSliders, type RigSet, type RigSets,
  type RigSlots, type Rest,
} from './map-model.ts';
import { pointParts, partBone, descends, aimEnds, rigPoint } from './map-points.ts';
import { faceYawSets, bodyYawSets } from './map-axes.ts';

export function knownSetsOf(map: JointMap, rigSets: RigSets = new Map()): Map<string, RigSet> {
  const out = new Map<string, RigSet>();
  for (const [k, v] of rigSets) out.set(k, v);
  for (const a of map.alternates) if (!out.has(a.name)) out.set(a.name, { slots: a.slots, hides: a.hides });
  return out;
}

/** Check every name the map gives against the rig; every miss is named. */
export function resolveMap(map: JointMap, rest: Rest, where: string, slots: RigSlots = new Map(), rigSets: RigSets = new Map(), sliders: RigSliders = new Map()): void {
  const p = new Problems();
  const all = [...rest.keys()];
  const listed = all.length <= 40 ? all.join(', ') : `${all.slice(0, 40).join(', ')} … (${all.length} in all)`;
  const allSliders = [...sliders.keys()];
  const listedSliders = allSliders.length === 0 ? 'none' : allSliders.join(', ');
  const owner = new Map<string, string>();
  for (const c of map.chains) {
    c.bones.forEach((b, k) => {
      if (!rest.has(b)) {
        p.add('MAP_BONE_EXISTS', `chain "${c.name}" — bone "${b}" is not in the rig; its bones are ${listed}`);
        return;
      }
      const prev = owner.get(b);
      if (prev !== undefined) p.add('MAP_BONE_ONCE', `bone "${b}" is in chain "${prev}" and in chain "${c.name}"; a bone carries one segment`);
      owner.set(b, c.name);
      if (k > 0 && rest.has(c.bones[k - 1]!) && !descends(rest, b, c.bones[k - 1]!)) {
        p.add('MAP_CHAIN_ORDER', `chain "${c.name}" — bone "${b}" does not descend from "${c.bones[k - 1]}"; its parent is "${rest.get(b)!.parent}"`);
      }
      const aim = c.aim[k]!;
      if (aim === 'x') {
        const o = rest.get(b)!;
        if (Math.hypot(o.a, o.c) < 1e-9) p.add('MAP_AIM_LENGTH', `chain "${c.name}" — bone "${b}" has a collapsed x axis at setup (scale 0); aim it at a descendant`);
        return;
      }
      const [from, to] = aimEnds(b, aim);
      const verb = aim.includes('>') ? 'aims through' : 'aims at';
      let ok = true;
      for (const end of [from, to]) {
        for (const part of pointParts(end)) {
          const name = partBone(part);
          const which = part === end ? `"${end}"` : `"${part}" (of "${end}")`;
          if (!rest.has(name)) {
            p.add('MAP_AIM_EXISTS', `chain "${c.name}" — bone "${b}" ${verb} ${which}, which is not in the rig`);
            ok = false;
          } else if (name !== b && !descends(rest, name, b)) {
            p.add('MAP_AIM_DESCENDS', `chain "${c.name}" — bone "${b}" ${verb} "${name}", which does not descend from it; turning "${b}" would not turn that direction`);
            ok = false;
          }
        }
      }
      if (ok) {
        const pf = rigPoint(rest, from)!;
        const pt = rigPoint(rest, to)!;
        if (Math.hypot(pt[0] - pf[0], pt[1] - pf[1]) < 1e-6) p.add('MAP_AIM_LENGTH', `chain "${c.name}" — bone "${b}" aims from "${from}" to "${to}", which are at the same point; the direction is undefined`);
      }
    });
  }
  const t = map.translate;
  if (t !== null) {
    if (!rest.has(t.bone)) p.add('MAP_BONE_EXISTS', `"translate" — bone "${t.bone}" is not in the rig; its bones are ${listed}`);
    else {
      for (const b of owner.keys()) {
        if (descends(rest, t.bone, b)) p.add('MAP_TRANSLATE_PARENT', `"translate" — bone "${t.bone}" descends from "${b}", which chain "${owner.get(b)}" turns; a translated bone's parent frame must not move`);
      }
    }
    for (const r of t.scale.rig) {
      for (const part of pointParts(r)) if (!rest.has(partBone(part))) p.add('MAP_BONE_EXISTS', `"translate" "scale.rig" — "${r}"${part === r ? '' : ` reads "${partBone(part)}", which`} is not a bone in the rig (a point is a bone name, name:tip, or a+b)`);
    }
    const [r0, r1] = t.scale.rig.map((r) => rigPoint(rest, r));
    if (r0 && r1 && Math.hypot(r1[0] - r0[0], r1[1] - r0[1]) < 1e-6) p.add('MAP_TRANSLATE_SCALE', `"translate" "scale.rig" — "${t.scale.rig[0]}" and "${t.scale.rig[1]}" are at the same point; the length is 0`);
  }
  for (const c of map.chains) {
    const b = c.bones[0];
    if (!c.reach || t === null || b === undefined || !rest.has(b) || !rest.has(t.bone)) continue;
    if (b !== t.bone && !descends(rest, b, t.bone)) {
      p.add('MAP_REACH', `chain "${c.name}" — bone "${b}" reaches from its posed origin, but it does not descend from the translated bone "${t.bone}"; its origin would not travel with the anchor`);
    }
  }
  const resolveAxis = (ax: FaceAxis, label: string): void => {
    if (ax.slider !== undefined) {
      const sl = sliders.get(ax.slider) ?? [...sliders.values()].find((s) => s.bone === ax.slider);
      if (sl === undefined) {
        p.add('MAP_SLIDER_EXISTS', `${label} — slider "${ax.slider}" is not in the rig; its sliders are ${listedSliders}`);
        return;
      }
      ax.slider = sl.name;
      if (sl.bone !== null) {
        ax.bone = sl.bone;
        if (!ax.rangeStated) {
          ax.range = [sl.range[0], sl.range[1]];
        } else {
          ax.range = [Math.max(sl.range[0], ax.range[0]), Math.min(sl.range[1], ax.range[1])];
        }
      } else {
        ax.bone = sl.name;
        ax.sliderTrack = sl.name;
        ax.sliderWindow = [0, sl.duration];
        if (!ax.rangeStated) {
          const half = sl.duration > 0 ? Math.round((sl.duration / (2 * 0.0625)) * 1e6) / 1e6 : 15;
          ax.range = [-half, half];
        }
        const key = `slider:${sl.name}`;
        const prev = owner.get(key);
        if (prev !== undefined) p.add('MAP_BONE_ONCE', `slider "${sl.name}" is in ${prev} and in ${label}; a slider carries one time track`);
        owner.set(key, label);
        return;
      }
    }
    if (!rest.has(ax.bone)) {
      p.add('MAP_BONE_EXISTS', `${label} — bone "${ax.bone}" is not in the rig; its bones are ${listed}`);
      return;
    }
    const prev = owner.get(ax.bone);
    if (prev !== undefined) p.add('MAP_BONE_ONCE', `bone "${ax.bone}" is in ${prev.startsWith('"') ? prev : `chain "${prev}"`} and in ${label}; a bone carries one rotate track`);
    owner.set(ax.bone, label);
    const o = rest.get(ax.bone)!;
    if (Math.hypot(o.a, o.c) < 1e-9) p.add('MAP_AIM_LENGTH', `${label} — bone "${ax.bone}" has a collapsed x axis at setup (scale 0)`);
  };
  if (map.face !== undefined) {
    for (const axis of ['yaw', 'pitch'] as const) {
      const ax = map.face[axis];
      if (ax === undefined) continue;
      resolveAxis(ax, `"face.${axis}"`);
    }
  }
  if (map.body?.yaw !== undefined) {
    resolveAxis(map.body.yaw, '"body.yaw"');
  }
  const knownSets = knownSetsOf(map, rigSets);
  const allSets = [...knownSets.keys()];
  const setsListed = allSets.length === 0 ? 'none' : allSets.join(', ');
  const allSlots = [...slots.keys()];
  const slotsListed = allSlots.length === 0 ? 'none' : allSlots.length <= 40 ? allSlots.join(', ') : `${allSlots.slice(0, 40).join(', ')} … (${allSlots.length} in all)`;
  for (const [label, declared] of [['"face.yaw.sets"', faceYawSets(map.face)], ['"body.sets"', bodyYawSets(map.body)]] as const) {
    if (declared === undefined) continue;
    for (const s of declared) {
      const def = knownSets.get(s.set);
      if (def === undefined) {
        p.add('MAP_SET_EXISTS', `${label} — set "${s.set}" is not in the rig; its sets are ${setsListed}`);
        continue;
      }
      if (slots.size === 0) continue;
      for (const [slot, att] of Object.entries(def.slots)) {
        const rs = slots.get(slot);
        if (rs === undefined) p.add('MAP_ALT_SLOT', `set "${s.set}" — slot "${slot}" is not in the rig; its slots are ${slotsListed}`);
        else if (!rs.attachments.has(att)) {
          const has = [...rs.attachments];
          p.add('MAP_ALT_ATTACHMENT', `set "${s.set}" — slot "${slot}" has no attachment "${att}" under any skin; it has ${has.length === 0 ? 'none' : has.join(', ')}`);
        }
      }
      for (const h of def.hides) {
        if (!slots.has(h)) p.add('MAP_ALT_HIDES', `set "${s.set}" hides slot "${h}", which is not in the rig; its slots are ${slotsListed}`);
      }
    }
  }
  resolveAlternates(p, map.alternates, slots);
  if (p.any) p.list.unshift({ code: 'MAP_RESOLVES', text: `${where} does not resolve against the rig` });
  p.throwIfAny();
}

/** Every slot and attachment a set names, against the built rig: each slot exists, each attachment is in its slot under some skin, each hidden slot exists, once. */
function resolveAlternates(p: Problems, alternates: readonly AlternateSet[], slots: RigSlots): void {
  const all = [...slots.keys()];
  const listed = all.length === 0 ? 'none' : all.length <= 40 ? all.join(', ') : `${all.slice(0, 40).join(', ')} … (${all.length} in all)`;
  for (const a of alternates) {
    for (const [slot, att] of Object.entries(a.slots)) {
      const s = slots.get(slot);
      if (s === undefined) p.add('MAP_ALT_SLOT', `set "${a.name}" — slot "${slot}" is not in the rig; its slots are ${listed}`);
      else if (!s.attachments.has(att)) {
        const has = [...s.attachments];
        p.add('MAP_ALT_ATTACHMENT', `set "${a.name}" — slot "${slot}" has no attachment "${att}" under any skin; it has ${has.length === 0 ? 'none' : has.join(', ')}`);
      }
    }
    const seen = new Set<string>();
    for (const h of a.hides) {
      if (!slots.has(h)) p.add('MAP_ALT_HIDES', `set "${a.name}" hides slot "${h}", which is not in the rig; its slots are ${listed}`);
      else if (seen.has(h)) p.add('MAP_ALT_HIDES', `set "${a.name}" hides slot "${h}" twice`);
      seen.add(h);
    }
  }
}
