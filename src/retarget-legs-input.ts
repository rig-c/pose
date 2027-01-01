import { type Problems, Refusal } from './problems.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { Pt } from './retarget-types.ts';

/** A percentile may omit invalid samples. A scale or support keyed on every frame cannot. */
function checkPoints(p: Problems, joint: string, points: Pt[] | undefined, n: number): void {
  if (points === undefined || points.length !== n) {
    p.add('LEGS_MAP', `joint "${joint}" has ${points === undefined ? 'no series' : points.length + ' points'}; expected ${n} picture points`);
    return;
  }
  for (let i = 0; i < n; i++) {
    const pt = Object.hasOwn(points, i) ? points[i] : undefined;
    if (!Array.isArray(pt) || !Object.hasOwn(pt, 0) || !Object.hasOwn(pt, 1) || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      p.add('LEGS_MAP', `joint "${joint}" frame ${i} has ${pt === undefined ? 'no point' : '[' + pt + ']'}; expected finite x and y`);
      return;
    }
  }
}

/** Check the prepared time base and mapped samples before the support and camera passes index them. */
export function checkedLegInput(input: RetargetInput): RetargetInput {
  const { n, keyTimes, opts, map, rest, series, heldPt, t, p } = input;
  const before = p.list.length;
  if (n < 1 || keyTimes.length !== n) {
    p.add('POSE_TIME', `leg measurement has ${n} frames and ${keyTimes.length} key times; expected at least one frame and one time per frame`);
  }
  for (let i = 0; i < keyTimes.length; i++) {
    if (!Object.hasOwn(keyTimes, i) || !Number.isFinite(keyTimes[i]) || (i > 0 && keyTimes[i]! <= keyTimes[i - 1]!)) {
      p.add('POSE_TIME', `frame ${i} has key time ${keyTimes[i]}; expected finite, strictly increasing times`);
      break;
    }
  }
  const limits = opts.legScale;
  if (limits !== undefined && limits !== 'off' && (limits.length !== 2 || !Object.hasOwn(limits, 0) || !Object.hasOwn(limits, 1)
    || !limits.every(Number.isFinite) || !(limits[0] > 0 && limits[0] <= 1 && limits[1] >= 1))) {
    p.add('LEGS_MAP', `--leg-scale is ${limits}; expected finite limits with 0 < min ≤ 1 ≤ max`);
  }
  const required = new Set(t?.scale.pose);
  if (t !== null) required.add(t.joint);
  for (let i = 0; i < map.chains.length; i++) {
    const c = Object.hasOwn(map.chains, i) ? map.chains[i] : undefined;
    if (!c) {
      p.add('LEGS_MAP', `chain at index ${i} is missing; expected a mapped chain`);
      continue;
    }
    if (!c.bones.length || c.aim.length !== c.bones.length || c.joints.length !== c.bones.length + 1) {
      p.add('LEGS_MAP', `chain "${c.name}" has ${c.bones.length} bones, ${c.aim.length} aims and ${c.joints.length} joints; expected at least one bone, one aim per bone and one more joint than bones`);
      continue;
    }
    for (let k = 0; k < c.bones.length; k++) {
      if (!Object.hasOwn(c.bones, k) || !Object.hasOwn(c.aim, k) || !Object.hasOwn(c.joints, k) || !Object.hasOwn(c.joints, k + 1)
        || !c.bones[k] || !c.aim[k] || !c.joints[k] || !c.joints[k + 1]) {
        p.add('LEGS_MAP', `chain "${c.name}" bone index ${k} needs a bone, an aim and both joints`);
        continue;
      }
      required.add(c.joints[k]!);
      required.add(c.joints[k + 1]!);
      const bone = c.bones[k]!;
      const setup = rest.get(bone);
      if (!setup) p.add('LEGS_MAP', `chain "${c.name}" bone "${bone}" is missing from the rest pose`);
      else if (!Number.isFinite(setup.length)) p.add('LEGS_MAP', `chain "${c.name}" bone "${bone}" has setup length ${setup.length}; expected a finite length`);
    }
  }
  for (const joint of required) checkPoints(p, joint, series.get(joint), n);
  if (p.list.length > before) p.throwIfAny();

  // Unmapped joints may legitimately be absent. Check a held reading only if it is used.
  const checkedPoint: RetargetInput['heldPt'] = (joint) => {
    const points = heldPt(joint);
    if (points !== null && (!required.has(joint) || points !== series.get(joint))) {
      const count = p.list.length;
      checkPoints(p, joint, points, n);
      if (p.list.length > count) p.throwIfAny();
    }
    return points;
  };
  return { ...input, heldPt: checkedPoint };
}

export function finiteReading(value: number, where: string): number {
  if (!Number.isFinite(value)) throw new Refusal([{ code: 'LEGS_MAP', text: `${where} is ${value}; expected a finite reading` }]);
  return value;
}
