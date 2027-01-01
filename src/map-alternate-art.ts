import { POINT_NAMES } from './joints.ts';
import { isObject, type Problems, typeName } from './problems.ts';
import type { Chain, Translate } from './map-model.ts';
import { finitePair } from './map-alternates-values.ts';

export function readAlternateArt(
  p: Problems, label: string, a: Record<string, unknown>, own: readonly Chain[], translate: Translate | null,
) {
  const ownBones = own.flatMap((c) => c.bones);
  const ownList = own.length === 0 ? 'none' : own.map((c) => `${c.name}: ${c.bones.join(', ')}`).join('; ');

  const pose: Record<string, [number, number]> = Object.create(null);
  const rawPose = Object.hasOwn(a, 'pose') ? a.pose : undefined;
  if (!isObject(rawPose)) {
    p.add('MAP_ALT_POSE', `${label} "pose" is ${typeName(rawPose)}; it is the key skeleton the set was painted from, { "<joint>": [x, y], … } in picture px, y down`);
  } else {
    for (const [j, at] of Object.entries(rawPose)) {
      if (!POINT_NAMES.includes(j)) p.add('MAP_ALT_JOINT', `${label} "pose" names joint "${j}", which is not a point this package reads; they are ${POINT_NAMES.join(', ')}`);
      else if (!finitePair(at)) p.add('MAP_ALT_POSE', `${label} "pose" joint "${j}" is ${JSON.stringify(at)}; it must be [x, y], two finite numbers`);
      else pose[j] = [at[0], at[1]];
    }
    for (const c of own) {
      const missing = c.joints.filter((j) => !Object.hasOwn(rawPose, j));
      if (missing.length > 0) p.add('MAP_ALT_JOINT', `${label} "pose" has no ${missing.map((j) => `"${j}"`).join(', ')}; chain "${c.name}" uses ${c.joints.join(', ')}, and every one of them must be in the key skeleton`);
      else {
        c.bones.forEach((_, k) => {
          const f = pose[c.joints[k]!];
          const t = pose[c.joints[k + 1]!];
          if (f === undefined || t === undefined) return;
          const length = Math.hypot(t[0] - f[0], t[1] - f[1]);
          if (!Number.isFinite(length)) p.add('MAP_ALT_POSE', `${label} "pose" chain "${c.name}" has length ${length} between ${c.joints[k]} and ${c.joints[k + 1]}; the segment must have finite length`);
          else if (length < 1e-9) p.add('MAP_ALT_POSE', `${label} "pose" puts ${c.joints[k]} and ${c.joints[k + 1]} at the same point; chain "${c.name}"'s segment between them has no direction`);
        });
      }
    }
  }

  const drawn: Record<string, number> = Object.create(null);
  if (Object.hasOwn(a, 'drawn')) {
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
  if (Object.hasOwn(a, 'offsets')) {
    if (!isObject(a.offsets)) p.add('MAP_ALT_OFFSET', `${label} "offsets" is ${typeName(a.offsets)}; it is { "<bone>": [dx, dy] }, a translate in the bone's parent's axes`);
    else {
      for (const [b, v] of Object.entries(a.offsets)) {
        if (translate !== null && b === translate.bone) p.add('MAP_ALT_OFFSET', `${label} "offsets" names bone "${b}", which "translate" already keys; a bone carries one translate track`);
        else if (!ownBones.includes(b)) p.add('MAP_ALT_OFFSET', `${label} "offsets" names bone "${b}", which is not a bone of its chains (${ownList})`);
        else if (!finitePair(v)) p.add('MAP_ALT_OFFSET', `${label} "offsets" bone "${b}" is ${JSON.stringify(v)}; it must be [dx, dy], two finite numbers`);
        else offsets[b] = [v[0], v[1]];
      }
    }
  }
  const turn: Record<string, [number, number]> = Object.create(null);
  if (Object.hasOwn(a, 'turn')) {
    if (!isObject(a.turn)) p.add('MAP_ALT_TURN', `${label} "turn" is ${typeName(a.turn)}; it is { "<bone>": [min, max] }, how far each bone's art may turn from its drawn angle, degrees`);
    else {
      for (const [b, v] of Object.entries(a.turn)) {
        if (!(b in drawn)) p.add('MAP_ALT_TURN', `${label} "turn" names bone "${b}", which has no "drawn" angle in the set; a turn is measured from the drawn angle (the set draws ${Object.keys(drawn).join(', ') || 'none'})`);
        else if (!finitePair(v) || v[0] > v[1]) p.add('MAP_ALT_TURN', `${label} "turn" bone "${b}" is ${JSON.stringify(v)}; it must be [min, max], two finite numbers of degrees with min ≤ max`);
        else turn[b] = [v[0], v[1]];
      }
    }
  }
  return { pose, drawn, offsets, turn, ownBones, ownList };
}
