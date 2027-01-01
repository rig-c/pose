import { contactKeysOf } from './contacts.ts';
import { type Feet, type Side, legsOf, pathFrom, SIDES, supportsOf } from './legs.ts';
import { descends, type Rest } from './map.ts';
import { Refusal } from './problems.ts';
import type { RetargetInput } from './retarget-input.ts';
import { finiteReading } from './retarget-legs-input.ts';

/** Validate the whole path before descends and pathFrom walk the same parents. */
function legRoot(rest: Rest, ankle: string): string {
  const seen = new Set<string>();
  let bone = ankle;
  for (;;) {
    const node = rest.get(bone);
    if (!node || seen.has(bone)) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `ankle "${ankle}" has ${node ? 'a repeated' : 'a missing'} bone "${bone}"; expected a path to the root` }]);
    }
    if (node.parent === null) return bone;
    seen.add(bone);
    bone = node.parent;
  }
}

export function readLegSupport(input: RetargetInput, plantOn: boolean, legScaleOn: boolean, inPlace: boolean) {
  const { rest, map, opts, t, series, keyTimes, secondsOf, p, n } = input;
  let feet: Feet | null = null;
  let legPath: string[] | null = null;
  let legTop: string | null = null;
  const aimX = new Map<string, boolean>();
  for (const c of map.chains) c.bones.forEach((b, k) => aimX.set(b, c.aim[k] === 'x'));
  const why = plantOn ? '--plant-feet' : legScaleOn ? '--leg-scale' : 'reading the feet';
  const legs = legsOf(map, why);
  if ('problems' in legs) {
    if (plantOn || legScaleOn) for (const x of legs.problems) p.add('LEGS_MAP', x);
  } else {
    const L = legs.legs;
    const rightRoot = legRoot(rest, L.r.ankleBone);
    const leftRoot = legRoot(rest, L.l.ankleBone);
    const top = t !== null && SIDES.every((s) => L[s].ankleBone === t.bone || descends(rest, L[s].ankleBone, t.bone)) ? t.bone : rightRoot;
    if (plantOn && (t === null || top !== t.bone)) p.add('LEGS_MAP', t === null ? '--plant-feet places the hip, and the map has no "translate"' : `--plant-feet places the translated bone "${t.bone}", and the legs' last bones (${L.r.ankleBone}, ${L.l.ankleBone}) do not both descend from it`);
    const path = pathFrom(rest, top, [L.r.ankleBone, L.l.ankleBone]);
    if (path === null || leftRoot !== rightRoot) {
      if (plantOn || legScaleOn) p.add('LEGS_MAP', `the legs' last bones ${L.r.ankleBone} and ${L.l.ankleBone} do not hang from one bone`);
    } else {
      legPath = path;
      legTop = top;
    }
    const hipOf = (s: Side) => series.get(`${s}_hip`);
    const ankleOf = (s: Side) => series.get(`${s}_ankle`);
    const hr = hipOf('r'), hl = hipOf('l'), ar = ankleOf('r'), al = ankleOf('l');
    if (hr !== undefined && hl !== undefined && ar !== undefined && al !== undefined) feet = supportsOf({ r: ar, l: al }, { r: hr, l: hl }, keyTimes, secondsOf, inPlace, plantOn); // #113: planted, the support is read from the lower ankle
    else if (plantOn) p.add('LEGS_MAP', `--plant-feet reads both hips and both ankles from the pose; the map's chains use ${['r_hip', 'l_hip', 'r_ankle', 'l_ankle'].filter((j) => !series.has(j)).join(', ')} nowhere`);
  }
  // rig-c/pose#303: the contact keys decide last, over every reading above; with no support read they have nothing to decide, so they are refused.
  if (opts.contactKeys !== undefined) {
    if (feet !== null) {
      const { key, keys } = opts.contactKeys;
      const gap = key.findIndex((side, i) => !Object.hasOwn(key, i) || side === undefined);
      const badKey = keys.findIndex((k, i) => !Object.hasOwn(keys, i) || !k || !Number.isFinite(k.frame));
      const before = p.list.length;
      if (!keys.length) p.add('CONTACT_KEYS', '--contact-keys has no keys; expected at least one');
      if (key.length !== n) p.add('CONTACT_KEYS', `--contact-keys has ${key.length} readings for ${n} frames; expected one per frame`);
      if (gap >= 0) p.add('CONTACT_KEYS', `--contact-keys frame ${gap} is missing; expected a side or null`);
      if (badKey >= 0) p.add('CONTACT_KEYS', `--contact-keys entry ${badKey} needs a finite frame`);
      if (p.list.length > before) p.throwIfAny();
      feet = contactKeysOf(feet, opts.contactKeys);
    } else p.add('CONTACT_KEYS', `--contact-keys sets which foot supports, and no support is read: ${'problems' in legs ? legs.problems.join('; ') : `the map's chains use ${['r_hip', 'l_hip', 'r_ankle', 'l_ankle'].filter((j) => !series.has(j)).join(', ')} nowhere`}`);
  }
  const signal = feet?.signal;
  if (signal) {
    finiteReading(signal.hipStep, 'support hip step');
    for (const side of SIDES) {
      finiteReading(signal.ground[side], `support ground speed on side "${side}"`);
      finiteReading(signal.range[side].x, `ankle x range on side "${side}"`);
      finiteReading(signal.range[side].y, `ankle y range on side "${side}"`);
    }
  }
  return { legs, feet, legPath, legTop, aimX };
}
