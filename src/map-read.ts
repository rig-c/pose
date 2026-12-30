import { POINT_NAMES } from './joints.ts';
import { readLayoutBindings } from './layoutmap.ts';
import { isObject, parseJson, Problems, refuseUnknownKeys, typeName } from './problems.ts';
import { MAP_SPEC, BENDS, type Bend, type Chain, type Translate, type JointMap } from './map-model.ts';
import { pointProblem, strings } from './map-points.ts';
import { readFaceMap, readBodyMap } from './map-axes.ts';
import { readAlternates } from './map-alternates.ts';

/** The body-18 points past which nothing is read: no toe past an ankle, no hand point past a wrist. */
const LIMB_ENDS: Readonly<Record<string, string>> = { r_ankle: 'toe', l_ankle: 'toe', r_wrist: 'hand point', l_wrist: 'hand point' };

/**
 * MAP_CHAIN_JOINTS's remedy (rig-c/pose#240): a chain one joint short whose last
 * joint ends a limb — a three-bone leg on hip, knee, ankle — has a bone body-18
 * gives no segment to, so the remedy is to leave it out, not to find a joint.
 */
function endOfLimb(bones: readonly string[], joints: readonly string[]): string {
  const last = joints[joints.length - 1];
  if (joints.length !== bones.length || last === undefined) return '';
  const what = Object.hasOwn(LIMB_ENDS, last) ? LIMB_ENDS[last] : undefined;
  if (what === undefined) return '';
  const bone = bones[bones.length - 1]!;
  return ` — body-18 has no ${what} past "${last}", so nothing aims bone "${bone}": list the chain's bones up to the one ending at "${last}" (${bones.slice(0, -1).map((b) => `"${b}"`).join(', ')}) and leave "${bone}" out of "bones"; it stays unkeyed and turns with its parent`;
}

export function readMap(text: string, where: string): JointMap {
  const doc = parseJson(text, where, 'MAP_JSON');
  const p = new Problems();
  if (!isObject(doc)) {
    p.add('MAP_SHAPE', `${where} is ${typeName(doc)}; a ${MAP_SPEC} document is an object`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  refuseUnknownKeys(p, 'MAP_KEYS', where, doc, ['spec', 'note', 'chains', 'translate', 'alternates', 'face', 'body', 'layout']);
  if (doc.spec !== MAP_SPEC) p.add('MAP_SPEC', `${where} "spec" is ${typeName(doc.spec)}; this reader reads "${MAP_SPEC}"`);
  const chains: Chain[] = [];
  if (!Array.isArray(doc.chains) || doc.chains.length === 0) {
    p.add('MAP_CHAINS', `${where} "chains" is ${typeName(doc.chains)}; it must be a non-empty array of chains`);
  } else {
    const names = new Set<string>();
    doc.chains.forEach((c: unknown, i: number) => {
      const cw = `${where} chains[${i}]`;
      if (!isObject(c)) {
        p.add('MAP_CHAIN_SHAPE', `${cw} is ${typeName(c)}; a chain is { name, bones, joints, aim?, bend?, reach?, range?, nod? }`);
        return;
      }
      refuseUnknownKeys(p, 'MAP_KEYS', cw, c, ['name', 'bones', 'joints', 'aim', 'bend', 'reach', 'range', 'nod']);
      const name = typeof c.name === 'string' && c.name !== '' ? c.name : null;
      if (name === null) p.add('MAP_CHAIN_NAME', `${cw} "name" is ${typeName(c.name)}; it must be a non-empty string`);
      else if (names.has(name)) p.add('MAP_CHAIN_NAME', `${cw} "name" "${name}" names two chains`);
      if (name !== null) names.add(name);
      const label = name === null ? cw : `chain "${name}"`;
      const bones = strings(c.bones);
      const joints = strings(c.joints);
      if (bones === null || bones.length === 0) p.add('MAP_CHAIN_BONES', `${label} "bones" is ${typeName(c.bones)}; it must be a non-empty array of bone names`);
      if (joints === null || joints.length < 2) p.add('MAP_CHAIN_JOINTS', `${label} "joints" is ${typeName(c.joints)}; it must be an array of at least two joint names`);
      if (bones !== null && joints !== null && bones.length > 0 && joints.length !== bones.length + 1) {
        p.add('MAP_CHAIN_JOINTS', `${label} has ${bones.length} bone(s) and ${joints.length} joint(s); bone k carries the segment from joint k to joint k+1, so it needs ${bones.length + 1}${endOfLimb(bones, joints)}`);
      }
      for (const j of joints ?? []) {
        if (!POINT_NAMES.includes(j)) p.add('MAP_JOINT_NAME', `${label} names joint "${j}", which is not a point this package reads; they are ${POINT_NAMES.join(', ')}`);
      }
      let aim = bones === null ? [] : bones.map(() => 'x');
      if ('aim' in c) {
        const a = strings(c.aim);
        if (a === null || bones === null || a.length !== bones.length) p.add('MAP_CHAIN_AIM', `${label} "aim" is ${typeName(c.aim)}; it must be one entry per bone ("x", a descendant point, or "a>b")`);
        else {
          aim = a;
          for (const x of a) if (x !== 'x') for (const end of x.split('>')) pointProblem(p, label, end);
        }
      }
      let bend: Bend = 'rest';
      if ('bend' in c) {
        if (typeof c.bend !== 'string' || !(BENDS as readonly string[]).includes(c.bend)) p.add('MAP_CHAIN_BEND', `${label} "bend" is ${typeName(c.bend)}; it must be one of ${BENDS.join(', ')}`);
        else bend = c.bend as Bend;
      }
      let reach = false;
      if ('reach' in c) {
        if (typeof c.reach !== 'boolean') p.add('MAP_REACH', `${label} "reach" is ${typeName(c.reach)}; it must be true or false`);
        else reach = c.reach;
      }
      const range: Record<string, [number, number]> = Object.create(null);
      if ('range' in c) {
        if (!isObject(c.range)) p.add('MAP_RANGE', `${label} "range" is ${typeName(c.range)}; it is { "<bone>": [min, max] }, the rotate key's range in degrees relative to setup, per bone of the chain`);
        else {
          for (const [b, v] of Object.entries(c.range)) {
            if (bones !== null && !bones.includes(b)) p.add('MAP_RANGE', `${label} "range" names bone "${b}", which is not a bone of the chain; its bones are ${bones.join(', ')}`);
            else if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x)) || (v[0] as number) > (v[1] as number)) {
              p.add('MAP_RANGE', `${label} "range" bone "${b}" is ${JSON.stringify(v)}; it must be [min, max], two finite numbers of degrees with min ≤ max`);
            } else range[b] = [v[0] as number, v[1] as number];
          }
        }
      }
      let nod: boolean | undefined;
      if ('nod' in c) {
        const eyeLine = (joints ?? []).some((j, k, js) => (j === 'r_eye' && js[k + 1] === 'l_eye') || (j === 'l_eye' && js[k + 1] === 'r_eye'));
        if (typeof c.nod !== 'boolean') p.add('MAP_NOD', `${label} "nod" is ${typeName(c.nod)}; it must be true or false (false keys no head nod and couples none into the head's rotate or the face pitch)`);
        else if (!eyeLine) p.add('MAP_NOD', `${label} has "nod" but its joints (${(joints ?? []).join(' → ')}) carry no eye line; the nod is read on the chain whose joints run r_eye → l_eye (or l_eye → r_eye), so "nod" belongs there or nowhere`);
        else nod = c.nod;
      }
      chains.push({ name: name ?? cw, bones: bones ?? [], joints: joints ?? [], aim, bend, reach, range, ...(nod !== undefined ? { nod } : {}) });
    });
  }
  let translate: Translate | null = null;
  if ('translate' in doc) {
    const t = doc.translate;
    const tw = `${where} "translate"`;
    if (!isObject(t)) {
      p.add('MAP_TRANSLATE', `${tw} is ${typeName(t)}; it is { bone, joint, scale: { pose: [a, b], rig: [a, b] } }`);
    } else {
      refuseUnknownKeys(p, 'MAP_KEYS', tw, t, ['bone', 'joint', 'scale']);
      if (typeof t.bone !== 'string' || t.bone === '') p.add('MAP_TRANSLATE', `${tw} "bone" is ${typeName(t.bone)}; it must name a bone`);
      if (typeof t.joint !== 'string' || !POINT_NAMES.includes(t.joint)) p.add('MAP_JOINT_NAME', `${tw} "joint" is ${typeName(t.joint)}; it must be one of ${POINT_NAMES.join(', ')}`);
      const s = t.scale;
      const pose = isObject(s) ? strings(s.pose) : null;
      const rig = isObject(s) ? strings(s.rig) : null;
      if (isObject(s)) refuseUnknownKeys(p, 'MAP_KEYS', `${tw} "scale"`, s, ['pose', 'rig']);
      if (pose === null || pose.length !== 2 || rig === null || rig.length !== 2) {
        p.add('MAP_TRANSLATE_SCALE', `${tw} "scale" is ${JSON.stringify(s)}; it must be { pose: [joint, joint], rig: [bone, bone] }, the same length measured in each`);
      } else {
        for (const j of pose) if (!POINT_NAMES.includes(j)) p.add('MAP_JOINT_NAME', `${tw} "scale.pose" names "${j}"; the points are ${POINT_NAMES.join(', ')}`);
        for (const r of rig) pointProblem(p, `${tw} "scale.rig"`, r);
        if (typeof t.bone === 'string' && typeof t.joint === 'string') translate = { bone: t.bone, joint: t.joint, scale: { pose: [pose[0]!, pose[1]!], rig: [rig[0]!, rig[1]!] } };
      }
    }
  }
  for (const c of chains) {
    if (!c.reach) continue;
    const label = `chain "${c.name}"`;
    if (c.bones.length !== 1) p.add('MAP_REACH', `${label} has "reach" and ${c.bones.length} bones; a reach turns one bone from its posed origin, so the chain must have exactly one`);
    const aim = c.aim[0];
    if (aim !== undefined && (aim === 'x' || aim.includes('>'))) {
      p.add('MAP_REACH', `${label} has "reach" and aims ${JSON.stringify(aim)}; a reach aims from the bone's own origin at one point, so "aim" must name it (a bone, name:tip or a+b)`);
    }
    if (!('translate' in doc)) p.add('MAP_REACH', `${label} has "reach" and the map has no "translate"; a reach is anchored at the translated bone's posed origin`);
    else if (translate !== null && c.joints[0] !== translate.joint) {
      p.add('MAP_REACH', `${label} has "reach" and starts at joint "${c.joints[0]}"; the reach is measured from the translated joint, so its first joint must be "${translate.joint}"`);
    }
  }
  const alternates = 'alternates' in doc ? readAlternates(p, where, doc.alternates, chains, translate) : [];
  const face = 'face' in doc ? readFaceMap(p, where, doc.face) : undefined;
  const body = 'body' in doc ? readBodyMap(p, where, doc.body) : undefined;
  const layout = 'layout' in doc ? readLayoutBindings(p, where, doc.layout) : undefined;
  p.throwIfAny();
  return { chains, translate, alternates, ...(face === undefined ? {} : { face }), ...(body === undefined ? {} : { body }), ...(layout === undefined ? {} : { layout }) };
}
