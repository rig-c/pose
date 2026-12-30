import { isObject, Problems, typeName, type Problem } from './problems.ts';
import { TARGET_FIELDS, SLOT_CHANNELS, cellsOf, collisionCells, keyedBy, trackLabel, type RigcTrack } from './idle-targets.ts';

export const FRAGMENT_SPEC = 'rig-pose-tracks/1';

/**
 * A `rig-pose-tracks/1` fragment: `{ "spec": "rig-pose-tracks/1", "tracks": [ … ] }`,
 * each a rigc-motion track at absolute times from the animation's start. The
 * shape is read here (one target, a property, keys with a time); what a track
 * means is rigc's gate's to judge.
 */
export function readFragment(doc: unknown, where: string): RigcTrack[] {
  const p = new Problems();
  if (!isObject(doc) || doc.spec !== FRAGMENT_SPEC || !Array.isArray(doc.tracks)) {
    p.add('MERGE_SPEC', `${where}: "spec" is ${isObject(doc) ? typeName(doc.spec) : typeName(doc)} and "tracks" ${isObject(doc) ? typeName(doc.tracks) : '-'}; a fragment is { "spec": "${FRAGMENT_SPEC}", "tracks": [ <rigc-motion track> … ] }`);
    p.throwIfAny();
  }
  const tracks = (doc as { tracks: unknown[] }).tracks;
  if (tracks.length === 0) p.add('MERGE_SPEC', `${where}: "tracks" is empty; a fragment adds at least one track`);
  tracks.forEach((tr, i) => {
    const at = `${where} tracks[${i}]`;
    if (!isObject(tr)) {
      p.add('MERGE_SPEC', `${at} is ${typeName(tr)}; a track is an object`);
      return;
    }
    const fields = TARGET_FIELDS.filter((f) => tr[f] !== undefined);
    if (fields.length !== 1 || typeof tr[fields[0]!] !== 'string') p.add('MERGE_SPEC', `${at} names ${fields.length === 0 ? 'no target' : fields.map((f) => `"${f}" (${typeName(tr[f])})`).join(' and ')}; a track names exactly one of ${TARGET_FIELDS.join(', ')}, as a string`);
    if (typeof tr.property !== 'string') p.add('MERGE_SPEC', `${at} "property" is ${typeName(tr.property)}; it is the timeline's name, a string`);
    if (!Array.isArray(tr.keys) || tr.keys.length === 0) {
      p.add('MERGE_SPEC', `${at} "keys" is ${typeName(tr.keys)}; it is a non-empty array of { "t": <seconds>, "v": … }`);
      return;
    }
    tr.keys.forEach((k, j) => {
      if (!isObject(k) || typeof k.t !== 'number' || !Number.isFinite(k.t)) p.add('MERGE_SPEC', `${at} keys[${j}] ${isObject(k) ? `"t" is ${typeName(k.t)}` : `is ${typeName(k)}`}; a key states its time "t" in seconds`);
    });
  });
  p.throwIfAny();
  return tracks as RigcTrack[];
}

/**
 * A fragment against the new animation: a track posing a channel the animation
 * (or an earlier fragment track) already keys is MERGE_CONFLICT, and a key
 * before 0 or past the duration is MERGE_TIME — each named.
 */
export function mergeProblems(fragment: readonly RigcTrack[], where: string, animation: string, tracks: readonly RigcTrack[], duration: number, groups: Readonly<Record<string, readonly string[]>>): Problem[] {
  const out: Problem[] = [];
  const keyed = keyedBy(tracks, groups);
  fragment.forEach((tr, i) => {
    const label = trackLabel(tr, groups);
    const hitCells = collisionCells(tr, keyed, groups);
    if (hitCells.length > 0) {
      const hit = [...new Set(hitCells.map((x) => x.by))];
      const channels = [...new Set(hitCells.map((x) => x.channel))];
      const channelSuffix = Object.hasOwn(SLOT_CHANNELS, tr.property) ? ` (channel ${channels.map((c) => `"${c}"`).join(', ')})` : '';
      out.push({ code: 'MERGE_CONFLICT', text: `${where} tracks[${i}] (${label}) — "${animation}" already keys it: ${hit.join(', ')}${channelSuffix}; a fragment adds a track where nothing keys that target and property, it never replaces one` });
    }
    for (const c of cellsOf(tr, groups)) if (!keyed.has(c)) keyed.set(c, `${where} tracks[${i}] (${label})`);
    tr.keys.forEach((k, j) => {
      if (k.t < 0 || k.t > duration) out.push({ code: 'MERGE_TIME', text: `${where} tracks[${i}] (${label}) keys[${j}] at t=${k.t}s is ${k.t < 0 ? 'before 0' : `past "${animation}"'s duration ${duration}s`}; a fragment's times are absolute, from the animation's start, within [0, ${duration}]` });
    });
  });
  return out;
}
