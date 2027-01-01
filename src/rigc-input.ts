import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { RigSet, RigSets } from './map.ts';
import { isObject, parseJson, Problems, Refusal, typeName } from './problems.ts';

export interface RigInput {
  /** The rig spec (`rigc-rig/1`). */
  rig: string;
  /** Its name, which a motion spec's `archetype` must equal. */
  name: string;
  /** The motion spec the rig is built with, or null when it has none. */
  motion: string | null;
  /** Any alternate sets declared in `sets.json` (`rig-parts-sets/1`) beside `rig.json`. */
  sets: RigSets;
}

function fileInfo(path: string) {
  try {
    // Only an absent optional sidecar is optional. A dangling link is unreadable.
    if (!lstatSync(path, { throwIfNoEntry: false })) return undefined;
    return statSync(path);
  } catch (e) {
    throw new Refusal([{ code: 'RIG_PATH', text: `cannot inspect ${path}: ${(e as Error).message}` }]);
  }
}

function readSpec(path: string, code: string): unknown {
  let text: string;
  try {
    if (!statSync(path).isFile()) throw new Error('expected a regular file');
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new Refusal([{ code: 'RIG_PATH', text: `cannot read ${path}: ${(e as Error).message}` }]);
  }
  return parseJson(text, path, code);
}

function readRigSets(path: string): RigSets {
  const out = new Map<string, RigSet>();
  if (!fileInfo(path)) return out;
  const doc = readSpec(path, 'SETS_JSON');
  if (!isObject(doc) || (doc.spec !== 'rig-parts-sets/1' && doc.spec !== 'spine-parts-sets/1') || (!isObject(doc.sets) && !Array.isArray(doc.sets))) {
    throw new Refusal([{ code: 'SETS_SPEC', text: `${path} is not a rig-parts-sets/1 spec with a "sets" object` }]);
  }
  const p = new Problems();
  const addSet = (name: string, s: unknown) => {
    const where = `${path} set "${name}"`;
    if (out.has(name)) p.add('SETS_SPEC', `${where} occurs twice, expected unique names`);
    if (!isObject(s) || !isObject(s.slots)) {
      p.add('SETS_SPEC', `${where} must have a slots object, received ${typeName(isObject(s) ? s.slots : s)}`);
      return;
    }
    const slots: Record<string, string> = Object.create(null);
    for (const [k, v] of Object.entries(s.slots)) {
      if (typeof v === 'string') slots[k] = v;
      else p.add('SETS_SPEC', `${where} slot "${k}" is ${typeName(v)}, expected an attachment name`);
    }
    const hides: string[] = [];
    if (Array.isArray(s.hides)) {
      s.hides.forEach((h: unknown, i) => {
        if (typeof h === 'string') hides.push(h);
        else p.add('SETS_SPEC', `${where} hides[${i}] is ${typeName(h)}, expected a slot name`);
      });
    } else if (s.hides !== undefined) p.add('SETS_SPEC', `${where} hides is ${typeName(s.hides)}, expected an array of slot names`);
    out.set(name, { slots, hides });
  };
  if (Array.isArray(doc.sets)) {
    doc.sets.forEach((s: unknown, i) => {
      if (isObject(s) && typeof s.name === 'string') addSet(s.name, s);
      else p.add('SETS_SPEC', `${path} sets[${i}] must name a set, received ${typeName(isObject(s) ? s.name : s)}`);
    });
  } else {
    for (const [name, s] of Object.entries(doc.sets)) addSet(name, s);
  }
  p.throwIfAny();
  return out;
}

/**
 * `--rig` is the rig spec rigc builds from: a `rig.json`, or a directory holding
 * one (with its `motion.json` beside it, when it has one — @rig-c/parts writes
 * the pair to `<out>/rig/`). `--base-motion` names the motion spec explicitly.
 */
export function resolveRig(path: string, baseMotion: string | undefined): RigInput {
  const p = new Problems();
  let rig = resolve(path);
  let motion: string | null = baseMotion === undefined ? null : resolve(baseMotion);
  const info = fileInfo(rig);
  if (!info) p.add('RIG_PATH', `--rig ${path} does not exist`);
  else if (info.isDirectory()) {
    const dir = rig;
    rig = join(dir, 'rig.json');
    if (!fileInfo(rig)) {
      const built = existsSync(join(dir, 'skeleton.model.json'));
      p.add('RIG_PATH', `--rig ${path} is a directory with no rig.json${built ? ' (it holds skeleton.model.json, a build: the gate rebuilds the rig with the animation in, so it needs the spec the build came from — for @rig-c/parts, <out>/rig/)' : ''}`);
    } else if (motion === null && fileInfo(join(dir, 'motion.json'))) motion = join(dir, 'motion.json');
  }
  if (motion !== null) {
    const file = fileInfo(motion);
    if (!file) p.add('RIG_PATH', `--base-motion ${baseMotion ?? motion} does not exist`);
    else if (!file.isFile()) p.add('RIG_PATH', `--base-motion ${baseMotion ?? motion} must be a regular file`);
  }
  p.throwIfAny();
  const doc = readSpec(rig, 'RIG_JSON');
  if (!isObject(doc) || doc.spec !== 'rigc-rig/1' || typeof doc.name !== 'string') {
    throw new Refusal([{ code: 'RIG_SPEC', text: `${rig} is not a rig spec: "spec" is ${isObject(doc) ? typeName(doc.spec) : typeName(doc)} and "name" ${isObject(doc) ? typeName(doc.name) : '-'}; it must be "rigc-rig/1" with a name` }]);
  }
  const sets = readRigSets(join(dirname(rig), 'sets.json'));
  return { rig, name: doc.name, motion, sets };
}

/** The motion spec the rig is built with, or an empty one under its name. */
export function baseMotionOf(input: RigInput): Record<string, unknown> {
  if (input.motion === null) return { spec: 'rigc-motion/1', archetype: input.name, cut: input.name, easings: {}, animations: {} };
  const doc = readSpec(input.motion, 'MOTION_JSON');
  if (!isObject(doc) || doc.spec !== 'rigc-motion/1' || !isObject(doc.animations)) {
    throw new Refusal([{ code: 'MOTION_SPEC', text: `${input.motion} is not a rigc-motion/1 spec with an "animations" object` }]);
  }
  if (doc.archetype !== input.name) throw new Refusal([{ code: 'MOTION_SPEC', text: `${input.motion} "archetype" is ${typeName(doc.archetype)}; the rig ${input.rig} is named "${input.name}", and rigc builds only a pair that agree` }]);
  return doc;
}
