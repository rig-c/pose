import { isObject, Problems, refuseUnknownKeys, typeName } from './problems.ts';
import {
  type Chain, type Translate, PHASE_SIDE, type Phase, type Swing, armSide, type AlternateSet,
} from './map-model.ts';
import { missingChain, namesOf } from './map-alternates-values.ts';
import { readArmRoles } from './map-alternates-roles.ts';
import { readAlternateArt } from './map-alternate-art.ts';
import { byHipChains } from './map-alternate-hip.ts';
import { readAlternateWindows } from './map-alternate-windows.ts';

export { byHipChains, WRISTS } from './map-alternate-hip.ts';

const SET_SHAPE = '{ name, slots: { "<slot>": "<attachment>" }, hides?: [slot], chains: [chain], pose: { "<joint>": [x, y] }, drawn?: { "<bone>": deg }, offsets?: { "<bone>": [dx, dy] }, turn?: { "<bone>": [min, max] }, frames?: [[first, last], …], bind?: [[first, last], …] | { cycle, at: [[first, last], …] }, place?: "by-hip", phase?: "left-step" | "right-step", swing?: "forward" | "back" }';

/** `alternates`: each set's shape, its chains against the map's, its key skeleton against those chains' joints, and its bones against those chains' bones. */
export function readAlternates(p: Problems, where: string, raw: unknown, chains: readonly Chain[], translate: Translate | null): AlternateSet[] {
  const out: AlternateSet[] = [];
  if (!Array.isArray(raw)) {
    p.add('MAP_ALT_SHAPE', `${where} "alternates" is ${typeName(raw)}; it is an array of sets, ${SET_SHAPE}`);
    return out;
  }
  const missing = missingChain(chains);
  if (missing) {
    p.add('MAP_ALT_CHAIN', `${where} ${missing}`);
    chains = chains.filter((c, i) => Object.hasOwn(chains, i) && c && !missingChain([c]));
  }
  const names = new Set<string>();
  const chainNames = chains.map((c) => c.name);
  const declarations: Pick<AlternateSet, 'name' | 'chains' | 'swing' | 'phase'>[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry: unknown = Object.hasOwn(raw, i) ? raw[i] : undefined;
    const start = p.list.length;
    const aw = `${where} alternates[${i}]`;
    if (!isObject(entry)) {
      p.add('MAP_ALT_SHAPE', `${aw} is ${typeName(entry)}; a set is ${SET_SHAPE}`);
      continue;
    }
    const a: Record<string, unknown> = Object.assign(Object.create(null), entry);
    refuseUnknownKeys(p, 'MAP_KEYS', aw, a, ['name', 'note', 'slots', 'hides', 'chains', 'pose', 'drawn', 'offsets', 'turn', 'frames', 'bind', 'place', 'symmetric', 'support', 'anchor', 'phase', 'swing']);
    const name = typeof a.name === 'string' && a.name !== '' ? a.name : null;
    if (name === null) p.add('MAP_ALT_NAME', `${aw} "name" is ${typeName(a.name)}; it must be a non-empty string`);
    else if (names.has(name)) p.add('MAP_ALT_NAME', `${aw} "name" "${name}" names two sets`);
    if (name !== null) names.add(name);
    const label = name === null ? aw : `set "${name}"`;

    // Slot and bone names are data, including "__proto__" and "constructor".
    const slots: Record<string, string> = Object.create(null);
    if (!isObject(a.slots)) {
      p.add('MAP_ALT_SLOT', `${label} "slots" is ${typeName(a.slots)}; it is { "<slot>": "<attachment>" }, what each slot of the set shows while it shows`);
    } else {
      for (const [s, att] of Object.entries(a.slots)) {
        if (s === '') p.add('MAP_ALT_SLOT', `${label} "slots" names an empty slot; each slot name must be non-empty`);
        else if (typeof att !== 'string' || att === '') {
          p.add('MAP_ALT_ATTACHMENT', `${label} "slots" slot "${s}" is ${typeName(att)}; it must name an attachment of that slot`);
        } else slots[s] = att;
      }
    }
    let hides: string[] = [];
    if ('hides' in a) {
      const h = namesOf(a.hides);
      if (h === null) {
        p.add('MAP_ALT_HIDES', `${label} "hides" is ${typeName(a.hides)}; it must be an array of slot names`);
      } else hides = h;
    }
    for (const h of hides) if (h in slots) p.add('MAP_ALT_HIDES', `${label} hides slot "${h}", which "slots" shows "${slots[h]}" in; a slot of a set either shows or hides`);
    if (isObject(a.slots) && Object.keys(slots).length + hides.length === 0) p.add('MAP_ALT_SLOT', `${label} shows no slot and hides none; a set switches at least one slot`);

    const cs = namesOf(a.chains);
    if (cs === null || cs.length === 0) {
      p.add('MAP_ALT_CHAIN', `${label} "chains" is ${typeName(a.chains)}; it must be a non-empty array of the map's chain names (${chainNames.join(', ')})`);
    }
    for (const c of cs ?? []) {
      if (!chainNames.includes(c)) p.add('MAP_ALT_CHAIN', `${label} names chain "${c}", which the map does not have; its chains are ${chainNames.join(', ')}`);
    }
    if (cs !== null && new Set(cs).size !== cs.length) p.add('MAP_ALT_CHAIN', `${label} "chains" names a chain twice: ${cs.join(', ')}`);
    const own = chains.filter((c) => (cs ?? []).includes(c.name));
    const { pose, drawn, offsets, turn, ownBones, ownList } = readAlternateArt(p, label, a, own, translate);
    const { frames, bind } = readAlternateWindows(p, label, a);
    let place: AlternateSet['place'] = null;
    if ('place' in a) {
      if (a.place !== 'by-hip') p.add('MAP_ALT_PLACE', `${label} "place" is ${JSON.stringify(a.place)}; the one placement a set may ask for is "by-hip"`);
      else if (isObject(a.pose) && own.length > 0) {
        const by = byHipChains(pose, own);
        if ('problem' in by) p.add('MAP_ALT_PLACE', `${label} "place" is "by-hip", and ${by.problem}`);
        else place = { by: 'hip', chains: by.chains };
      }
    }
    const { symmetric, support, anchor } = readArmRoles(p, label, a, cs ?? [], own, drawn, ownBones, ownList);
    let phase: Phase | undefined;
    if ('phase' in a) {
      const phases = Object.keys(PHASE_SIDE);
      if (typeof a.phase !== 'string' || !phases.includes(a.phase)) {
        p.add('MAP_ALT_PHASE', `${label} "phase" is ${JSON.stringify(a.phase)}; it is the stepping foot the set is drawn for, one of ${phases.map((x) => `"${x}"`).join(', ')} (left-step: the left foot is stepping; shown while the right foot supports)`);
      } else if (!('bind' in a) && 'frames' in a) {
        p.add('MAP_ALT_PHASE', `${label} names both "phase" and "frames"; a phase set shows on its supporting foot's spans, and a window would cut them — drop one`);
      } else if (!('bind' in a)) phase = a.phase as Phase;
    }
    let swing: Swing | undefined;
    if ('swing' in a) {
      if (a.swing !== 'forward' && a.swing !== 'back') {
        p.add('MAP_ALT_SWING', `${label} "swing" is ${JSON.stringify(a.swing)}; it must be "forward" or "back", authored for the arm's hand against its same-side thigh`);
      } else {
        swing = a.swing;
        for (const cn of cs ?? []) {
          const chain = chains.find(c => c.name === cn);
          if (chain === undefined || armSide(chain) === null) {
            p.add('MAP_ALT_SWING', `${label} "swing": "${swing}" names non-arm chain "${cn}" (${chain?.joints.join(' -> ') ?? 'missing'}); an arm maps exactly shoulder -> elbow -> wrist on one side`);
          }
        }
      }
    }
    if (name === null || cs === null) continue;
    // Collect phase conflicts even if another field in the same set failed.
    if (phase && swing) declarations.push({ name, chains: cs, phase, swing });
    if (p.list.length === start) out.push({ name, slots, hides, chains: cs, pose, drawn, offsets, turn, frames, ...(bind === undefined ? {} : { bind }), ...(place === null ? {} : { place }), ...(symmetric === undefined ? {} : { symmetric }), ...(support === undefined ? {} : { support }), ...(anchor === undefined ? {} : { anchor }), ...(phase === undefined ? {} : { phase }), ...(swing === undefined ? {} : { swing }) });
  }
  for (let i = 0; i < declarations.length; i++) for (let j = i + 1; j < declarations.length; j++) {
    const a = declarations[i]!, b = declarations[j]!;
    if (a.swing === undefined || a.swing !== b.swing || a.phase === undefined || a.phase !== b.phase) continue;
    for (const chain of a.chains.filter(c => b.chains.includes(c))) p.add('MAP_SWING_OVERLAP', `sets "${a.name}" and "${b.name}" on chain "${chain}" both declare swing "${a.swing}" on overlapping phase "${a.phase}" (all frames of that supporting-foot phase); keep one declaration per chain and phase`);
  }
  return out;
}
