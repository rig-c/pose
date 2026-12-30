import { POINT_NAMES } from './joints.ts';
import { isObject, Problems, refuseUnknownKeys, typeName } from './problems.ts';
import {
  type Chain, type Translate, PHASE_SIDE, type Phase, type Swing, armSide, type AlternateSet,
  type SetBind,
} from './map-model.ts';
import { strings } from './map-points.ts';

const SET_SHAPE = '{ name, slots: { "<slot>": "<attachment>" }, hides?: [slot], chains: [chain], pose: { "<joint>": [x, y] }, drawn?: { "<bone>": deg }, offsets?: { "<bone>": [dx, dy] }, turn?: { "<bone>": [min, max] }, frames?: [[first, last], …], bind?: [[first, last], …] | { cycle, at: [[first, last], …] }, place?: "by-hip", phase?: "left-step" | "right-step", swing?: "forward" | "back" }';

/** The joints a wrist is, for `place: "by-hip"`: a chain whose last joint is one of them carries a wrist. */
export const WRISTS: readonly string[] = ['r_wrist', 'l_wrist'];

/**
 * `place: "by-hip"` (rig-c/pose#93): the set's chains that carry a wrist (their
 * last joint) which its key skeleton puts within one hip width of the mid-hip —
 * |wrist − (r_hip + l_hip) / 2| ≤ |r_hip − l_hip| — and each wrist chain's
 * distance in hip widths; or why the key skeleton cannot be read so.
 */
export function byHipChains(pose: Readonly<Record<string, readonly [number, number]>>, chains: readonly Chain[]): { chains: string[]; distances: Array<{ chain: string; wrist: string; hipWidths: number }> } | { problem: string } {
  const r = pose.r_hip;
  const l = pose.l_hip;
  if (r === undefined || l === undefined) return { problem: `its "pose" has no ${[r === undefined ? '"r_hip"' : '', l === undefined ? '"l_hip"' : ''].filter((x) => x !== '').join(' or ')}; "by-hip" reads the hip width and the mid-hip off the key skeleton's two hips, which the map's author supplies` };
  const noWrist = chains.filter((c) => WRISTS.includes(c.joints[c.joints.length - 1]!) && pose[c.joints[c.joints.length - 1]!] === undefined);
  if (noWrist.length > 0) return { problem: noWrist.map((c) => `its "pose" has no "${c.joints[c.joints.length - 1]}", the wrist of chain "${c.name}"`).join('; ') + '; "by-hip" reads each wrist\'s distance from the mid-hip off the key skeleton' };
  const width = Math.hypot(l[0] - r[0], l[1] - r[1]);
  if (!(width > 1e-9)) return { problem: `its "pose" puts r_hip and l_hip at the same point; a hip width of 0 is no unit` };
  const mid: [number, number] = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
  const distances: Array<{ chain: string; wrist: string; hipWidths: number }> = [];
  for (const c of chains) {
    const wrist = c.joints[c.joints.length - 1]!;
    if (!WRISTS.includes(wrist)) continue;
    const w = pose[wrist];
    if (w === undefined) continue;
    distances.push({ chain: c.name, wrist, hipWidths: Math.hypot(w[0] - mid[0], w[1] - mid[1]) / width });
  }
  if (distances.length === 0) return { problem: `none of its chains (${chains.map((c) => c.name).join(', ')}) ends at a wrist (${WRISTS.join(', ')}); "by-hip" places a wrist` };
  const near = distances.filter((d) => d.hipWidths <= 1);
  if (near.length === 0) return { problem: `its "pose" puts no wrist within one hip width of the mid-hip (${distances.map((d) => `chain "${d.chain}" ${d.wrist} ${d.hipWidths.toFixed(2)} hip widths`).join(', ')}); "by-hip" places a hand that meets the body` };
  return { chains: near.map((d) => d.chain), distances };
}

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
    const ownBones = own.flatMap((c) => c.bones);
    const ownList = own.length === 0 ? 'none' : own.map((c) => `${c.name}: ${c.bones.join(', ')}`).join('; ');

    const pose: Record<string, [number, number]> = Object.create(null);
    if (!isObject(a.pose)) {
      p.add('MAP_ALT_POSE', `${label} "pose" is ${typeName(a.pose)}; it is the key skeleton the set was painted from, { "<joint>": [x, y], … } in picture px, y down`);
      ok = false;
    } else {
      for (const [j, at] of Object.entries(a.pose)) {
        if (!POINT_NAMES.includes(j)) p.add('MAP_ALT_JOINT', `${label} "pose" names joint "${j}", which is not a point this package reads; they are ${POINT_NAMES.join(', ')}`);
        else if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => typeof v === 'number' && Number.isFinite(v))) p.add('MAP_ALT_POSE', `${label} "pose" joint "${j}" is ${JSON.stringify(at)}; it must be [x, y], two finite numbers`);
        else pose[j] = [at[0] as number, at[1] as number];
      }
      for (const c of own) {
        const missing = c.joints.filter((j) => !Object.hasOwn(a.pose as Record<string, unknown>, j));
        if (missing.length > 0) p.add('MAP_ALT_JOINT', `${label} "pose" has no ${missing.map((j) => `"${j}"`).join(', ')}; chain "${c.name}" uses ${c.joints.join(', ')}, and every one of them must be in the key skeleton`);
        else {
          c.bones.forEach((_, k) => {
            const f = pose[c.joints[k]!];
            const t = pose[c.joints[k + 1]!];
            if (f !== undefined && t !== undefined && Math.hypot(t[0] - f[0], t[1] - f[1]) < 1e-9) p.add('MAP_ALT_POSE', `${label} "pose" puts ${c.joints[k]} and ${c.joints[k + 1]} at the same point; chain "${c.name}"'s segment between them has no direction`);
          });
        }
      }
    }

    const drawn: Record<string, number> = Object.create(null);
    if ('drawn' in a) {
      if (!isObject(a.drawn)) p.add('MAP_ALT_DRAWN', `${label} "drawn" is ${typeName(a.drawn)}; it is { "<bone>": degrees }, each bone's world angle as painted`);
      else {
        for (const [b, v] of Object.entries(a.drawn)) {
          if (!ownBones.includes(b)) p.add('MAP_ALT_DRAWN', `${label} "drawn" names bone "${b}", which is not a bone of its chains (${ownList})`);
          else if (typeof v !== 'number' || !Number.isFinite(v)) p.add('MAP_ALT_DRAWN', `${label} "drawn" bone "${b}" is ${typeName(v)}; it must be a finite number of degrees`);
          else drawn[b] = v;
        }
      }
    }
    const offsets: Record<string, [number, number]> = Object.create(null);
    if ('offsets' in a) {
      if (!isObject(a.offsets)) p.add('MAP_ALT_OFFSET', `${label} "offsets" is ${typeName(a.offsets)}; it is { "<bone>": [dx, dy] }, a translate in the bone's parent's axes`);
      else {
        for (const [b, v] of Object.entries(a.offsets)) {
          if (translate !== null && b === translate.bone) p.add('MAP_ALT_OFFSET', `${label} "offsets" names bone "${b}", which "translate" already keys; a bone carries one translate track`);
          else if (!ownBones.includes(b)) p.add('MAP_ALT_OFFSET', `${label} "offsets" names bone "${b}", which is not a bone of its chains (${ownList})`);
          else if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) p.add('MAP_ALT_OFFSET', `${label} "offsets" bone "${b}" is ${JSON.stringify(v)}; it must be [dx, dy], two finite numbers`);
          else offsets[b] = [v[0] as number, v[1] as number];
        }
      }
    }
    const turn: Record<string, [number, number]> = Object.create(null);
    if ('turn' in a) {
      if (!isObject(a.turn)) p.add('MAP_ALT_TURN', `${label} "turn" is ${typeName(a.turn)}; it is { "<bone>": [min, max] }, how far each bone's art may turn from its drawn angle, degrees`);
      else {
        for (const [b, v] of Object.entries(a.turn)) {
          if (!(b in drawn)) p.add('MAP_ALT_TURN', `${label} "turn" names bone "${b}", which has no "drawn" angle in the set; a turn is measured from the drawn angle (the set draws ${Object.keys(drawn).join(', ') || 'none'})`);
          else if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x)) || (v[0] as number) > (v[1] as number)) p.add('MAP_ALT_TURN', `${label} "turn" bone "${b}" is ${JSON.stringify(v)}; it must be [min, max], two finite numbers of degrees with min ≤ max`);
          else turn[b] = [v[0] as number, v[1] as number];
        }
      }
    }
    let frames: Array<[number, number]> | null = null;
    if ('frames' in a) {
      const f = a.frames;
      const pair = (w: unknown): w is [number, number] => Array.isArray(w) && w.length === 2 && w.every((x) => Number.isInteger(x) && (x as number) >= 0) && (w[0] as number) <= (w[1] as number);
      if (!Array.isArray(f) || f.length === 0 || !f.every(pair)) {
        p.add('MAP_ALT_FRAMES', `${label} "frames" is ${JSON.stringify(f)}; it must be a non-empty list of windows [[first, last], …], whole frame numbers ≥ 0 with first ≤ last`);
      } else frames = (f as Array<[number, number]>).map((w) => [w[0], w[1]]);
    }
    // rig-c/pose#360: the frames a set is bound to. Inside the sequence is read against the pose (`bindProblems`).
    let bind: SetBind | undefined;
    if ('bind' in a) {
      const b = a.bind;
      const whole = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
      const pair = (w: unknown): w is [number, number] => Array.isArray(w) && w.length === 2 && whole(w[0]) && whole(w[1]) && (w[0] as number) <= (w[1] as number);
      const SHAPE = 'it is a non-empty list of inclusive pose-frame ranges [[first, last], …], or { "cycle": N, "at": [[first, last], …] } with the ranges counted from the start of each N-frame cycle; whole frame numbers ≥ 0 with first ≤ last';
      if (Array.isArray(b)) {
        if (b.length === 0 || !b.every(pair)) p.add('MAP_ALT_BIND', `${label} "bind" is ${JSON.stringify(b)}; ${SHAPE}`);
        else bind = { cycle: null, at: (b as Array<[number, number]>).map((w) => [w[0], w[1]]) };
      } else if (isObject(b)) {
        const extra = Object.keys(b).filter((k) => k !== 'cycle' && k !== 'at');
        const cycle = b.cycle;
        const at = b.at;
        if (extra.length > 0) p.add('MAP_ALT_BIND', `${label} "bind" names ${extra.map((k) => `"${k}"`).join(', ')}; a cycle-relative bind is { "cycle": N, "at": [[first, last], …] }`);
        else if (!Number.isInteger(cycle) || (cycle as number) < 1) p.add('MAP_ALT_BIND', `${label} "bind" "cycle" is ${JSON.stringify(cycle)}; it must be the cycle's length in frames, a whole number ≥ 1`);
        else if (!Array.isArray(at) || at.length === 0 || !at.every(pair)) p.add('MAP_ALT_BIND', `${label} "bind" "at" is ${JSON.stringify(at)}; ${SHAPE}`);
        else {
          const n = cycle as number;
          const bad = (at as Array<[number, number]>).filter(([f, l]) => f >= n || l - f + 1 > n);
          if (bad.length > 0) p.add('MAP_ALT_BIND', `${label} "bind" "at" range(s) ${bad.map((w) => JSON.stringify(w)).join(', ')} with "cycle" ${n}: a cycle-relative range starts inside the cycle (first ≤ ${n - 1}) and spans at most one cycle (last − first + 1 ≤ ${n}); a last past ${n - 1} runs into the next cycle`);
          else bind = { cycle: n, at: (at as Array<[number, number]>).map((w) => [w[0], w[1]]) };
        }
      } else p.add('MAP_ALT_BIND', `${label} "bind" is ${typeName(b)}; ${SHAPE}`);
      if ('frames' in a) p.add('MAP_ALT_BIND', `${label} names both "bind" and "frames"; a bound set shows exactly on its bound frames and nowhere else, so a window would mean nothing — drop one`);
      if ('phase' in a) p.add('MAP_ALT_BIND', `${label} names both "bind" and "phase"; a bound set shows on its bound frames and a phase set on its supporting foot's spans — drop one`);
      if ('frames' in a || 'phase' in a) bind = undefined;
      if (bind === undefined) ok = false;
    }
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
