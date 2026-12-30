/**
 * The tracks a retarget drops, and the two ways to put them back (rig-c/pose#43
 * item 2): the rig's idle read against the new animation, its dropped tracks
 * looped into it with `--carry-idle`, and a timed fragment merged with `--merge`.
 *
 * Pure: the motion spec's own track objects in, track objects out. What a
 * merged or carried track means (its bone, its property, its values) is rig-c's
 * to judge, and its gate judges it with the animation in.
 *
 * A key's `ease` or `curve` describes the segment from that key to the next
 * (rig-c docs/AUTHORING.md §4.5), so a loop is built key by key: where one
 * cycle meets the next, the key that ends a cycle and the one that starts the
 * next must not share a time, and the segment into the seam must ease toward
 * the value the loop shows there. A raw `curve` states absolute times, so a
 * repeated one is shifted with its key. The last key of the whole track carries
 * neither.
 */
import { BONE_CHANNELS, collisionCells, keyedBy, own, targetOf, type RigcTrack, type Target } from './idle-targets.ts';
import { loopTrack } from './idle-loop.ts';
import { foldRgbIntoTwoColour, sliceTrackChannels } from './idle-colour.ts';

export { boneIdentity, keyedBy, targetOf, trackLabel, type RigcKey, type RigcTrack, type Target } from './idle-targets.ts';
export { loopTrack, sampleNumericTrack } from './idle-loop.ts';
export { FRAGMENT_SPEC, mergeProblems, readFragment } from './idle-fragment.ts';

/** The bone properties that only move a bone: a child's angle is unchanged, so one on a bone above a mapped bone is carried. */
const TRANSLATES = new Set(['translate', 'translatex', 'translatey']);

export interface IdleDropped {
  target: Target;
  /** A group's members, as the motion spec's `groups` names them. */
  members: string[] | null;
  property: string;
  /** The track's keys in the idle. */
  keys: number;
  /** The idle's duration, seconds. */
  duration: number;
  /** With --carry-idle: the looped track's keys, the cycles they span, and where a seam jumps. */
  carried: { keys: number; cycles: number; seams: string | null } | null;
  /** With --carry-idle: why this track was not carried. */
  notCarried: string | null;
}

export interface IdleKeptOut {
  target: Target;
  property: string;
  reason: string;
}

export interface IdleReading {
  animation: string;
  duration: number;
  tracks: number;
  dropped: IdleDropped[];
  keptOut: IdleKeptOut[];
  /** The idle's timelines that are not tracks (drawOrder, events, ik, transform, deform, sequence): never compared, never carried. */
  notTracks: string[];
  /** With --carry-idle: the looped tracks, in the idle's order. */
  carriedTracks: RigcTrack[];
  /** With --carry-idle: `newTracks` with any slot `rgb` track folded into a carried `rgba2`/`rgb2` track removed so each channel is keyed once. */
  ownTracks: RigcTrack[];
}

const NOT_TRACKS = ['drawOrder', 'events', 'ik', 'transform', 'deform', 'sequence'] as const;

/**
 * The idle against the new animation: every idle track the new one does not
 * key on any channel is dropped (and, with `carry`, looped into it); every one
 * it keys is kept out, naming the track that keys it. A slot `rgba` or `rgba2`/`rgb2`
 * track whose slot has only `rgb` keyed in `newTracks` merges channel-wise (#451):
 * `rgb` is kept out while `alpha` (and `dark` on `rgba2`/`rgb2`) stays the idle's.
 */
export function readIdle(
  name: string,
  /** The new animation's name. */
  into: string,
  idle: Record<string, unknown>,
  newTracks: readonly RigcTrack[],
  duration: number,
  motion: { groups: Readonly<Record<string, readonly string[]>>; easings: Readonly<Record<string, readonly number[]>> },
  /** The setup value a key on this target and property states (`sample` is one of its keys' values), or undefined when it is not read. */
  setupOf: (target: Target, property: string, sample: unknown) => unknown,
  carry: boolean,
  /** The mapped bones (chains and the translated bone) under a bone, in map order. */
  mappedBelow: (bone: string) => readonly string[] = () => [],
  /** The translated bone (the hip) when it lies under this bone, else null: a translate above it moves the origin the retarget places. */
  translatedBelow: (bone: string) => string | null = () => null,
): IdleReading {
  const D = idle.duration as number;
  const tracks = (Array.isArray(idle.tracks) ? idle.tracks : []) as RigcTrack[];
  const keyed = keyedBy(newTracks, motion.groups);
  const dropped: IdleDropped[] = [];
  const keptOut: IdleKeptOut[] = [];
  const carriedTracks: RigcTrack[] = [];
  const absorbedOwn = new Set<RigcTrack>();
  for (const tr of tracks) {
    const target = targetOf(tr);
    if (target === null) continue;
    const hitCells = collisionCells(tr, keyed, motion.groups);
    if (hitCells.length > 0) {
      // #451: a slot `rgba`, `rgba2` or `rgb2` track whose only collision is `rgb`
      // keeps its non-colliding `alpha` / `dark` channels instead of losing the whole track.
      if (target.kind === 'slot' && (tr.property === 'rgba' || tr.property === 'rgba2' || tr.property === 'rgb2')) {
        const hitChannelNames = [...new Set(hitCells.map((x) => x.channel))];
        const hitBy = [...new Set(hitCells.map((x) => x.by))];
        if (hitChannelNames.length === 1 && hitChannelNames[0] === 'rgb') {
          keptOut.push({ target, property: 'rgb', reason: `"${into}"'s own ${hitBy.join(', ')} keys it` });
          if (tr.property === 'rgba') {
            const alphaTr = sliceTrackChannels(tr, 'alpha', 3, 4);
            const entry: IdleDropped = { target, members: null, property: 'alpha', keys: alphaTr.keys.length, duration: D, carried: null, notCarried: null };
            if (carry) {
              const c = loopTrack(alphaTr, D, duration, motion.easings, () => setupOf(target, 'alpha', alphaTr.keys[0]?.v));
              if ('reason' in c) entry.notCarried = c.reason;
              else {
                entry.carried = { keys: c.track.keys.length, cycles: c.cycles, seams: c.seams };
                carriedTracks.push(c.track);
              }
            }
            dropped.push(entry);
            continue;
          }
          // `rgba2` or `rgb2`: `rigc-motion/1` has no standalone `dark` timeline, so with `carry`
          // the looped track takes `own`'s `rgb` on channels 0..2 and replaces the standalone `rgb` track.
          const ownRgb = newTracks.find((o) => {
            const ot = targetOf(o);
            return o.property === 'rgb' && ((ot?.kind === 'slot' && ot.name === target.name) || (ot?.kind === 'group' && (own(motion.groups, ot.name) ?? []).includes(target.name)));
          });
          const entry: IdleDropped = { target, members: null, property: tr.property, keys: tr.keys.length, duration: D, carried: null, notCarried: null };
          if (carry) {
            const c = loopTrack(tr, D, duration, motion.easings, () => setupOf(target, tr.property, tr.keys[0]?.v));
            if ('reason' in c) entry.notCarried = c.reason;
            else if (ownRgb !== undefined && targetOf(ownRgb)?.kind === 'slot') {
              const folded = foldRgbIntoTwoColour(c.track, ownRgb, motion.easings);
              if ('reason' in folded) entry.notCarried = folded.reason;
              else {
                absorbedOwn.add(ownRgb);
                entry.carried = { keys: folded.track.keys.length, cycles: c.cycles, seams: c.seams };
                carriedTracks.push(folded.track);
              }
            } else {
              entry.carried = { keys: c.track.keys.length, cycles: c.cycles, seams: c.seams };
              carriedTracks.push(c.track);
            }
          }
          dropped.push(entry);
          continue;
        }
      }
      const hit = [...new Set(hitCells.map((x) => x.by))];
      keptOut.push({ target, property: tr.property, reason: `"${into}"'s own ${hit.join(', ')} keys it` });
      continue;
    }
    // A rotate, scale or shear above a mapped bone turns it off the angle its keys assume (the key formula holds unmapped bones at setup).
    const bones = target.kind === 'bone' ? [target.name] : target.kind === 'group' && Object.hasOwn(BONE_CHANNELS, tr.property) ? [...(own(motion.groups, target.name) ?? [])] : [];
    const under = TRANSLATES.has(tr.property) ? [] : [...new Set(bones.flatMap((b) => mappedBelow(b)))];
    const hipBelow = TRANSLATES.has(tr.property) ? bones.map((b) => translatedBelow(b)).find((h) => h !== null) ?? null : null;
    if (hipBelow !== null) {
      keptOut.push({ target, property: tr.property, reason: `moves the translated bone "${hipBelow}" below it; the retarget places its origin` });
      continue;
    }
    if (under.length > 0) {
      keptOut.push({ target, property: tr.property, reason: `moves mapped bone(s) ${under.map((b) => `"${b}"`).join(', ')} below it; the retarget's keys assume it at setup` });
      continue;
    }
    const entry: IdleDropped = { target, members: target.kind === 'group' ? [...(own(motion.groups, target.name) ?? [])] : null, property: tr.property, keys: tr.keys.length, duration: D, carried: null, notCarried: null };
    if (carry) {
      const c = loopTrack(tr, D, duration, motion.easings, () => setupOf(target, tr.property, tr.keys[0]?.v));
      if ('reason' in c) entry.notCarried = c.reason;
      else {
        entry.carried = { keys: c.track.keys.length, cycles: c.cycles, seams: c.seams };
        carriedTracks.push(c.track);
      }
    }
    dropped.push(entry);
  }
  const notTracks = NOT_TRACKS.filter((k) => idle[k] !== undefined);
  const ownTracks = absorbedOwn.size === 0 ? [...newTracks] : newTracks.filter((t) => !absorbedOwn.has(t));
  return { animation: name, duration: D, tracks: tracks.length, dropped, keptOut, notTracks, carriedTracks, ownTracks };
}

// --- lines ---------------------------------------------------------------

const targetText = (t: Target, members: readonly string[] | null) => `${t.kind} "${t.name}"${members !== null && members.length > 0 ? ` (${members.join(', ')})` : ''}`;

export function droppedLine(d: IdleDropped, animation: string, carry: boolean, duration: number): string {
  const head = `${targetText(d.target, d.members)} ${d.property}: ${d.keys} key(s) over the idle's ${d.duration.toFixed(3)}s; "${animation}" does not key it`;
  if (!carry) return `${head} — not carried (no --carry-idle)`;
  if (d.carried !== null) return `${head} — carried: ${d.carried.keys} key(s), ${d.carried.cycles} cycle(s), cut at ${duration.toFixed(3)}s${d.carried.seams === null ? '' : `; ${d.carried.seams}`}`;
  return `${head} — not carried: ${d.notCarried}`;
}

export function keptOutLine(k: IdleKeptOut): string {
  return `${targetText(k.target, null)} ${k.property}: ${k.reason}, so the idle's track is not carried`;
}
