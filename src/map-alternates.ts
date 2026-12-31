import { isObject, Problems, refuseUnknownKeys, typeName } from './problems.ts';
import {
  type Chain, type Translate, PHASE_SIDE, type Phase, type Swing, armSide, type AlternateSet,
} from './map-model.ts';
import { strings } from './map-points.ts';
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
  const names = new Set<string>();
  const chainNames = chains.map((c) => c.name);
  raw.forEach((a: unknown, i: number) => {
    const aw = `${where} alternates[${i}]`;
    if (!isObject(a)) {
      p.add('MAP_ALT_SHAPE', `${aw} is ${typeName(a)}; a set is ${SET_SHAPE}`);
      return;
    }
    refuseUnknownKeys(p, 'MAP_KEYS', aw, a, ['name', 'note', 'slots', 'hides', 'chains', 'pose', 'drawn', 'offsets', 'turn', 'frames', 'bind', 'place', 'symmetric', 'support', 'anchor', 'phase', 'swing']);
    const name = typeof a.name === 'string' && a.name !== '' ? a.name : null;
    if (name === null) p.add('MAP_ALT_NAME', `${aw} "name" is ${typeName(a.name)}; it must be a non-empty string`);
    else if (names.has(name)) p.add('MAP_ALT_NAME', `${aw} "name" "${name}" names two sets`);
    if (name !== null) names.add(name);
    const label = name === null ? aw : `set "${name}"`;
    let ok = name !== null;

    // Slot and bone names are data, including "__proto__" and "constructor".
    const slots: Record<string, string> = Object.create(null);
    if (!isObject(a.slots)) {
      p.add('MAP_ALT_SLOT', `${label} "slots" is ${typeName(a.slots)}; it is { "<slot>": "<attachment>" }, what each slot of the set shows while it shows`);
      ok = false;
    } else {
      for (const [s, att] of Object.entries(a.slots)) {
        if (typeof att !== 'string' || att === '') {
          p.add('MAP_ALT_ATTACHMENT', `${label} "slots" slot "${s}" is ${typeName(att)}; it must name an attachment of that slot`);
          ok = false;
        } else slots[s] = att;
      }
    }
    let hides: string[] = [];
    if ('hides' in a) {
      const h = strings(a.hides);
      if (h === null) {
        p.add('MAP_ALT_HIDES', `${label} "hides" is ${typeName(a.hides)}; it must be an array of slot names`);
        ok = false;
      } else hides = h;
    }
    for (const h of hides) if (h in slots) p.add('MAP_ALT_HIDES', `${label} hides slot "${h}", which "slots" shows "${slots[h]}" in; a slot of a set either shows or hides`);
    if (isObject(a.slots) && Object.keys(slots).length + hides.length === 0) p.add('MAP_ALT_SLOT', `${label} shows no slot and hides none; a set switches at least one slot`);

    const cs = strings(a.chains);
    if (cs === null || cs.length === 0) {
      p.add('MAP_ALT_CHAIN', `${label} "chains" is ${typeName(a.chains)}; it must be a non-empty array of the map's chain names (${chainNames.join(', ')})`);
      ok = false;
    }
    for (const c of cs ?? []) {
      if (!chainNames.includes(c)) p.add('MAP_ALT_CHAIN', `${label} names chain "${c}", which the map does not have; its chains are ${chainNames.join(', ')}`);
    }
    if (cs !== null && new Set(cs).size !== cs.length) p.add('MAP_ALT_CHAIN', `${label} "chains" names a chain twice: ${cs.join(', ')}`);
    const own = chains.filter((c) => (cs ?? []).includes(c.name));
    const { pose, drawn, offsets, turn, ownBones, ownList } = readAlternateArt(p, label, a, own, translate);
    const { frames, bind } = readAlternateWindows(p, label, a);
    if (!isObject(a.pose) || ('bind' in a && bind === undefined)) ok = false;
    let place: AlternateSet['place'] = null;
    if ('place' in a) {
      if (a.place !== 'by-hip') p.add('MAP_ALT_PLACE', `${label} "place" is ${JSON.stringify(a.place)}; the one placement a set may ask for is "by-hip"`);
      else if (isObject(a.pose) && own.length > 0) {
        const by = byHipChains(pose, own);
        if ('problem' in by) p.add('MAP_ALT_PLACE', `${label} "place" is "by-hip", and ${by.problem}`);
        else place = { by: 'hip', chains: by.chains };
      }
    }
    let symmetric: boolean | undefined;
    if ('symmetric' in a) {
      if (a.symmetric !== true) {
        p.add('MAP_ALT_SYMMETRIC', `${label} "symmetric" is ${JSON.stringify(a.symmetric)}; it must be true`);
        ok = false;
      } else if (own.length !== 2 || !own.every((c) => c.bones.length === 2)) {
        p.add('MAP_ALT_SYMMETRIC', `${label} "symmetric" is true, and its chains are ${ownList}; a symmetric set normalises a pair of two-bone arm chains`);
        ok = false;
      } else {
        const missing = ownBones.filter((b) => !(b in drawn));
        if (missing.length > 0) {
          p.add('MAP_ALT_SYMMETRIC', `${label} "symmetric" is true, and "drawn" has no ${missing.map((b) => `"${b}"`).join(', ')}; a symmetric set normalises both chains around their drawn angles`);
          ok = false;
        } else symmetric = true;
      }
    }
    let support: string[] | undefined;
    if ('support' in a) {
      const sup = typeof a.support === 'string' && a.support !== '' ? [a.support] : strings(a.support);
      if (sup === null || sup.length === 0 || sup.some((s) => s === '')) {
        p.add('MAP_ALT_SUPPORT', `${label} "support" is ${JSON.stringify(a.support)}; it must name one or more of the set's chains (${(cs ?? []).join(', ') || 'none'})`);
        ok = false;
      } else {
        if (new Set(sup).size !== sup.length) {
          p.add('MAP_ALT_SUPPORT', `${label} "support" names a chain twice: ${sup.join(', ')}`);
          ok = false;
        }
        const outside = sup.filter((c) => !(cs ?? []).includes(c));
        if (outside.length > 0) {
          p.add('MAP_ALT_SUPPORT', `${label} "support" names chain ${outside.map((c) => `"${c}"`).join(', ')}, which is not in the set's chains (${(cs ?? []).join(', ') || 'none'})`);
          ok = false;
        }
        if (a.symmetric === true) {
          p.add('MAP_ALT_SUPPORT', `${label} names both "symmetric" and "support"; a set either normalises both arms symmetrically or anchors a support arm`);
          ok = false;
        }
        const supBones = own.filter((c) => sup.includes(c.name)).flatMap((c) => c.bones);
        const missing = supBones.filter((b) => !(b in drawn));
        if (missing.length > 0) {
          p.add('MAP_ALT_SUPPORT', `${label} "support" chain has no "drawn" angle for ${missing.map((b) => `"${b}"`).join(', ')}; a support chain anchors to its drawn angles`);
          ok = false;
        }
        if (ok) support = sup;
      }
    }
    let anchor: string[] | undefined;
    if ('anchor' in a) {
      const anc = typeof a.anchor === 'string' && a.anchor !== '' ? [a.anchor] : strings(a.anchor);
      if (anc === null || anc.length === 0 || anc.some((s) => s === '')) {
        p.add('MAP_ALT_ANCHOR', `${label} "anchor" is ${JSON.stringify(a.anchor)}; it must name one or more of the set's chains (${(cs ?? []).join(', ') || 'none'})`);
        ok = false;
      } else {
        if (new Set(anc).size !== anc.length) {
          p.add('MAP_ALT_ANCHOR', `${label} "anchor" names a chain twice: ${anc.join(', ')}`);
          ok = false;
        }
        const outside = anc.filter((c) => !(cs ?? []).includes(c));
        if (outside.length > 0) {
          p.add('MAP_ALT_ANCHOR', `${label} "anchor" names chain ${outside.map((c) => `"${c}"`).join(', ')}, which is not in the set's chains (${(cs ?? []).join(', ') || 'none'})`);
          ok = false;
        }
        const ancChains = own.filter((c) => anc.includes(c.name));
        const nonTwo = ancChains.filter((c) => c.bones.length !== 2);
        if (nonTwo.length > 0) {
          p.add('MAP_ALT_ANCHOR', `${label} "anchor" chain ${nonTwo.map((c) => `"${c.name}" (${c.bones.length} bone(s))`).join(', ')} is not a two-bone chain; a head-anchored chain solves a two-bone arm`);
          ok = false;
        }
        if (a.symmetric === true) {
          p.add('MAP_ALT_ANCHOR', `${label} names both "symmetric" and "anchor"; a set either normalises both arms symmetrically or anchors an arm to the head`);
          ok = false;
        }
        const supRaw = typeof a.support === 'string' ? [a.support] : strings(a.support) ?? [];
        const bothSup = anc.filter((c) => supRaw.includes(c));
        if (bothSup.length > 0) {
          p.add('MAP_ALT_ANCHOR', `${label} names chain ${bothSup.map((c) => `"${c}"`).join(', ')} in both "support" and "anchor"; a chain is anchored one way`);
          ok = false;
        }
        const ancBones = ancChains.flatMap((c) => c.bones);
        const missing = ancBones.filter((b) => !(b in drawn));
        if (missing.length > 0) {
          p.add('MAP_ALT_ANCHOR', `${label} "anchor" chain has no "drawn" angle for ${missing.map((b) => `"${b}"`).join(', ')}; a head-anchored chain derives its head-local offset from its drawn angles`);
          ok = false;
        }
        if (ok) anchor = anc;
      }
    }
    let phase: Phase | undefined;
    if ('phase' in a) {
      const phases = Object.keys(PHASE_SIDE);
      if (typeof a.phase !== 'string' || !phases.includes(a.phase)) {
        p.add('MAP_ALT_PHASE', `${label} "phase" is ${JSON.stringify(a.phase)}; it is the stepping foot the set is drawn for, one of ${phases.map((x) => `"${x}"`).join(', ')} (left-step: the left foot is stepping; shown while the right foot supports)`);
        ok = false;
      } else if ('bind' in a) {
        ok = false;
      } else if ('frames' in a) {
        p.add('MAP_ALT_PHASE', `${label} names both "phase" and "frames"; a phase set shows on its supporting foot's spans, and a window would cut them — drop one`);
        ok = false;
      } else phase = a.phase as Phase;
    }
    let swing: Swing | undefined;
    if ('swing' in a) {
      if (a.swing !== 'forward' && a.swing !== 'back') {
        p.add('MAP_ALT_SWING', `${label} "swing" is ${JSON.stringify(a.swing)}; it must be "forward" or "back", authored for the arm's hand against its same-side thigh`);
        ok = false;
      } else {
        swing = a.swing;
        for (const cn of cs ?? []) {
          const chain = chains.find(c => c.name === cn);
          if (chain === undefined || armSide(chain) === null) {
            p.add('MAP_ALT_SWING', `${label} "swing": "${swing}" names non-arm chain "${cn}" (${chain?.joints.join(' -> ') ?? 'missing'}); an arm maps exactly shoulder -> elbow -> wrist on one side`);
            ok = false;
          }
        }
      }
    }
    if (ok && name !== null && cs !== null) out.push({ name, slots, hides, chains: cs, pose, drawn, offsets, turn, frames, ...(bind === undefined ? {} : { bind }), ...(place === null ? {} : { place }), ...(symmetric === undefined ? {} : { symmetric }), ...(support === undefined ? {} : { support }), ...(anchor === undefined ? {} : { anchor }), ...(phase === undefined ? {} : { phase }), ...(swing === undefined ? {} : { swing }) });
  });
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i]!, b = out[j]!;
    if (a.swing === undefined || a.swing !== b.swing || a.phase === undefined || a.phase !== b.phase) continue;
    for (const chain of a.chains.filter(c => b.chains.includes(c))) p.add('MAP_SWING_OVERLAP', `sets "${a.name}" and "${b.name}" on chain "${chain}" both declare swing "${a.swing}" on overlapping phase "${a.phase}" (all frames of that supporting-foot phase); keep one declaration per chain and phase`);
  }
  return out;
}
