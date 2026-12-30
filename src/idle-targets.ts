/** A rigc-motion track as the motion spec states it: one target field, a property, keys, and whatever else it carries. */
export type RigcTrack = Record<string, unknown> & { property: string; keys: RigcKey[] };
export type RigcKey = Record<string, unknown> & { t: number; v: unknown; ease?: string; curve?: number[] };

/** The six target fields of a track (AUTHORING §4.4). */
export const TARGET_FIELDS = ['bone', 'slot', 'group', 'physics', 'path', 'slider'] as const;
type TargetKind = (typeof TARGET_FIELDS)[number];

/** What each bone and slot property poses, channel by channel: two tracks that share a channel key the same thing. */
export const BONE_CHANNELS: Readonly<Record<string, readonly string[]>> = {
  translate: ['translatex', 'translatey'], translatex: ['translatex'], translatey: ['translatey'],
  scale: ['scalex', 'scaley'], scalex: ['scalex'], scaley: ['scaley'],
  shear: ['shearx', 'sheary'], shearx: ['shearx'], sheary: ['sheary'],
  rotate: ['rotate'], inherit: ['inherit'],
};
export const SLOT_CHANNELS: Readonly<Record<string, readonly string[]>> = {
  attachment: ['attachment'], rgba: ['rgb', 'alpha'], rgb: ['rgb'], alpha: ['alpha'], rgba2: ['rgb', 'alpha', 'dark'], rgb2: ['rgb', 'dark'],
};
/** A bone property whose setup value, as a key states it, is known without reading the rig: translate and shear add to setup (0), scale multiplies it (1). */
const BONE_IDENTITY: Readonly<Record<string, number>> = {
  translate: 0, translatex: 0, translatey: 0, shear: 0, shearx: 0, sheary: 0, rotate: 0, scale: 1, scalex: 1, scaley: 1,
};

/** A target and its name: `bone "neck"`, `group "eyes"`. */
export interface Target {
  kind: TargetKind;
  name: string;
}

export function targetOf(track: Record<string, unknown>): Target | null {
  const found = TARGET_FIELDS.filter((f) => typeof track[f] === 'string');
  return found.length === 1 ? { kind: found[0]!, name: track[found[0]!] as string } : null;
}

/** `group "eyes" (eye_r, eye_l) scaley`, `bone "chest_ctl" translatey`. */
export function trackLabel(track: RigcTrack, groups: Readonly<Record<string, readonly string[]>>): string {
  const t = targetOf(track);
  if (t === null) return `a track with no single target, property ${JSON.stringify(track.property)}`;
  const group = t.kind === 'group' ? own(groups, t.name) : undefined;
  const members = group === undefined ? '' : ` (${group.join(', ')})`;
  return `${t.kind} "${t.name}"${members} ${track.property}`;
}

/**
 * Every channel a track poses, as `family:name:channel`: a group's members are
 * bones, slots or physics constraints by its property (AUTHORING §4.3), so a
 * group track collides with a bone track on one of its members.
 */
export function cellsOf(track: RigcTrack, groups: Readonly<Record<string, readonly string[]>>): string[] {
  const t = targetOf(track);
  if (t === null) return [];
  const p = track.property;
  const family = (kind: TargetKind): 'bone' | 'slot' | 'physics' | 'path' | 'slider' => {
    if (kind !== 'group') return kind;
    if (Object.hasOwn(BONE_CHANNELS, p)) return 'bone';
    if (Object.hasOwn(SLOT_CHANNELS, p)) return 'slot';
    return 'physics';
  };
  const fam = family(t.kind);
  const channels = fam === 'bone' ? own(BONE_CHANNELS, p) ?? [p] : fam === 'slot' ? own(SLOT_CHANNELS, p) ?? [p] : [p];
  const names = t.kind === 'group' ? own(groups, t.name) ?? [] : [t.name];
  return names.flatMap((n) => channels.map((c) => `${fam}:${n}:${c}`));
}

/** Which channels the tracks pose, each with the label of the track posing it. */
export function keyedBy(tracks: readonly RigcTrack[], groups: Readonly<Record<string, readonly string[]>>): Map<string, string> {
  const out = new Map<string, string>();
  for (const tr of tracks) for (const c of cellsOf(tr, groups)) if (!out.has(c)) out.set(c, trackLabel(tr, groups));
  return out;
}

/** The colliding channels (a target name may contain colons) and the labels of the tracks in `keyed` that pose them. */
export function collisionCells(track: RigcTrack, keyed: ReadonlyMap<string, string>, groups: Readonly<Record<string, readonly string[]>>): Array<{ channel: string; by: string }> {
  return cellsOf(track, groups).flatMap((cell) => (keyed.has(cell) ? [{ channel: cell.slice(cell.lastIndexOf(':') + 1), by: keyed.get(cell)! }] : []));
}

/** The setup value a key states for a bone's translate, scale, shear and rotate (`numbers` channels), or undefined. */
export function boneIdentity(property: string, channels: number): number[] | undefined {
  const v = own(BONE_IDENTITY, property);
  return v === undefined ? undefined : Array.from({ length: channels }, () => v);
}


export function own<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}
