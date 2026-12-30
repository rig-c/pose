import type { SkirtPhysicsGridEntry, SkirtPhysicsLinkParams, CorePhysicsRecord, FittedPhysicsConstraint } from './cloth-types.ts';
import type { CompiledDocument } from '@rig-c/core/core';
import type { JointMap } from './map.ts';
import { Problems, isObject } from './problems.ts';
import { attachmentBones } from './rigc.ts';

/**
 * Default parameter grid for `--cloth-track` skirt physics fitting (rig-c/pose#34).
 * These values come from a parameter sweep on one reference dance (an 8-link cone-like
 * rig and a 3-link multi-chain rig), not a physical law:
 * - Family 1 (`cone`, 36 entries): soft root link (`k = 0`) with `inertia` in `{0.50, 0.75}`,
 *   `strength` in `{90, 100, 115}`, `damping` in `{0.975, 0.980, 0.985}`, `mass = 1`,
 *   `mix` in `{0.5, 0.6}`, and stiff lower links (`k >= 1`) with `inertia = 0.1, strength = 400,
 *   damping = 0.95, mass = 1` and matching `mix`.
 * - Family 2 (`uniform`, 36 entries, and `taper`, 12 entries): full-chain wave with `mix = 1.0,
 *   mass = 1` — uniform `inertia` in `{0.50, 0.60, 0.75}` x `strength` in `{100, 108, 115, 122}`
 *   x `damping` in `{0.975, 0.980, 0.985}`, plus a mild root-to-tip taper (`inertia` in `{0.50, 0.75}`
 *   x `strength` in `{120, 135, 150}` x `damping` in `{0.970, 0.980}` on link 0 with `1.5x` strength
 *   and `0.5x` inertia on lower links `k >= 1`).
 * Candidate 0 in `fitSkirtPhysics` always evaluates the rig's own setup values before stepping
 * through this grid.
 */
export const SKIRT_PHYSICS_GRID: ReadonlyArray<SkirtPhysicsGridEntry> = Object.freeze([
  // Family 1: cone-like (soft root link k = 0, stiff lower links k >= 1), 36 candidates
  ...([0.5, 0.6] as const).flatMap((mix) =>
    ([0.5, 0.75] as const).flatMap((inertia) =>
      ([90, 100, 115] as const).flatMap((strength) =>
        ([0.975, 0.98, 0.985] as const).map(
          (damping): SkirtPhysicsGridEntry => ({
            family: 'cone',
            root: { inertia, strength, damping, mass: 1, mix },
            lower: { inertia: 0.1, strength: 400, damping: 0.95, mass: 1, mix },
          }),
        ),
      ),
    ),
  ),
  // Family 2a: uniform full-chain wave (mix = 1.0 across all links), 36 candidates
  ...([0.5, 0.6, 0.75] as const).flatMap((inertia) =>
    ([100, 108, 115, 122] as const).flatMap((strength) =>
      ([0.975, 0.98, 0.985] as const).map((damping): SkirtPhysicsGridEntry => {
        const params: SkirtPhysicsLinkParams = { inertia, strength, damping, mass: 1, mix: 1 };
        return { family: 'uniform', root: params, lower: params };
      }),
    ),
  ),
  // Family 2b: mild root-to-tip taper (1.5x strength, 0.5x inertia on lower links k >= 1), 12 candidates
  ...([0.5, 0.75] as const).flatMap((inertia) =>
    ([120, 135, 150] as const).flatMap((strength) =>
      ([0.97, 0.98] as const).map(
        (damping): SkirtPhysicsGridEntry => ({
          family: 'taper',
          root: { inertia, strength, damping, mass: 1, mix: 1 },
          lower: {
            inertia: Number((0.5 * inertia).toFixed(5)),
            strength: Number((1.5 * strength).toFixed(5)),
            damping,
            mass: 1,
            mix: 1,
          },
        }),
      ),
    ),
  ),
]);

/** Slot-name pattern used when `--skirt-slots` is omitted on `retarget --cloth-track`. */
export const SKIRT_SLOT_PATTERN = /skirt|bottomwear|dress|hem|kilt|gown/i;

/** The five physics constraint properties `fitSkirtPhysics` searches and `emitPhysicsTracks` keys at `t = 0`. */
export const FITTED_PHYSICS_PROPS = ['inertia', 'strength', 'damping', 'mass', 'mix'] as const;

/** Discover the skirt mesh slot(s) and the `rotate > 0` physics constraints driving them, ordered root-to-tip by bone hierarchy. */
export function discoverSkirtPhysics(
  doc: CompiledDocument,
  map: JointMap,
  skirtSlotsOption: readonly string[] | undefined,
  rigWhere: string,
): { slots: string[]; constraints: Array<{ record: CorePhysicsRecord; link: number }> } {
  const p = new Problems();
  const declaredSlots = doc.slots.map((s) => s.name);
  const boneParent = new Map<string, string | null>(doc.bones.map((b) => [b.name, b.parent ?? null]));
  const boneIndex = new Map<string, number>(doc.bones.map((b, i) => [b.name, i]));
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

  const allPhysics = doc.constraints
    .map((c) => c.record)
    .filter((r): r is CorePhysicsRecord => r !== undefined && r.kind === 'physics' && r.rotate > 0);
  const physicsByBone = new Map<string, CorePhysicsRecord[]>();
  for (const c of allPhysics) {
    physicsByBone.set(c.bone, [...(physicsByBone.get(c.bone) ?? []), c]);
  }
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

  const constrainedBones = new Set(matched.map((c) => c.bone));
  const withLinks = matched.map((record) => {
    let link = 0;
    for (let cur = boneParent.get(record.bone) ?? null; cur !== null && !mappedBones.has(cur); cur = boneParent.get(cur) ?? null) {
      if (constrainedBones.has(cur)) link++;
    }
    return { record, link };
  });
  withLinks.sort((a, b) => (boneIndex.get(a.record.bone) ?? 0) - (boneIndex.get(b.record.bone) ?? 0) || a.link - b.link);
  return { slots, constraints: withLinks };
}

/**
 * Emit `t = 0` physics timeline tracks (`inertia`, `strength`, `damping`, `mass`, `mix`) for each
 * fitted constraint onto EVERY animation in `motion.animations`, keeping any non-fitted tracks
 * (`wind`, `gravity`, `reset`, and other constraints) in place so the rebuilt rig plays bit-for-bit
 * what `fitSkirtPhysics` stepped.
 */
export function emitPhysicsTracks<T extends { animations: Record<string, unknown> }>(
  motion: T,
  constraints: readonly FittedPhysicsConstraint[],
): T {
  const targetSet = new Set(constraints.map((c) => c.name));
  const physicsTracks = constraints.flatMap((c) =>
    FITTED_PHYSICS_PROPS.map((property) => ({
      physics: c.name,
      property,
      keys: [{ t: 0, v: [c[property]] }],
    })),
  );

  const rawAnims = isObject(motion.animations) ? motion.animations : {};
  const animations: Record<string, unknown> = {};
  for (const [animName, animVal] of Object.entries(rawAnims)) {
    if (!isObject(animVal)) {
      animations[animName] = animVal;
      continue;
    }
    const existingTracks = Array.isArray(animVal.tracks) ? animVal.tracks : [];
    const kept = existingTracks.filter(
      (tr) => !(isObject(tr) && typeof tr.physics === 'string' && targetSet.has(tr.physics) && typeof tr.property === 'string' && (FITTED_PHYSICS_PROPS as readonly string[]).includes(tr.property)),
    );
    animations[animName] = {
      ...animVal,
      tracks: [...kept, ...physicsTracks],
    };
  }

  return {
    ...motion,
    animations,
  } as T;
}
