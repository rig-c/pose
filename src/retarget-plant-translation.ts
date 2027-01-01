import { roundMeasurement } from './measurement-math.ts';
import { Refusal } from './problems.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { MotionKey, MotionTrack, Pt, Retarget } from './retarget-types.ts';

function refuse(code: string, text: string): never {
  throw new Refusal([{ code, text }]);
}

function point(v: Pt | undefined, where: string): Pt {
  if (v === undefined || !Number.isFinite(v[0]) || !Number.isFinite(v[1])) {
    refuse('POSE_SCALE', `${where} is [${v}]; translation requires two finite coordinates`);
  }
  return v;
}

/** Check the source before a plant replaces travel, then key the resulting world path below. */
export function checkMotion(input: RetargetInput, plantOn: boolean): void {
  const { n, keyTimes, t, scale, rest, poseTravel } = input;
  if (!Number.isSafeInteger(n) || n <= 0 || keyTimes.length !== n) {
    refuse('POSE_TIME', `retarget has ${n} frames and ${keyTimes.length} key times; need one time per frame and at least one frame`);
  }
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(keyTimes[i])) refuse('POSE_TIME', `frame ${i} has key time ${keyTimes[i]}; need finite seconds`);
  }
  if (t === null) return;
  if (!rest.has(t.bone)) refuse('LEGS_MAP', `translated bone "${t.bone}" is missing from the rest pose`);
  if (scale === null || !Number.isFinite(scale.factor) || !Number.isFinite(scale.rig) || !Number.isFinite(scale.pose) || scale.factor <= 0) {
    refuse('POSE_SCALE', `bone "${t.bone}" has scale ${scale?.rig} / ${scale?.pose} = ${scale?.factor}; need finite lengths and a positive finite factor`);
  }
  if (plantOn) for (let i = 0; i < n; i++) point(poseTravel[i], `bone "${t.bone}" frame ${i} source travel`);
}

// Like r3/r6, normalize negative zero. Large integral readings need no scale-up.
const rounded = (value: number, digits: number) => roundMeasurement(value, digits) + 0;

export function translation(input: RetargetInput, readDrift: boolean) {
  const { rest, t, travel, keyTimes, n } = input;
  let origin: Retarget['origin'] = null;
  let translateTrack: MotionTrack | null = null;
  let openDrift: number | null = null;
  if (t !== null) {
    const bone = rest.get(t.bone)!;
    const parent = bone.parent === null ? null : rest.get(bone.parent);
    if (parent === undefined) refuse('MAP_TRANSLATE_PARENT', `bone "${t.bone}" needs parent "${bone.parent}" in the rest pose`);
    const det = parent === null ? 1 : parent.a * parent.d - parent.b * parent.c;
    if (!Number.isFinite(det) || det === 0) {
      refuse('MAP_TRANSLATE_PARENT', `bone "${t.bone}" has parent "${bone.parent}" with determinant ${det}; translation requires a finite nonzero determinant`);
    }
    const keys: MotionKey[] = [];
    const at: Pt[] = [];
    for (let i = 0; i < n; i++) {
      const where = `bone "${t.bone}" frame ${i}`;
      const [wx, wy] = point(travel[i], `${where} travel`);
      const [lx, ly] = parent === null ? [wx, wy] : point([
        (parent.d * wx - parent.b * wy) / det,
        (-parent.c * wx + parent.a * wy) / det,
      ], `${where} local translation`);
      keys.push({ t: keyTimes[i]!, v: [rounded(lx, 3), rounded(ly, 3)] });
      at.push(point([bone.worldX + wx, bone.worldY + wy], `${where} world origin`));
    }
    translateTrack = { bone: t.bone, property: 'translate', keys };
    origin = { bone: t.bone, at };
    if (readDrift) {
      openDrift = rounded(travel[n - 1]![0] - travel[0]![0], 6);
      if (!Number.isFinite(openDrift)) refuse('POSE_SCALE', `bone "${t.bone}" frames 0–${n - 1} have drift ${openDrift}; need finite horizontal travel`);
    }
  }
  return { translateTrack, origin, openDrift };
}
