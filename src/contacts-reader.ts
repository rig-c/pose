import type { ContactKeys, ContactSide } from './legs-model.ts';
import { isObject, parseJson, Problems, Refusal, refuseUnknownKeys, typeName } from './problems.ts';

export const CONTACT_KEYS_SPEC = 'rig-pose-contact-keys/1';

const VALUES: readonly ContactSide[] = ['l', 'r', 'both', 'none'];

/**
 * `rig-pose-contact-keys/1`, read against a sequence of `frames` frames. Every
 * problem is collected and refused by name (`CONTACT_KEYS`): a file that is not
 * JSON or not the shape, a `spec` that is not this one, a `side` outside the
 * four, a frame outside [0, frames − 1], a frame not after the key before it.
 */
export function readContactKeys(text: string, where: string, frames: number): ContactKeys {
  const doc = parseJson(text, where, 'CONTACT_KEYS');
  const p = new Problems();
  const shape = `{ "spec": "${CONTACT_KEYS_SPEC}", "keys": [{ "frame", "side" }], "note"? }`;
  if (!isObject(doc)) {
    p.add('CONTACT_KEYS', `${where} is ${typeName(doc)}; it must be ${shape}`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  refuseUnknownKeys(p, 'CONTACT_KEYS', where, doc, ['spec', 'keys', 'note']);
  const spec = own(doc, 'spec');
  if (spec !== CONTACT_KEYS_SPEC) p.add('CONTACT_KEYS', `${where} "spec" is ${typeName(spec)}; it must be "${CONTACT_KEYS_SPEC}"`);
  if (Object.hasOwn(doc, 'note') && typeof doc.note !== 'string') p.add('CONTACT_KEYS', `${where} "note" is ${typeName(doc.note)}; it must be a string`);
  const keys = readKeys(own(doc, 'keys'), where, frames, p);
  const { at, unreached } = project(keys, frames);
  return { keys, key: at.map((k) => k < 0 ? null : keys[k]!.side), unreached };
}

function own(obj: object, field: string | number): unknown {
  return Object.hasOwn(obj, field) ? (obj as Record<PropertyKey, unknown>)[field] : undefined;
}

function readKeys(input: unknown, where: string, frames: number, p: Problems): ContactKeys['keys'] {
  if (!Number.isInteger(frames) || frames < 1 || frames >= 2 ** 32) {
    p.add('CONTACT_KEYS', `${where} frame count is ${frames}; it must be a positive whole array length below 2^32`);
  }
  const keys: ContactKeys['keys'] = [];
  if (!Array.isArray(input) || input.length === 0) p.add('CONTACT_KEYS', `${where} "keys" is ${typeName(input)}; it must be a non-empty array of { frame, side }`);
  else for (let i = 0; i < input.length; i++) {
    const k = own(input, i);
    const kw = `${where} keys[${i}]`;
    if (!isObject(k)) {
      p.add('CONTACT_KEYS', `${kw} is ${typeName(k)}; a key is { frame, side }`);
      continue;
    }
    refuseUnknownKeys(p, 'CONTACT_KEYS', kw, k, ['frame', 'side']);
    const frame = own(k, 'frame');
    const side = own(k, 'side');
    const okF = typeof frame === 'number' && Number.isFinite(frame) && frame >= 0 && frame <= frames - 1;
    const okS = typeof side === 'string' && (VALUES as readonly string[]).includes(side);
    if (!okF) p.add('CONTACT_KEYS', `${kw} "frame" is ${typeName(frame)}; it must be a frame of the sequence in [0, ${frames - 1}] (fractional allowed)`);
    if (!okS) p.add('CONTACT_KEYS', `${kw} "side" is ${typeName(side)}; it must be one of l, r, both, none (the foot down, both feet, or flight)`);
    if (!okF || !okS) continue;
    const prev = keys[keys.length - 1];
    if (prev !== undefined && frame <= prev.frame) p.add('CONTACT_KEYS', `${kw} "frame" is ${frame}, not after the key before it (${prev.frame}); frames strictly increase`);
    else keys.push({ frame, side: side as ContactSide });
  }
  p.throwIfAny();
  return keys;
}

/** The index in force at each whole frame, and keys superseded before reaching one. */
function project(keys: ContactKeys['keys'], frames: number) {
  const at: number[] = [];
  const unreached: number[] = [];
  let k = -1;
  for (let i = 0; i < frames; i++) {
    while (k + 1 < keys.length && keys[k + 1]!.frame <= i) {
      k++;
      if (k + 1 < keys.length && keys[k + 1]!.frame <= i) unreached.push(keys[k]!.frame);
    }
    at.push(k);
  }
  return { at, unreached };
}

/** A projection for a different clip would silently leave part of this one uncovered. */
export function contactIndices(sheet: ContactKeys, frames: number): number[] {
  const keys = readKeys(own(sheet, 'keys'), 'contact keys', frames, new Problems());
  const { at, unreached } = project(keys, frames);
  function check(field: 'key' | 'unreached', count: number, expected: (i: number) => ContactSide | number | null) {
    const values = own(sheet, field);
    if (!Array.isArray(values) || values.length !== count) {
      throw new Refusal([{ code: 'CONTACT_KEYS', text: `contact ${field} has ${Array.isArray(values) ? values.length : typeName(values)} entries; the sheet requires ${count}` }]);
    }
    for (let i = 0; i < count; i++) {
      const value = own(values, i);
      if (value !== expected(i)) throw new Refusal([{ code: 'CONTACT_KEYS', text: `contact ${field}[${i}] is ${typeName(value)}; the sheet requires ${expected(i)}` }]);
    }
  }
  check('key', frames, (i) => at[i]! < 0 ? null : keys[at[i]!]!.side);
  check('unreached', unreached.length, (i) => unreached[i]!);
  return at;
}
