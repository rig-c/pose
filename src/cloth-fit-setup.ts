import { poseRawSetup, type CompiledDocument } from '@rig-c/core/core';
import { meshSetupSigns } from './cloth-folds.ts';
import type { discoverSkirtPhysics } from './cloth-physics.ts';
import { Refusal } from './problems.ts';
import { wrap } from './retarget.ts';

/** Discovery and the poser both index these records by name. Only declared entries count. */
export function ownFitAttachments(doc: CompiledDocument): CompiledDocument {
  const skins = doc.skins.map(skin => {
    const attachments: typeof skin.attachments = Object.create(null);
    for (const [slot, table] of Object.entries(skin.attachments)) {
      attachments[slot] = Object.assign(Object.create(null), table);
    }
    return { ...skin, attachments };
  });
  return { ...doc, skins };
}

export function fitSetup(
  doc: CompiledDocument, slotSet: ReadonlySet<string>, discovered: ReturnType<typeof discoverSkirtPhysics>['constraints'],
) {
  // Setup pose for fold orientation signs (read from the setup rest pose for every mesh attachment on the
  // skirt slots, even when a slot shows another attachment or null at setup, matching rig-c's rest table)
  // and initial relative bone angles.
  const setupPose = poseRawSetup(doc);
  const setupSignsByAttachment = new Map<string, Int8Array>();
  for (const d of setupPose.drawn) {
    if (!slotSet.has(d.slot) || d.kind !== 'mesh') continue;
    setupSignsByAttachment.set(`${d.slot}\u0000${d.attachment}`, meshSetupSigns(d.vertices, d.triangles, d.uvs));
  }
  for (const slot of slotSet) {
    const attNames = new Set<string>();
    for (const skin of doc.skins) {
      const perSlot = skin.attachments[slot];
      if (perSlot === undefined) continue;
      for (const [attName, att] of Object.entries(perSlot)) {
        const g = att.geometry;
        if (g !== undefined && (g.kind === 'mesh' || g.kind === 'linkedmesh')) {
          attNames.add(attName);
        }
      }
    }
    for (const attName of attNames) {
      const key = `${slot}\u0000${attName}`;
      if (setupSignsByAttachment.has(key)) continue;
      const restPose = poseRawSetup({
        ...doc,
        slots: doc.slots.map((s) => (s.name === slot ? { ...s, setup: attName } : s)),
      });
      const d = restPose.drawn.find((x) => x.slot === slot && x.attachment === attName && x.kind === 'mesh');
      if (d !== undefined) {
        setupSignsByAttachment.set(key, meshSetupSigns(d.vertices, d.triangles, d.uvs));
      }
    }
  }
  const setupBones = new Map(setupPose.bones.map((b) => [b.name, b]));
  const setupRelDegByBone = new Map<string, number>();
  for (const { record } of discovered) {
    const b = setupBones.get(record.bone);
    const parent = b?.parent ? setupBones.get(b.parent) : undefined;
    if (b === undefined) {
      setupRelDegByBone.set(record.bone, 0);
      continue;
    }
    const diffDeg = b.rotationX - (parent?.rotationX ?? 0);
    if (!Number.isFinite(diffDeg)) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `setup bone "${record.bone}" has non-finite relative rotation ${diffDeg}°` }]);
    }
    setupRelDegByBone.set(record.bone, wrap(diffDeg));
  }
  return { setupSignsByAttachment, setupRelDegByBone };
}
