import type { CompiledDocument } from '@rig-c/core/core';
import type { CorePhysicsRecord } from './cloth-types.ts';
import type { JointMap } from './map.ts';
import { Problems } from './problems.ts';
import { attachmentBones } from './rigc.ts';
import { checkPhysicsValues } from './cloth-physics-values.ts';

/** Slot-name pattern used when `--skirt-slots` is omitted on `retarget --cloth-track`. */
export const SKIRT_SLOT_PATTERN = /skirt|bottomwear|dress|hem|kilt|gown/i;

/** Discover the skirt mesh slot(s) and the `rotate > 0` physics constraints driving them, ordered root-to-tip by bone hierarchy. */
export function discoverSkirtPhysics(
  doc: CompiledDocument,
  map: JointMap,
  skirtSlotsOption: readonly string[] | undefined,
  rigWhere: string,
): { slots: string[]; constraints: Array<{ record: CorePhysicsRecord; link: number }> } {
  const p = new Problems();
  const checkRows = (rows: readonly unknown[], label: string, code: string) => {
    for (const [i, row] of rows.entries()) {
      if (!Object.hasOwn(rows, i) || row == null) p.add(code, `${rigWhere}: missing ${label} ${i}; expected a dense list`);
    }
  };
  checkRows(doc.slots, 'slot', 'CLOTH_FIT_SLOTS');
  checkRows(doc.skins, 'skin', 'CLOTH_FIT_SLOTS');
  checkRows(skirtSlotsOption ?? [], '--skirt-slots slot', 'CLOTH_FIT_SLOTS');
  checkRows(doc.bones, 'bone', 'CLOTH_FIT_CONSTRAINTS');
  checkRows(doc.constraints, 'constraint', 'CLOTH_FIT_CONSTRAINTS');
  checkRows(map.chains, 'chain', 'CLOTH_FIT_CONSTRAINTS');
  p.throwIfAny();
  const declaredSlots = doc.slots.map((s) => s.name);
  const boneParent = new Map<string, string | null>();
  const boneIndex = new Map<string, number>();
  // The compiled model is in parent-first order. Keep all ancestor walks bounded.
  for (const [i, b] of doc.bones.entries()) {
    if (boneIndex.has(b.name) || (b.parent != null && !boneIndex.has(b.parent))) {
      p.add('CLOTH_FIT_CONSTRAINTS', `${rigWhere}: bone "${b.name}" at index ${i} with parent "${b.parent}" must occur once, after its parent`);
    }
    boneParent.set(b.name, b.parent ?? null);
    boneIndex.set(b.name, i);
  }
  for (const chain of map.chains) checkRows(chain.bones, `chain "${chain.name}" bone`, 'CLOTH_FIT_CONSTRAINTS');
  p.throwIfAny();
  const mappedBones = new Set<string>([
    ...map.chains.flatMap((c) => c.bones),
    ...(map.translate !== null ? [map.translate.bone] : []),
  ]);

  // Map each slot to its mesh attachments and the bones that move them.
  const slotMeshBones = new Map<string, Set<string>>();
  for (const s of doc.slots) {
    const bones = new Set<string>();
    let hasMesh = false;
    for (const skin of doc.skins) {
      if (!Object.hasOwn(skin.attachments, s.name)) continue;
      const perSlot = skin.attachments[s.name];
      if (perSlot === undefined) continue;
      for (const [attName, att] of Object.entries(perSlot)) {
        const g = att.geometry;
        if (g !== undefined && (g.kind === 'mesh' || g.kind === 'linkedmesh')) {
          hasMesh = true;
          for (const b of attachmentBones(doc, s.name, attName)) bones.add(b);
        }
      }
    }
    if (hasMesh) slotMeshBones.set(s.name, bones);
  }

  const allPhysics: CorePhysicsRecord[] = [];
  for (const { record } of doc.constraints) {
    if (record?.kind !== 'physics') continue;
    if (!Number.isFinite(record.rotate) || !boneIndex.has(record.bone)) {
      p.add('CLOTH_FIT_CONSTRAINTS', `${rigWhere}: physics constraint "${record.name}" on "${record.bone}" has rotate ${record.rotate}; expected a declared bone and finite rotate`);
    } else if (record.rotate > 0) allPhysics.push(record);
  }
  p.throwIfAny();
  const physicsByBone = new Set(allPhysics.map(c => c.bone));
  const hasPhysicsOnOrAbove = (bone: string): boolean => {
    for (let cur: string | null = bone; cur !== null && !mappedBones.has(cur); cur = boneParent.get(cur) ?? null) {
      if (physicsByBone.has(cur)) return true;
    }
    return false;
  };

  let slots: string[] = [];
  if (skirtSlotsOption !== undefined && skirtSlotsOption.length > 0) {
    const missing = skirtSlotsOption.filter((s) => !declaredSlots.includes(s));
    if (missing.length > 0) {
      p.add(
        'CLOTH_FIT_SLOTS',
        `--skirt-slots names ${missing.map((s) => `"${s}"`).join(', ')}, which ${rigWhere} does not have; its slots are ${declaredSlots.length === 0 ? 'none' : declaredSlots.join(', ')}`,
      );
      p.throwIfAny();
    }
    const noMesh = skirtSlotsOption.filter((s) => !slotMeshBones.has(s));
    if (noMesh.length > 0) {
      p.add(
        'CLOTH_FIT_SLOTS',
        `--skirt-slots names ${noMesh.map((s) => `"${s}"`).join(', ')}, which has no mesh attachment in ${rigWhere} (mesh slots: ${[...slotMeshBones.keys()].join(', ') || 'none'}); skirt physics fitting reads mesh attachments on the skirt slot(s)`,
      );
      p.throwIfAny();
    }
    slots = [...skirtSlotsOption];
  } else {
    const matchingMeshSlots = [...slotMeshBones.keys()].filter((slot) => SKIRT_SLOT_PATTERN.test(slot));
    const withPhysics = matchingMeshSlots.filter((slot) =>
      [...(slotMeshBones.get(slot) ?? [])].some((b) => hasPhysicsOnOrAbove(b)),
    );
    slots = withPhysics.length > 0 ? withPhysics : matchingMeshSlots;
    if (slots.length === 0) {
      p.add(
        'CLOTH_FIT_SLOTS',
        `${rigWhere} has no mesh slot matching ${SKIRT_SLOT_PATTERN} (slots: ${declaredSlots.join(', ') || 'none'}); pass --skirt-slots <s1,s2,...> to name the skirt slot(s)`,
      );
      p.throwIfAny();
    }
  }

  // Collect all bones bound to the chosen skirt slots, then include every rotate > 0 physics constraint on those bones
  // or in the same unmapped physics chain above/below them, stopping at mapped bones.
  const directBones = new Set<string>();
  for (const s of slots) {
    for (const b of slotMeshBones.get(s) ?? []) directBones.add(b);
  }
  const chainBones = new Set<string>();
  for (const b of directBones) {
    for (let cur: string | null = b; cur !== null && !mappedBones.has(cur); cur = boneParent.get(cur) ?? null) {
      if (physicsByBone.has(cur)) chainBones.add(cur);
    }
  }
  // Include any descendant physics bone under a discovered chain bone, stopping at mapped bones.
  for (const c of allPhysics) {
    for (let cur: string | null = c.bone; cur !== null && !mappedBones.has(cur); cur = boneParent.get(cur) ?? null) {
      if (chainBones.has(cur)) {
        chainBones.add(c.bone);
        break;
      }
    }
  }

  const matched = allPhysics.filter((c) => chainBones.has(c.bone));
  if (matched.length === 0) {
    p.add(
      'CLOTH_FIT_CONSTRAINTS',
      `slot(s) ${slots.map((s) => `"${s}"`).join(', ')} in ${rigWhere} have no rotate > 0 physics constraint on their unmapped mesh bones (${[...directBones].join(', ') || 'none'}); declare a physics constraint with rotate > 0 in the rig spec before fitting with --cloth-track`,
    );
    p.throwIfAny();
  }

  checkPhysicsValues(p, rigWhere, matched);
  p.throwIfAny();
  const constrainedBones = new Set(matched.map((c) => c.bone));
  const withLinks = matched.map((record) => {
    let link = 0;
    for (let cur = boneParent.get(record.bone) ?? null; cur !== null && !mappedBones.has(cur); cur = boneParent.get(cur) ?? null) {
      if (constrainedBones.has(cur)) link++;
    }
    return { record, link };
  });
  withLinks.sort((a, b) => boneIndex.get(a.record.bone)! - boneIndex.get(b.record.bone)! || a.link - b.link);
  return { slots, constraints: withLinks };
}
