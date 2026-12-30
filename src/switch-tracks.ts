import type { JointMap, RigSlots } from './map.ts';
import type { AttachmentKey, MotionKey, MotionTrack, SlotTrack, Switch } from './switch-types.ts';
import { keyAtFrame, r3 } from './switch-timing.ts';

/** Initial switch rows. Gesture bridges edit the same rows before key emission. */
export function switchRows(map: JointMap, slots: RigSlots, switches: readonly Switch[], n: number) {
  const slotOrder: string[] = [];
  const boneOrder: string[] = [];
  for (const a of map.alternates) {
    for (const s of [...Object.keys(a.slots), ...a.hides]) if (!slotOrder.includes(s)) slotOrder.push(s);
    for (const b of Object.keys(a.offsets)) if (!boneOrder.includes(b)) boneOrder.push(b);
  }
  const shown = new Map<string, Array<string | null>>();
  const slotSets = map.alternates.some(a => a.swing !== undefined) ? new Map<string, Array<string | null>>() : undefined;
  const markSet = (slot: string, frame: number, set: string): void => {
    if (slotSets === undefined) return;
    if (!slotSets.has(slot)) slotSets.set(slot, Array<string | null>(n).fill(null));
    slotSets.get(slot)![frame] = set;
  };
  const moved = new Map<string, Array<[number, number]>>();
  for (const sw of switches) {
    const values: Array<[string, string | null]> = [...Object.entries(sw.slots), ...sw.hides.map((h): [string, null] => [h, null])];
    for (const [s, v] of values) {
      if (!shown.has(s)) shown.set(s, Array.from({ length: n }, () => slots.get(s)!.setup));
      const row = shown.get(s)!;
      for (let i = sw.frames[0]; i <= sw.frames[1]; i++) { row[i] = v; markSet(s, i, sw.set); }
    }
    for (const [b, o] of Object.entries(sw.offsets)) {
      if (!moved.has(b)) moved.set(b, Array.from({ length: n }, (): [number, number] => [0, 0]));
      const row = moved.get(b)!;
      for (let i = sw.frames[0]; i <= sw.frames[1]; i++) row[i] = o;
    }
  }
  return { shown, moved, markSet, slotSets, slotOrder, boneOrder };
}

export function switchTracks(rows: ReturnType<typeof switchRows>, switches: readonly Switch[], slots: RigSlots, times: readonly number[]) {
  const { shown, moved, markSet, slotOrder, boneOrder } = rows;
  // rig-c/pose#360: a bound span wins its slots outright on its frames.
  for (const sw of switches) {
    if (sw.bound !== true) continue;
    for (let i = sw.frames[0]; i <= sw.frames[1]; i++) {
      for (const [sl, v] of Object.entries(sw.slots)) { shown.get(sl)![i] = v; markSet(sl, i, sw.set); }
      for (const h of sw.hides) { shown.get(h)![i] = null; markSet(h, i, sw.set); }
    }
  }
  const slotTracks: SlotTrack[] = [];
  for (const s of slotOrder) {
    const row = shown.get(s);
    if (row === undefined) continue;
    let prev = slots.get(s)!.setup;
    const keys: AttachmentKey[] = [];
    row.forEach((v, i) => {
      if (v === prev) return;
      keys.push({ t: keyAtFrame(times, i), v });
      prev = v;
    });
    if (keys.length > 0) slotTracks.push({ slot: s, property: 'attachment', keys });
  }
  const offsetTracks: MotionTrack[] = [];
  for (const b of boneOrder) {
    const row = moved.get(b);
    if (row === undefined) continue;
    const keys: MotionKey[] = [{ t: 0, v: [r3(row[0]![0]), r3(row[0]![1])] }];
    row.forEach((v, i) => {
      const prev = row[i - 1];
      if (i === 0 || (prev![0] === v[0] && prev![1] === v[1])) return;
      keys.push({ t: keyAtFrame(times, i), v: [r3(v[0]), r3(v[1])] });
    });
    // Every key but the last holds until the next (a stepped curve on the last has nothing to ease to).
    for (let k = 0; k + 1 < keys.length; k++) keys[k]!.ease = 'stepped';
    offsetTracks.push({ bone: b, property: 'translate', keys });
  }
  return { slotTracks, offsetTracks };
}
