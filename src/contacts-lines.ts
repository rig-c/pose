import type { Feet } from './legs-model.ts';
import { Refusal, typeName } from './problems.ts';
import { checkedRuns } from './contacts-runs.ts';

/**
 * The FEET lines of a run with contact keys (rig-c/pose#303), in place of #280's
 * stride lines: one `support: contact keys` line — the keys, the frames they
 * cover, how many they changed, the flight they declare, what stands outside —
 * then one `stride` line per support span naming the signal that decided its
 * frames (`contact keys`, else the reading without keys) and what that reading
 * alone would have named.
 */
export function contactKeysLines(feet: Feet): string[] {
  const c = Object.hasOwn(feet, 'contactKeys') ? feet.contactKeys : undefined;
  if (c === undefined) return [];
  const n = feet.support.length;
  const span = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
  const changed = checkedRuns(c.changed, 'changed', n).reduce((s, r) => s + r.frames[1] - r.frames[0] + 1, 0);
  const flight = c.key.filter((k) => k === 'none').length;
  const tail = [
    ...(flight > 0 ? [`${flight} keyed none (flight, no foot supports)`] : []),
    ...(c.kept.length > 0 ? [`${c.kept.length} keyed both with no side to hold (no keyed support before, no single-foot key after) keep it`] : []),
    ...(c.from > 0 ? [`frames ${span([0, c.from - 1])}, before the first key, keep it`] : []),
    ...(c.unreached.length > 0 ? [`key(s) at ${c.unreached.join(', ')} reach no frame (the next key comes first)`] : []),
  ];
  const out = [`support: contact keys (rig-c/pose#303, --contact-keys) — ${c.keys.length} key(s) cover frames ${span([c.from, n - 1])} of ${n}, each holding until the next one; they change the reading without them on ${changed} frame(s)${tail.length > 0 ? `; ${tail.join('; ')}` : ''}`];
  const signal = Object.hasOwn(feet, 'signal') ? feet.signal : undefined;
  for (const sp of checkedRuns(feet.supports, 'supports', n)) {
    let keyed = 0;
    let differ = 0;
    const rest = new Map<string, number>();
    const was = new Set<string>();
    for (let i = sp.frames[0]; i <= sp.frames[1]; i++) {
      const decided = Object.hasOwn(c.keyed, i) ? c.keyed[i] : undefined;
      const before = Object.hasOwn(c.before, i) ? c.before[i] : undefined;
      if (typeof decided !== 'boolean') {
        throw new Refusal([{ code: 'CONTACT_KEYS', text: `keyed[${i}] is ${typeName(decided)}; expected a boolean` }]);
      }
      if (before !== null && before !== 'l' && before !== 'r') {
        throw new Refusal([{ code: 'CONTACT_KEYS', text: `before[${i}] is ${typeName(before)}; expected l, r or null` }]);
      }
      if (decided) keyed++;
      else {
        const by = signal === undefined ? 'height' : Object.hasOwn(signal, 'by') && Array.isArray(signal.by) && Object.hasOwn(signal.by, i) ? signal.by[i] : undefined;
        if (by !== 'height' && by !== 'speed') {
          throw new Refusal([{ code: 'CONTACT_KEYS', text: `support signal at frame ${i} is ${typeName(by)}; a supporting foot requires height or speed` }]);
        }
        const name = by === 'speed' ? 'ankle vertical speed' : 'ankle height';
        rest.set(name, (rest.get(name) ?? 0) + 1);
      }
      if (before !== sp.side) {
        differ++;
        was.add(before ?? 'none');
      }
    }
    const parts = [...(keyed > 0 ? [`contact keys ${keyed}`] : []), ...[...rest].map(([k, v]) => `${k} ${v}`)];
    const alone = differ === 0 ? 'the reading without keys names the same' : `the reading without keys would name ${[...was].join(' or ')} on ${differ} of them`;
    out.push(`stride ${sp.side} ${span(sp.frames)}: of ${sp.frames[1] - sp.frames[0] + 1} frame(s), decided by ${parts.join(', ')}; ${alone}`);
  }
  return out;
}
