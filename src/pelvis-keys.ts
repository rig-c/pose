import { isObject, parseJson, Problems, refuseUnknownKeys, typeName } from './problems.ts';
import { wrap } from './retarget.ts';
import { PELVIS_KEYS_SPEC } from './pelvis-frame.ts';

/**
 * `rig-pose-pelvis-keys/1`: `{ spec, keys: [{ frame, deg }], note? }` — frames of the
 * sequence, strictly increasing, within its span [0, frames − 1]; `deg` the tilt in
 * the track's sense (Spine degrees of r_hip → l_hip, about 0 for a figure facing
 * the camera). The tilt on every frame: linear between keys, the short way round,
 * held outside.
 *
 * A frame may be fractional (rig-c/pose#294): a scan interpolated from drawn keys
 * puts them between its frames (k × 4.75 for 8 keys over 38 frames), and a key
 * rounded onto the grid moves up to half a frame and bends the tilt between. A
 * fractional frame is a value of the same key, so the format stays /1; a reader
 * from before #294 refuses it by name (`"frame" is number 4.75; it must be a frame
 * index in [0, N]`) rather than misreading it. An integer frame interpolates
 * exactly as before.
 */
export function readPelvisKeys(text: string, where: string, frames: number): number[] {
  if (!Number.isSafeInteger(frames) || frames < 1) throw new Error(`PELVIS_KEYS: ${where} has ${frames} frames, expected a positive integer`);
  const doc = parseJson(text, where, 'PELVIS_KEYS');
  const p = new Problems();
  const shape = `{ "spec": "${PELVIS_KEYS_SPEC}", "keys": [{ "frame", "deg" }], "note"? }`;
  if (!isObject(doc)) {
    p.add('PELVIS_KEYS', `${where} is ${typeName(doc)}; it must be ${shape}`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  refuseUnknownKeys(p, 'PELVIS_KEYS', where, doc, ['spec', 'keys', 'note']);
  if (doc.spec !== PELVIS_KEYS_SPEC) p.add('PELVIS_KEYS', `${where} "spec" is ${typeName(doc.spec)}; it must be "${PELVIS_KEYS_SPEC}"`);
  if ('note' in doc && typeof doc.note !== 'string') p.add('PELVIS_KEYS', `${where} "note" is ${typeName(doc.note)}; it must be a string`);
  const keys: Array<{ frame: number; deg: number }> = [];
  if (!Array.isArray(doc.keys) || doc.keys.length === 0) p.add('PELVIS_KEYS', `${where} "keys" is ${typeName(doc.keys)}; it must be a non-empty array of { frame, deg }`);
  else doc.keys.forEach((k: unknown, i: number) => {
    const kw = `${where} keys[${i}]`;
    if (!isObject(k)) {
      p.add('PELVIS_KEYS', `${kw} is ${typeName(k)}; a key is { frame, deg }`);
      return;
    }
    refuseUnknownKeys(p, 'PELVIS_KEYS', kw, k, ['frame', 'deg']);
    // rig-c/pose#294: any finite frame within the span, fractional or not; one outside it is refused naming the key and the span.
    const okF = typeof k.frame === 'number' && Number.isFinite(k.frame) && k.frame >= 0 && k.frame <= frames - 1;
    const okD = typeof k.deg === 'number' && Number.isFinite(k.deg) && k.deg > -180 && k.deg <= 180;
    if (!okF) p.add('PELVIS_KEYS', `${kw} "frame" is ${typeName(k.frame)}; it must be a frame index in [0, ${frames - 1}]`);
    if (!okD) p.add('PELVIS_KEYS', `${kw} "deg" is ${typeName(k.deg)}; it must be Spine degrees in (-180, 180] (r_hip → l_hip, counter-clockwise, y up)`);
    if (!okF || !okD) return;
    const prev = keys[keys.length - 1];
    if (prev !== undefined && (k.frame as number) <= prev.frame) p.add('PELVIS_KEYS', `${kw} "frame" is ${k.frame as number}, not after the key before it (${prev.frame}); frames strictly increase`);
    else keys.push({ frame: k.frame as number, deg: k.deg as number });
  });
  p.throwIfAny();
  return Array.from({ length: frames }, (_, i) => {
    const after = keys.findIndex((k) => k.frame >= i);
    if (after < 0) return keys[keys.length - 1]!.deg;
    const b = keys[after]!;
    if (b.frame === i || after === 0) return b.deg;
    const a = keys[after - 1]!;
    return wrap(a.deg + ((i - a.frame) / (b.frame - a.frame)) * wrap(b.deg - a.deg));
  });
}
