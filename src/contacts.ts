/**
 * `--contact-keys` (rig-c/pose#303): the support declared by hand, frame by
 * frame, for a clip no reading gets right — a drawn frontal walk. Seen from the
 * front, depth is drawn as height, so the ground is a band in the picture and
 * the nearer foot is drawn lower (#303's reading: no single floor line matches a
 * contact table); a slow drawn walk can also step under the vertical speed's
 * still tolerance, so #280 never takes over. The artist's key sheet already
 * carries the contact table: these keys are that data, not a guess.
 *
 * `rig-pose-contact-keys/1`: `{ spec, keys: [{ frame, side }], note? }`, `side`
 * one of `l | r | both | none`. Frames are the sequence's, may be fractional (a
 * key sheet timed off the frame grid, as `--pelvis-keys`, #294), and strictly
 * increase within [0, frames − 1].
 *
 * **A key holds until the next one** (a step function; the last holds to the
 * clip's end). Contact is a state, not an angle: a foot is down or it is not, and
 * there is no value between `l` and `r` to interpolate. A key at a fractional
 * frame takes effect on the first frame at or after it. Frames before the first
 * key are not covered: the support there is the reading without keys.
 *
 * Precedence: on every covered frame the keys decide, over #280's vertical
 * speed (a frontal clip) and ankle height. `l`/`r`: that foot supports. `none`:
 * flight, no foot supports. `both`: the foot that landed supports, as #280 hands
 * over on landing. The run's neighbours are read from the keys, not the frames,
 * so a key that reaches no frame counts (rig-c/pose#338): after an `l` or `r`
 * key, the other side; after a `none` key (flight), or where the run starts the
 * cover, the side the next `l` or `r` key names (the side that stays down after);
 * else, at the cover's start, the support on the frame before (the reading
 * without keys); a run none of those name keeps the reading without keys (`kept`).
 */
import type { ContactKeys, Feet, Side } from './legs-model.ts';
import { contactIndices } from './contacts-reader.ts';
import { checkedRuns, checkedSupport, cutReplant, supportRuns } from './contacts-runs.ts';

export { CONTACT_KEYS_SPEC, readContactKeys } from './contacts-reader.ts';
export { contactKeysLines } from './contacts-lines.ts';
export type { ContactKeys, ContactKeysReading, ContactSide } from './legs-model.ts';

/**
 * The support with the contact keys applied, last, over the reading `supportsOf`
 * made (the header's precedence), then rebuilt as #280's frontal reading
 * rebuilds it: support spans and changes from the per-frame support. Outside
 * the cover the support is the reading without keys, unchanged. A step that
 * released a plant (report only) and #113's `lowered` and #119's `tracked` runs
 * are kept where they start before the cover, cut at the frame before it
 * (rig-c/pose#338; a step's re-plant inside the cover is not read, null): inside
 * it a plant ends where the keys hand support over. Jumps are kept as read (the
 * hip's rise); on a jump frame a key still decides the support.
 */
export function contactKeysOf(feet: Feet, keys: ContactKeys): Feet {
  const before = checkedSupport(feet);
  const n = before.length;
  const support = [...before];
  const keyed = new Array<boolean>(n).fill(false);
  const kept: number[] = [];
  const other = (s: Side): Side => (s === 'r' ? 'l' : 'r');
  const at = contactIndices(keys, n);
  const from = at.findIndex((k) => k >= 0);
  for (let i = 0; i < n; i++) {
    const k = keys.key[i];
    if (k === null) continue;
    if (k !== 'both') {
      support[i] = k === 'none' ? null : k;
      keyed[i] = true;
      continue;
    }
    // #338: even an unreached single-foot or flight key separates two
    // adjacent sampled 'both' frames into distinct landings.
    let k0 = at[i]!;
    while (k0 > 0 && keys.keys[k0 - 1]!.side === 'both') k0--;
    let k1 = at[i]! + 1;
    while (k1 < keys.keys.length && keys.keys[k1]!.side === 'both') k1++;
    let b = i;
    while (b + 1 < n && at[b + 1]! < k1) b++;
    const prevSide = k0 > 0 ? keys.keys[k0 - 1]!.side : null;
    const nextSide = k1 < keys.keys.length ? keys.keys[k1]!.side : null;
    const landed: Side | null = prevSide === 'r' || prevSide === 'l' ? other(prevSide) : nextSide === 'r' || nextSide === 'l' ? nextSide : prevSide === null && i > 0 ? support[i - 1]! : null;
    for (let f = i; f <= b; f++) {
      if (landed === null) kept.push(f);
      else {
        support[f] = landed;
        keyed[f] = true;
      }
    }
    i = b;
  }
  const { supports, changes, changed } = supportRuns(support, before);
  const cut = <T extends { frames: [number, number] }>(runs: T[], name: string): T[] =>
    checkedRuns(runs, name, n).filter((r) => r.frames[0] < from)
      .map((r) => ({ ...r, frames: [r.frames[0], Math.min(r.frames[1], from - 1)] as [number, number] }));
  const lowered = !Object.hasOwn(feet, 'lowered') || feet.lowered === undefined ? undefined : cut(feet.lowered, 'lowered');
  const tracked = !Object.hasOwn(feet, 'tracked') || feet.tracked === undefined ? undefined : cut(feet.tracked, 'tracked');
  return {
    legLength: feet.legLength,
    support,
    supports,
    jumps: feet.jumps,
    // rig-c/pose#338: a step running into the cover ends on the frame before it, as lowered and tracked do; a re-plant inside the cover is the keys' to decide, so it is not read (null).
    steps: cut(feet.steps, 'steps').map((s) => cutReplant(s, from, n)),
    changes,
    ...(lowered !== undefined && lowered.length > 0 ? { lowered } : {}),
    ...(tracked !== undefined && tracked.length > 0 ? { tracked } : {}),
    ...(Object.hasOwn(feet, 'signal') && feet.signal !== undefined ? { signal: feet.signal } : {}),
    contactKeys: { keys: keys.keys, key: keys.key, from, before, keyed, kept, changed, unreached: keys.unreached },
  };
}
