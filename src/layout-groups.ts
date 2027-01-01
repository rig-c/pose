import { arrangement, type Resolved } from './layout-offsets.ts';
import type { GroupOrder, LayoutGroup, LayoutPlacement } from './layout-report.ts';
import { LAYOUT_DEPTHS, type LayoutBinding } from './layoutmap.ts';
import type { JointMap, Rest } from './map.ts';
import { DEPTH_SEGMENTS, type DepthSegment } from './pose.ts';

/** The map bone that carries `segment` (the chain naming its two joints in a row), or null. */
export function segmentBone(map: JointMap, segment: DepthSegment): string | null {
  const [a, b] = DEPTH_SEGMENTS[segment];
  for (const c of map.chains) {
    const k = c.joints.indexOf(a);
    if (k >= 0 && c.joints[k + 1] === b && c.bones[k] !== undefined) return c.bones[k]!;
  }
  return null;
}

export function layoutBones(map: JointMap, rest: Rest, order: ReadonlyArray<{ name: string; bone: string }>) {
  const boneOf = new Map(order.map((s) => [s.name, s.bone]));
  const mapped = new Map(map.chains.flatMap((c) => c.bones.map((b) => [b, c] as const)));
  /** The first chain-mapped bone at or above `bone`, and its chain. */
  const owner = (bone: string) => {
    for (let b: string | null = bone; b !== null; b = rest.get(b)?.parent ?? null) {
      const c = mapped.get(b);
      if (c !== undefined) return { bone: b, chain: c };
    }
    return null;
  };
  // Anatomy comes from explicit consecutive hip joints, never from a chain, slot or bone name.
  const hipBones = new Set(map.chains.flatMap((c) => c.bones.filter((_, i) => (c.joints[i] === 'r_hip' && c.joints[i + 1] === 'l_hip') || (c.joints[i] === 'l_hip' && c.joints[i + 1] === 'r_hip'))));
  const pelvisSlots = new Set(order.filter((s) => hipBones.has(owner(s.bone)?.bone ?? '')).map((s) => s.name));
  return { boneOf, owner, pelvisSlots };
}

/** Build both arrangements and mark groups whose slots conflict with keyed legs. */
export function resolvePlacement(
  pl: LayoutPlacement, b: LayoutBinding, names: readonly string[],
  pelvisSlots: ReadonlySet<string>, legRuns: ReadonlyArray<[number, number]>,
): Resolved {
  const s = pl.slots.map((n) => names.indexOf(n));
  const t = pl.target_slots.map((n) => names.indexOf(n));
  const lo = Math.min(...s, ...t);
  const hi = Math.max(...s, ...t);
  const setup = pl.before !== undefined ? 'before' : 'after';
  const group: LayoutGroup = { limb: pl.limb, parts: [...pl.parts], depth: b.depth, against: b.against, setup, slots: [...pl.slots], target: [...pl.target_slots], keyed: true, tie: null };
  const pelvis = pl.target_slots.every((n) => pelvisSlots.has(n));
  const leg = legRuns.find(([a, z]) => pelvis ? [...s, ...t].some((i) => a <= i && i <= z) : a <= hi && lo <= z);
  if (leg !== undefined) {
    group.keyed = false;
    group.why = `its run (setup slots ${lo}–${hi}) overlaps a keyed leg pair's (${leg[0]}–${leg[1]}), and one key cannot order both`;
  }
  return { group, lo, hi, front: arrangement(names, lo, pl.target_slots, pl.slots), back: arrangement(names, lo, pl.slots, pl.target_slots), ...(pelvis ? { pelvis: true } : {}) };
}

/** #431: absent layout is an explicit not-keyed reading, never a guessed target or depth source. */
export function missingLayoutGroups(map: JointMap, rest: Rest, order: ReadonlyArray<{ name: string; bone: string }>, frames: number): GroupOrder[] {
  const mapped = new Set(map.chains.flatMap((c) => c.bones));
  return LAYOUT_DEPTHS.flatMap((depth) => {
    const bone = segmentBone(map, depth);
    if (bone === null) return [];
    const own = (name: string): boolean => {
      for (let b: string | null = name; b !== null; b = rest.get(b)?.parent ?? null) {
        if (b === bone) return true;
        if (mapped.has(b)) return false;
      }
      return false;
    };
    const slots = order.filter((s) => own(s.bone)).map((s) => s.name);
    if (slots.length === 0) return [];
    const limb = map.chains.find((c) => c.bones.includes(bone))!.name;
    return [{ limb, parts: [], depth, against: 'trunk' as const, setup: null, slots, target: [], keyed: false, tie: null,
      why: 'no limb layout; rig-parts rig writes layout.json beside rig.json from the config limb layout; bind its depth in the map layout',
      front: [], back: [], frames: { front: 0, back: 0, unread: frames }, depthPx: Array<number | null>(frames).fill(null) }];
  });
}
