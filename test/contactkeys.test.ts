import { describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTACT_KEYS_SPEC, contactKeysOf, readContactKeys, type ContactSide } from '../src/contacts.ts';
import { supportsOf, type Side } from '../src/legs.ts';
import { Refusal } from '../src/problems.ts';
import { ROOT, HOLD, N, FIRST_KEYED, slowWalk, keySheet, keysText, times, secondsOf } from './contactkeys-fixtures.ts';

/**
 * rig-c/pose#303: `--contact-keys`, the support declared by hand. Held by a
 * public synthetic slow frontal walk — 8 drawings a stride, each held 4.75
 * frames at 24 fps (a key sheet timed off the frame grid), the nearer foot drawn
 * lower — whose contact table is its keys: on every covered frame the support
 * is the keys' (the key holds until the next one), before the first key it is
 * the reading without keys, the report names the keys per span, a run without
 * the flag prints and writes none of it, and a bad file is refused by name.
 */
const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');

/** What the keys require on a covered frame: the side keyed; on `both`, the foot that landed (the next single-foot key's side, on a walk); null on `none`. */
function required(key: ReadonlyArray<ContactSide | null>, i: number): Side | null {
  const k = key[i]!;
  if (k === 'none') return null;
  if (k !== 'both') return k;
  let j = i;
  while (key[j] === 'both') j++;
  return key[j] as Side;
}

describe('#303: a slow drawn frontal walk — the support follows the contact keys', () => {
  test('bar 1: on every covered frame the support is the keys\' (both → the foot that landed); bar 2: before the first key it is the reading without keys, frame for frame', () => {
    const { ankle, hip } = slowWalk();
    const plain = supportsOf(ankle, hip, times, secondsOf, true, true);
    const keys = readContactKeys(keysText(keySheet()), 'keys.json', N);
    const feet = contactKeysOf(plain, keys);
    const c = feet.contactKeys!;
    const covered = keys.key.map((k, i) => (k === null ? -1 : i)).filter((i) => i >= 0);
    const wrongPlain = covered.filter((i) => (plain.support[i] ?? null) !== required(keys.key, i));
    const wrongKeyed = covered.filter((i) => (feet.support[i] ?? null) !== required(keys.key, i));
    console.log(`  #303 slow walk: ${N} frames, ${keys.keys.length} keys (first at ${keys.keys[0]!.frame}), cover ${covered.length}; the reading without keys (frontal ${plain.signal!.frontal}) misses the keys on ${wrongPlain.length}, with keys ${wrongKeyed.length}; changed runs ${c.changed.length}`);
    expect(keys.keys.some((k) => !Number.isInteger(k.frame))).toBe(true);
    expect(c.from).toBe(Math.ceil(FIRST_KEYED * HOLD));
    expect(covered).toHaveLength(N - c.from);
    expect(wrongPlain.length).toBeGreaterThan(0);
    expect(wrongKeyed).toEqual([]);
    for (const i of covered) expect(c.keyed[i]).toBe(true);
    // The key holds until the next one: frames between two keys carry the earlier key.
    for (let k = 0; k + 1 < keys.keys.length; k++) for (let i = Math.ceil(keys.keys[k]!.frame); i < keys.keys[k + 1]!.frame; i++) expect(keys.key[i]).toBe(keys.keys[k]!.side);
    // Bar 2: outside the keys (frames before the first), the reading without them.
    for (let i = 0; i < c.from; i++) {
      expect(feet.support[i] ?? null).toBe(plain.support[i] ?? null);
      expect(c.keyed[i]).toBe(false);
    }
    expect(c.before).toEqual(plain.support.map((s) => s ?? null));
    // Rebuilt as #280's: spans and changes are the per-frame support's.
    for (const sp of feet.supports) for (let i = sp.frames[0]; i <= sp.frames[1]; i++) expect(feet.support[i]).toBe(sp.side);
    for (const ch of feet.changes) expect(feet.support[ch.frame]).toBe(ch.to);
  });

  test('mutant: both keeping the foot that was supporting (no hand-over on landing) misses the keys on the both-down frames, and bar 1 is red', async () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm303-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      const path = join(d, 'src', 'contacts.ts');
      const src = readFileSync(path, 'utf8');
      const from = "prevSide === 'r' || prevSide === 'l' ? other(prevSide) :";
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(path, src.replace(from, "prevSide === 'r' || prevSide === 'l' ? prevSide :"));
      const m = (await import(path)) as { contactKeysOf: typeof contactKeysOf; readContactKeys: typeof readContactKeys };
      const { ankle, hip } = slowWalk();
      const keys = m.readContactKeys(keysText(keySheet()), 'keys.json', N);
      const feet = m.contactKeysOf(supportsOf(ankle, hip, times, secondsOf, true, true), keys);
      const wrong = keys.key.map((k, i) => (k !== null && (feet.support[i] ?? null) !== required(keys.key, i) ? i : -1)).filter((i) => i >= 0);
      console.log(`  #303 mutant "both keeps the supporting foot": ${wrong.length} covered frame(s) miss the keys, every one keyed both: ${wrong.every((i) => keys.key[i] === 'both')}`);
      expect(wrong.length).toBeGreaterThan(0);
      for (const i of wrong) expect(keys.key[i]).toBe('both');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  test('none is flight: no foot supports; both after flight takes the next single-foot key\'s side; a key at a fractional frame starts on the next whole frame', () => {
    const { ankle, hip } = slowWalk();
    const plain = supportsOf(ankle, hip, times, secondsOf, true, true);
    const keys = readContactKeys(keysText([{ frame: 10.25, side: 'r' }, { frame: 20.5, side: 'none' }, { frame: 24, side: 'both' }, { frame: 27, side: 'l' }, { frame: 40, side: 'both' }]), 'keys.json', N);
    expect(keys.key[10]).toBeNull();
    expect(keys.key[11]).toBe('r');
    expect(keys.key[20]).toBe('r');
    expect(keys.key[21]).toBe('none');
    const feet = contactKeysOf(plain, keys);
    for (let i = 21; i <= 23; i++) expect(feet.support[i]).toBeNull();
    for (let i = 24; i <= 39; i++) expect(feet.support[i]).toBe('l');
    // The last key holds to the clip's end: both after l, the foot that landed is r.
    for (let i = 40; i < N; i++) expect(feet.support[i]).toBe('r');
    // Rebuilt from the per-frame support: the r span ends at 20, the flight has none, l runs 24–39, r from 40 to the end.
    expect(feet.supports.filter((s) => s.frames[1] >= 11).map((s) => [s.side, s.frames[1]])).toEqual([['r', 20], ['l', 39], ['r', N - 1]]);
    expect(feet.supports.filter((s) => s.frames[1] >= 11).slice(1).map((s) => s.frames[0])).toEqual([24, 40]);
  });

  test('both resolves from the key state before it, a key that reaches no frame included: l@0, none@1.1, both@1.2, l@3 — both follows flight, so frame 2 is the l that stays down after (rig-c/pose#338 review)', () => {
    const { ankle, hip } = slowWalk();
    const plain = supportsOf(ankle, hip, times, secondsOf, true, true);
    const keys = readContactKeys(keysText([{ frame: 0, side: 'l' }, { frame: 1.1, side: 'none' }, { frame: 1.2, side: 'both' }, { frame: 3, side: 'l' }]), 'keys.json', N);
    expect(keys.key.slice(0, 4)).toEqual(['l', 'l', 'both', 'l']);
    expect(keys.unreached).toEqual([1.1]);
    const feet = contactKeysOf(plain, keys);
    console.log(`  #303 review key example: support on frames 0–3 ${feet.support.slice(0, 4).join(' ')}`);
    expect(feet.support.slice(0, 4)).toEqual(['l', 'l', 'l', 'l']);
    expect(feet.contactKeys!.keyed[2]).toBe(true);
    // Control: without the unreached flight key, both follows l on frame 1, and the foot that landed is r.
    const direct = contactKeysOf(plain, readContactKeys(keysText([{ frame: 0, side: 'l' }, { frame: 1.2, side: 'both' }, { frame: 3, side: 'l' }]), 'keys.json', N));
    expect(direct.support[2]).toBe('r');
  });

  test('bar 5: a bad file is refused by name — not JSON, the shape, a side outside the four, a frame out of span, frames not increasing — every problem in one refusal', () => {
    const refusal = (text: string): string[] => {
      try {
        readContactKeys(text, 'keys.json', N);
      } catch (e) {
        if (e instanceof Refusal) return e.problems.map((p) => `${p.code}: ${p.text}`);
        throw e;
      }
      return [];
    };
    expect(refusal('{ not json')[0]).toStartWith('CONTACT_KEYS: keys.json is not JSON: ');
    expect(refusal('[]')).toEqual([`CONTACT_KEYS: keys.json is an array; it must be { "spec": "${CONTACT_KEYS_SPEC}", "keys": [{ "frame", "side" }], "note"? }`]);
    expect(refusal(JSON.stringify({ spec: 'rig-pose-pelvis-keys/1', keys: [] }))).toEqual([
      `CONTACT_KEYS: keys.json "spec" is the string "rig-pose-pelvis-keys/1"; it must be "${CONTACT_KEYS_SPEC}"`,
      'CONTACT_KEYS: keys.json "keys" is an array; it must be a non-empty array of { frame, side }',
    ]);
    const lines = refusal(keysText([{ frame: 0, side: 'left' }, { frame: 4, side: 'r' }, { frame: 4, side: 'l' }, { frame: N, side: 'both' }, { frame: 9, side: 'l', at: 1 }]));
    console.log(`  #303 refusals:\n    ${lines.join('\n    ')}`);
    expect(lines).toEqual([
      'CONTACT_KEYS: keys.json keys[0] "side" is the string "left"; it must be one of l, r, both, none (the foot down, both feet, or flight)',
      'CONTACT_KEYS: keys.json keys[2] "frame" is 4, not after the key before it (4); frames strictly increase',
      `CONTACT_KEYS: keys.json keys[3] "frame" is number ${N}; it must be a frame of the sequence in [0, ${N - 1}] (fractional allowed)`,
      'CONTACT_KEYS: keys.json keys[4] has a key this reader does not know: "at"; the keys it reads are frame, side',
    ]);
  });
});
