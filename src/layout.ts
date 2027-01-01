/**
 * The limb layout (rig-c/pose#346): `--draw-order depth` also keys each forearm
 * against the trunk, from @rig-c/parts' `layout.json` companion and a binding in
 * the map.
 *
 * - **The companion.** `rig-parts-layout/1`, written by `rig-parts rig` beside
 *   `rig.json` when the config declares a limb `layout` (parts#647):
 *   `{ spec, rig: { file: "rig.json", sha256 }, sets?: { file: "sets.json",
 *   sha256 }, setup_slots, placements: [{ limb, parts, before | after, slots,
 *   target_slots }] }`. Each placement is one declared group: the slots of a
 *   limb's segment parts (`slots`), drawn immediately before or after a
 *   stationary target block (`target_slots`, a `{ limb }` or `{ part }`).
 *   It is read only with `--draw-order depth`, and only when it is beside the
 *   rig. It is read whole or refused: its `rig.sha256` must be the SHA-256 of
 *   the `rig.json` bytes this run reads (`LAYOUT_RIG_SHA`), its `sets` the
 *   `sets.json` beside it, or none when there is none (`LAYOUT_SETS_SHA`), its
 *   `setup_slots` the rig's slots in order (`LAYOUT_SETUP`). The producer's
 *   adjacency is not taken as proof: pose reads each placement's blocks in the
 *   rig's compiled draw order again. Blocks must be unbroken and adjacent, except
 *   explicitly bound forearms against a mapped hip-line target (#431). Those
 *   may be separated and share an identical target; their declared setup side
 *   must still match. Only the forearms move, preserving every other slot
 *   pair's relative order (including the legs).
 * - **The binding.** The map names each group's depth source explicitly, in
 *   `"layout": [{ "limb", "parts", "depth", "against" }]`: `limb` and `parts`
 *   the placement's own (exactly), `depth` the body-18 segment whose depth the
 *   group follows, `against` what its target is. This reader keys `depth`
 *   `r_forearm` or `l_forearm` `against` `"trunk"` (the shoulders' and hips'
 *   plane, depth 0): any other is refused when the map is read (`MAP_LAYOUT`).
 *   A placement the map does not bind is refused by name (`LAYOUT_UNBOUND`);
 *   pose does not find a source by its name, a nearest bone or a zero depth. A
 *   binding no placement has is refused (`LAYOUT_BINDING_UNKNOWN`), and so is a
 *   map binding with no companion beside the rig (`LAYOUT_MISSING`). Each slot
 *   of a bound group must hang on the bone the map gives the segment (or under
 *   it, through no other chain's bone), and no target slot on a limb's
 *   (`LAYOUT_BINDING_BONES`).
 * - The depth rule and tie threshold are described in layout-group-depth.ts.
 *
 * Pure but for `readLayout`, which reads the files beside the rig.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runsOf, type Joints } from './layout-depth.ts';
import { groupDepth } from './layout-group-depth.ts';
import { layoutBones, resolvePlacement, segmentBone } from './layout-groups.ts';
import type { LayoutTarget, LayoutPlacement, Layout, GroupOrder } from './layout-report.ts';
import type { DrawOrderOffset, DrawOrderReading } from './draworder.ts';
import type { JointMap, Rest } from './map.ts';
import { DEPTH_SEGMENTS, type FrameDepth } from './pose.ts';
import { isObject, parseJson, Problems, refuseUnknownKeys, typeName } from './problems.ts';
import { composeGroupKeys, type Resolved } from './layout-offsets.ts';
import { groupName, LAYOUT_DEPTHS, sameList, stringList, type LayoutBinding } from './layoutmap.ts';

export { missingLayoutGroups } from './layout-groups.ts';
export { groupLines, groupsReport } from './layout-report.ts';
export type { LayoutTarget, LayoutPlacement, Layout, LayoutGroup, GroupOrder } from './layout-report.ts';
export { groupName, LAYOUT_AGAINST, LAYOUT_DEPTHS, readLayoutBindings, type LayoutAgainst, type LayoutBinding, type LayoutDepth } from './layoutmap.ts';

export const LAYOUT_FILE = 'layout.json';
export const LAYOUT_SPEC = 'rig-parts-layout/1';

const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const targetText = (t: LayoutTarget): string => ('limb' in t ? `limb "${t.limb}"` : `part "${t.part}"`);

/**
 * The companion beside the rig, read and validated against the bytes this run reads; null when there is none.
 * `rig` is the rig.json path; its `slots` (the setup order) are read from those same bytes.
 */
export function readLayout(rig: string): Layout | null {
  const dir = dirname(rig);
  const path = join(dir, LAYOUT_FILE);
  if (!existsSync(path)) return null;
  const bytes = readFileSync(path);
  const doc = parseJson(bytes.toString('utf8'), path, 'LAYOUT_JSON');
  const p = new Problems();
  if (!isObject(doc) || doc.spec !== LAYOUT_SPEC) {
    p.add('LAYOUT_SPEC', `${path} is not a ${LAYOUT_SPEC} companion: "spec" is ${isObject(doc) ? typeName(doc.spec) : typeName(doc)}`);
    p.throwIfAny();
  }
  const d = doc as Record<string, unknown>;
  refuseUnknownKeys(p, 'LAYOUT_SHAPE', path, d, ['spec', 'rig', 'sets', 'setup_slots', 'placements']);
  const hashOf = (k: 'rig' | 'sets', file: string): string | null => {
    const v = d[k];
    if (!isObject(v) || v.file !== file || typeof v.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(v.sha256)) {
      p.add('LAYOUT_SHAPE', `${path} "${k}" is ${JSON.stringify(v) ?? typeName(v)}; it is { "file": "${file}", "sha256": <64 hex> }`);
      return null;
    }
    refuseUnknownKeys(p, 'LAYOUT_SHAPE', `${path} "${k}"`, v, ['file', 'sha256']);
    return v.sha256;
  };
  const rigBytes = readFileSync(rig);
  const rigSha = hashOf('rig', 'rig.json');
  const rigHave = sha(rigBytes);
  if (rigSha !== null && rigSha !== rigHave) p.add('LAYOUT_RIG_SHA', `${path} is bound to rig.json sha256 ${rigSha}, and ${rig} is ${rigHave}: the layout was written for other rig bytes (rig-parts rig writes both); a stale layout is not read`);
  const setsPath = join(dir, 'sets.json');
  if ('sets' in d) {
    const want = hashOf('sets', 'sets.json');
    if (want !== null) {
      if (!existsSync(setsPath)) p.add('LAYOUT_SETS_SHA', `${path} is bound to sets.json sha256 ${want}, and there is no ${setsPath}`);
      else if (sha(readFileSync(setsPath)) !== want) p.add('LAYOUT_SETS_SHA', `${path} is bound to sets.json sha256 ${want}, and ${setsPath} is ${sha(readFileSync(setsPath))}: the layout was written for other set bytes`);
    }
  } else if (existsSync(setsPath)) p.add('LAYOUT_SETS_SHA', `${path} is bound to no sets.json, and ${setsPath} is beside the rig: the layout was written for a rig without those sets`);
  const rigDoc = parseJson(rigBytes.toString('utf8'), rig, 'RIG_JSON');
  const rigSlots = isObject(rigDoc) && Array.isArray(rigDoc.slots) ? rigDoc.slots.map((s: unknown) => (isObject(s) && typeof s.name === 'string' ? s.name : '')) : [];
  const setup = stringList(d.setup_slots) ? d.setup_slots : null;
  if (setup === null) p.add('LAYOUT_SHAPE', `${path} "setup_slots" is ${typeName(d.setup_slots)}; it is the rig's slot names in setup order`);
  else if (!sameList(setup, rigSlots)) p.add('LAYOUT_SETUP', `${path} "setup_slots" (${setup.length}) is not ${rig}'s slots in order (${rigSlots.length}); first difference at index ${setup.findIndex((s, i) => s !== rigSlots[i])}`);
  const placements: LayoutPlacement[] = [];
  if (!Array.isArray(d.placements)) p.add('LAYOUT_SHAPE', `${path} "placements" is ${typeName(d.placements)}; it is an array`);
  else
    d.placements.forEach((x: unknown, i: number) => {
      const pw = `${path} placements[${i}]`;
      if (!isObject(x)) return p.add('LAYOUT_SHAPE', `${pw} is ${typeName(x)}; a placement is { limb, parts, before | after, slots, target_slots }`);
      refuseUnknownKeys(p, 'LAYOUT_SHAPE', pw, x, ['limb', 'parts', 'before', 'after', 'slots', 'target_slots']);
      const target = (v: unknown): LayoutTarget | null => (isObject(v) && Object.keys(v).length === 1 && typeof (v.limb ?? v.part) === 'string' ? (typeof v.limb === 'string' ? { limb: v.limb } : { part: v.part as string }) : null);
      const side = 'before' in x === 'after' in x ? null : 'before' in x ? 'before' : 'after';
      const t = side === null ? null : target(x[side]);
      if (typeof x.limb !== 'string' || !stringList(x.parts) || side === null || t === null || !stringList(x.slots) || !stringList(x.target_slots)) {
        return p.add('LAYOUT_SHAPE', `${pw} is ${JSON.stringify(x)}; a placement is { "limb", "parts": [...], exactly one of "before" / "after": { "limb" } | { "part" }, "slots": [...], "target_slots": [...] }`);
      }
      placements.push({ limb: x.limb, parts: [...x.parts], [side]: t, slots: [...x.slots], target_slots: [...x.target_slots] });
    });
  p.throwIfAny();
  return { path, sha256: sha(bytes), setup: setup!, placements };
}

/** Each placement's adjacency, read again in the rig's compiled draw order: problems by name (the producer's word is not taken). */
function adjacencyProblems(p: Problems, layout: Layout, names: readonly string[], pelvis: ReadonlySet<string>): void {
  const seen = new Map<string, LayoutPlacement>();
  for (const pl of layout.placements) {
    const where = `${layout.path}: ${groupName(pl)} ${pl.before !== undefined ? `before ${targetText(pl.before)}` : `after ${targetText(pl.after!)}`}`;
    const idx = (ns: readonly string[]) => ns.map((n) => names.indexOf(n));
    const [s, t] = [idx(pl.slots), idx(pl.target_slots)];
    const run = (ix: number[]) => ix.every((v, i) => v >= 0 && (i === 0 || v === ix[i - 1]! + 1));
    const missing = [...pl.slots, ...pl.target_slots].filter((n) => !names.includes(n));
    if (missing.length > 0) p.add('LAYOUT_ADJACENCY', `${where}: slot(s) ${missing.map((n) => `"${n}"`).join(', ')} are not in the rig's draw order`);
    else if (!run(s) || !run(t)) p.add('LAYOUT_ADJACENCY', `${where}: its ${run(s) ? 'target' : 'group'} slots (${(run(s) ? pl.target_slots : pl.slots).join(', ')}) are not one unbroken run of the rig's draw order`);
    else if (pl.before !== undefined ? s[s.length - 1]! + 1 !== t[0] : t[t.length - 1]! + 1 !== s[0]) {
      // #431: only an explicitly bound hip-line target may be separated from its forearm.
      // The declared setup side must still be true; no other adjacency rule is relaxed.
      const separated = pl.before !== undefined ? s[s.length - 1]! < t[0]! : t[t.length - 1]! < s[0]!;
      if (!separated || !pl.target_slots.every((n) => pelvis.has(n))) p.add('LAYOUT_ADJACENCY', `${where}: the group is not drawn immediately ${pl.before !== undefined ? 'before' : 'after'} its target in the rig's draw order`);
    }
    for (const n of [...pl.slots, ...pl.target_slots]) {
      const other = seen.get(n);
      const sharedPelvis = other !== undefined && pl.target_slots.includes(n) && other.target_slots.includes(n) && !pl.slots.includes(n) && !other.slots.includes(n) && sameList(pl.target_slots, other.target_slots) && pl.target_slots.every((x) => pelvis.has(x));
      if (other !== undefined && !sharedPelvis) p.add('LAYOUT_ADJACENCY', `${where}: slot "${n}" is also in ${groupName(other)}; placements are disjoint except for an identical hip-line target`);
      else seen.set(n, pl);
    }
  }
}

/** The limb joints: a chain naming one maps a limb (an arm or a leg). */
const LIMB_JOINTS = new Set(['r_elbow', 'r_wrist', 'l_elbow', 'l_wrist', 'r_knee', 'r_ankle', 'l_knee', 'l_ankle']);

/**
 * The bindings against the companion, before the gate: every placement bound, every binding a placement's. Problems by
 * name; nothing is guessed. `bindings` undefined is a map with no `layout`.
 */
export function bindingProblems(layout: Layout | null, bindings: readonly LayoutBinding[] | undefined, rig: string, map: string): Problems {
  const p = new Problems();
  if (layout === null) {
    if (bindings !== undefined) p.add('LAYOUT_MISSING', `${map} binds ${bindings.map(groupName).join(', ')} in "layout", and there is no ${join(dirname(rig), LAYOUT_FILE)} beside ${rig} (rig-parts rig writes it where the config declares a limb layout); a binding with no placement is not read`);
    return p;
  }
  const bound = (pl: LayoutPlacement) => bindings?.find((b) => b.limb === pl.limb && sameList(b.parts, pl.parts));
  for (const pl of layout.placements) {
    if (bound(pl) !== undefined) continue;
    p.add('LAYOUT_UNBOUND', `${layout.path} places ${groupName(pl)} ${pl.before !== undefined ? `before ${targetText(pl.before)}` : `after ${targetText(pl.after!)}`}, and ${map} binds no depth source for it: --draw-order depth keys a group only by the source its map names — add { "limb": "${pl.limb}", "parts": ${JSON.stringify(pl.parts)}, "depth": ${LAYOUT_DEPTHS.map((d) => `"${d}"`).join(' | ')}, "against": "trunk" } to the map's "layout"; no source is taken from a name, a nearest bone or a zero depth`);
  }
  for (const b of bindings ?? []) {
    if (!layout.placements.some((pl) => pl.limb === b.limb && sameList(pl.parts, b.parts))) p.add('LAYOUT_BINDING_UNKNOWN', `${map} "layout" binds ${groupName(b)}, and ${layout.path} has no such placement (it places ${layout.placements.map(groupName).join(', ') || 'none'})`);
  }
  return p;
}

/**
 * The bound groups, resolved on the built rig: problems by name for a placement whose blocks are not adjacent in the
 * compiled order, or whose slots are not on the bones its binding names. `order` is the compiled model's slots in setup
 * order; `legRuns` the setup-index runs of the keyed leg pairs (a group overlapping one is not keyed, said why).
 */
export function resolveGroups(layout: Layout, bindings: readonly LayoutBinding[], map: JointMap, rest: Rest, order: ReadonlyArray<{ name: string; bone: string }>, legRuns: ReadonlyArray<[number, number]>): { groups: Resolved[]; problems: Problems } {
  const p = new Problems();
  const names = order.map((s) => s.name);
  const { boneOf, owner, pelvisSlots } = layoutBones(map, rest, order);
  adjacencyProblems(p, layout, names, pelvisSlots);
  const groups: Resolved[] = [];
  for (const pl of layout.placements) {
    const b = bindings.find((x) => x.limb === pl.limb && sameList(x.parts, pl.parts))!;
    const where = `${groupName(pl)} (bound to ${b.depth} against the ${b.against})`;
    const seg = segmentBone(map, b.depth);
    if (seg === null) {
      p.add('LAYOUT_BINDING_BONES', `${where}: no chain of the map names ${DEPTH_SEGMENTS[b.depth].join(' then ')}, so no bone carries ${b.depth}`);
      continue;
    }
    // Each group slot on the segment's bone or under it through no other chain's bone: the forearm's own art (a hand under it rides along).
    const off = pl.slots.filter((n) => {
      const bone = boneOf.get(n);
      if (bone === undefined) return false;
      return owner(bone)?.bone !== seg;
    });
    if (off.length > 0) p.add('LAYOUT_BINDING_BONES', `${where}: slot(s) ${off.map((n) => `"${n}" on bone "${boneOf.get(n) ?? '?'}"`).join(', ')} hang on neither bone "${seg}" (the map's ${b.depth}) nor under it; the group's depth source is the bone its art is on`);
    // The target is the trunk: no slot of it under a chain naming a limb joint.
    const limbTarget = pl.target_slots.filter((n) => {
      const o = boneOf.get(n) === undefined ? null : owner(boneOf.get(n)!);
      return o !== null && o.chain.joints.some((j) => LIMB_JOINTS.has(j));
    });
    if (limbTarget.length > 0) p.add('LAYOUT_BINDING_BONES', `${where}: target slot(s) ${limbTarget.map((n) => `"${n}" (chain "${owner(boneOf.get(n)!)!.chain.name}")`).join(', ')} are a limb's, not the trunk's`);
    groups.push(resolvePlacement(pl, b, names, pelvisSlots, legRuns));
  }
  return { groups, problems: p };
}

/**
 * The groups' order per frame, merged with the legs' keys into one timeline. `legs` is `drawOrderFromDepth`'s reading;
 * its keys are complete statements, so the legs' offsets on a frame are the last key's at or before it. Returns the
 * reading with the merged keys (its pairs, spans and gaps the legs' own) and each group's frames.
 */
export function keyGroups(legs: DrawOrderReading, resolved: readonly Resolved[], track: readonly Joints[], depth: ReadonlyArray<FrameDepth | undefined>, times: readonly number[], order: ReadonlyArray<{ name: string }>, loop = false): { reading: DrawOrderReading; groups: GroupOrder[] } {
  const names = order.map((s) => s.name);
  const groups: GroupOrder[] = [];
  const perFrame: Array<Array<DrawOrderOffset[]>> = [];
  const states: Array<Array<'front' | 'back' | null>> = [];
  const problems = new Problems();
  for (const r of resolved) {
    const { tie, z } = groupDepth(r, track, depth, problems);
    // Preserve adjacent chest semantics; only an explicit pelvis target holds undecided depths (#434).
    const chest = z.map((v): 'front' | 'back' | null => (v === null || tie === null ? null : v > 0 && v >= tie ? 'front' : 'back'));
    const pass = (start: 'front' | 'back'): Array<'front' | 'back'> => {
      let chosen = start;
      return z.map((v) => {
        if (v !== null && tie !== null && v !== 0 && Math.abs(v) >= tie) chosen = v > 0 ? 'front' : 'back';
        return chosen;
      });
    };
    const first = r.pelvis ? pass(r.group.setup === 'after' ? 'front' : 'back') : chest;
    const state = r.pelvis && loop && first.length > 0 ? pass(first[first.length - 1]!) : first;
    // Held missing depth is an order decision, never a measured front/back frame in the report.
    const reported = state.map((s, f) => z[f] === null || tie === null ? null : s);
    states.push(state);
    perFrame.push(state.map((s) => (!r.group.keyed || r.pelvis || s === null ? [] : s === 'front' ? r.front : r.back)));
    groups.push({ ...r.group, tie, front: runsOf(reported.map((s) => s === 'front')), back: runsOf(reported.map((s) => s === 'back')), frames: { front: reported.filter((s) => s === 'front').length, back: reported.filter((s) => s === 'back').length, unread: reported.filter((s) => s === null).length }, depthPx: z });
  }
  problems.throwIfAny();
  const keys = composeGroupKeys(legs, resolved, times, names, perFrame, states);
  return { reading: { ...legs, keys }, groups };
}
