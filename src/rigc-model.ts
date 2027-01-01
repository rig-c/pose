import { poseRawSetup, type CompiledDocument } from '@rig-c/core/core';
import type { InheritMode, Rest, RestBone, RigSlider, RigSliders, RigSlot, RigSlots } from './map.ts';
import { Refusal } from './problems.ts';

/** Every bone's setup pose, by rig-c's poser, with its model `length` and `inheritMode`. */
export function restOf(doc: CompiledDocument): Rest {
  const lengths = new Map(doc.bones.map((b) => [b.name, b.length ?? 0]));
  const inherits = new Map<string, InheritMode>(
    doc.bones.map((b) => {
      const s = b.inheritMode;
      const folded = s === undefined || s.length === 0 ? 'normal' : `${s[0]!.toLowerCase()}${s.slice(1)}`;
      return [b.name, folded === 'onlyTranslation' || folded === 'noRotationOrReflection' || folded === 'noScale' || folded === 'noScaleOrReflection' ? folded : 'normal'];
    }),
  );
  const out = new Map<string, RestBone>();
  for (const b of poseRawSetup(doc).bones) out.set(b.name, { ...b, length: lengths.get(b.name) ?? 0, inherit: inherits.get(b.name) ?? 'normal' });
  return out;
}

/** Every slot of the build: what it shows at setup, as the compiled model states it, and every attachment any skin gives it. */
export function slotsOf(doc: CompiledDocument): RigSlots {
  const out = new Map<string, RigSlot>();
  for (const s of doc.slots) {
    const attachments = new Set<string>();
    for (const k of doc.skins) {
      if (!Object.hasOwn(k.attachments, s.name)) continue;
      for (const name of Object.keys(k.attachments[s.name] ?? {})) attachments.add(name);
    }
    out.set(s.name, { setup: s.setup, attachments, bone: s.bone });
  }
  return out;
}

/** Every slider constraint of the compiled build (`rig-c/pose#454`), with its dial bone and own value range. */
export function slidersOf(doc: CompiledDocument): RigSliders {
  const out = new Map<string, RigSlider>();
  for (const c of doc.constraints ?? []) {
    if (c.kind !== 'slider' || c.record?.kind !== 'slider') continue;
    const r = c.record;
    const duration = r.timelines?.duration ?? 0;
    const bone = r.bone ?? null;
    const property = r.property ?? null;
    const from = r.from ?? 0;
    const to = r.to ?? 0;
    const scale = r.scale ?? 1;
    const finite = (key: string, value: number) => {
      if (!Number.isFinite(value)) throw new Refusal([{ code: 'RIG_SLIDER', text: `slider "${c.name}" ${key} is ${value}, expected a finite number` }]);
    };
    finite('duration', duration);
    finite('from', from);
    finite('to', to);
    finite('scale', scale);
    const endpoint = (value: number) => {
      finite('range endpoint', value);
      const scaled = value * 1e6;
      return Number.isFinite(scaled) ? Math.round(scaled) / 1e6 : value;
    };
    let range: [number, number];
    if (bone !== null && Math.abs(scale) > 1e-12) {
      const a = endpoint(from - to / scale);
      const b = endpoint(from + (duration - to) / scale);
      range = a <= b ? [a, b] : [b, a];
    } else {
      range = [0, endpoint(duration)];
    }
    out.set(c.name, { name: c.name, animation: r.animation, duration, bone, property, from, to, scale, range });
  }
  return out;
}

/**
 * The bones that move an attachment: a weighted mesh's bindings (a linked mesh
 * its source's), or the slot's bone for anything else — what an uncovered fold
 * names its chains by.
 */
export function attachmentBones(doc: CompiledDocument, slot: string, attachment: string): string[] {
  const slotBone = doc.slots.find((s) => s.name === slot)?.bone;
  const find = (sl: string, name: string) => {
    for (const k of doc.skins) {
      if (!Object.hasOwn(k.attachments, sl)) continue;
      const attachments = k.attachments[sl];
      if (!attachments || !Object.hasOwn(attachments, name)) continue;
      const g = attachments[name]?.geometry;
      if (g !== undefined) return g;
    }
    return undefined;
  };
  let g = find(slot, attachment);
  if (g?.kind === 'linkedmesh') g = find(g.slot, g.source);
  if (g !== undefined && 'vertices' in g && g.vertices.weighted) {
    const bones = new Set<string>();
    for (const v of g.vertices.bindings) for (const b of v) bones.add(b.bone);
    return [...bones];
  }
  return slotBone === undefined ? [] : [slotBone];
}
