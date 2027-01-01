import type { JointMap, Rest, RestBone } from './map-model.ts';
import { aimEnds, descends, partBone, pointParts, rigPoint } from './map-points.ts';
import type { Problems } from './problems.ts';

export function checkXAxis(p: Problems, bone: RestBone, label: string, remedy = ''): void {
  if (!Number.isFinite(bone.a) || !Number.isFinite(bone.c)) {
    p.add('MAP_AIM_LENGTH', `${label} has setup x axis [${bone.a}, ${bone.c}]; its direction needs finite components`);
  } else if (Math.hypot(bone.a, bone.c) < 1e-9) {
    p.add('MAP_AIM_LENGTH', `${label} has a collapsed x axis at setup (scale 0)${remedy}`);
  }
}

/** Check each chain's bone ownership, order and setup directions. */
export function resolveChains(p: Problems, map: JointMap, rest: Rest, listed: string): Map<string, string> {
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
        checkXAxis(p, rest.get(b)!, `chain "${c.name}" — bone "${b}"`, '; aim it at a descendant');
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
        const dx = pt[0] - pf[0];
        const dy = pt[1] - pf[1];
        const label = `chain "${c.name}" — bone "${b}" aims from "${from}" to "${to}"`;
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) p.add('MAP_AIM_LENGTH', `${label}, giving a setup displacement of [${dx}, ${dy}]; its direction needs finite components`);
        else if (Math.hypot(dx, dy) < 1e-6) p.add('MAP_AIM_LENGTH', `${label}, which are at the same point; the direction is undefined`);
      }
    });
  }
  return owner;
}

/** Check the translation anchor, its setup length and the reach paths it owns. */
export function resolveTranslation(p: Problems, map: JointMap, rest: Rest, listed: string, owner: ReadonlyMap<string, string>): void {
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
    if (r0 && r1) {
      const length = Math.hypot(r1[0] - r0[0], r1[1] - r0[1]);
      const label = `"translate" "scale.rig" — "${t.scale.rig[0]}" and "${t.scale.rig[1]}"`;
      if (!Number.isFinite(length)) p.add('MAP_TRANSLATE_SCALE', `${label} give a setup length of ${length}; the length must be finite`);
      else if (length < 1e-6) p.add('MAP_TRANSLATE_SCALE', `${label} are at the same point; the length is 0`);
    }
  }
  for (const c of map.chains) {
    const b = c.bones[0];
    if (!c.reach || t === null || b === undefined || !rest.has(b) || !rest.has(t.bone)) continue;
    if (b !== t.bone && !descends(rest, b, t.bone)) {
      p.add('MAP_REACH', `chain "${c.name}" — bone "${b}" reaches from its posed origin, but it does not descend from the translated bone "${t.bone}"; its origin would not travel with the anchor`);
    }
  }
}
