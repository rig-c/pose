/** Check the frame grid before personTrack maps it. Array.map would preserve holes. */
import { personTrack, type PoseSequence } from './pose.ts';
import { type Problems, Refusal } from './problems.ts';
import { finite, type ShoulderConfig } from './shoulderlift-config.ts';

export function shoulderTrack(s: PoseSequence, person: string, domain: string, mode: ShoulderConfig['camera']['mode'], p: Problems) {
  const input = (message: string) => p.add('SHOULDER_LIFT_INPUT', `unknown — ${domain} ${message}`);
  const calibration = (message: string) => p.add('SHOULDER_LIFT_CALIBRATION', `unknown — ${domain} ${message}`);
  if (typeof s.cleaned?.params?.loop !== 'boolean') input('sequence must have the actual cleaned record');
  if (![s.width, s.height].every(n => Number.isInteger(n) && n > 0)) calibration(`dimensions ${s.width}x${s.height} must be positive integers`);
  if (!s.frames.length) {
    input('sequence has no frames; require at least one');
    return [];
  }
  if (mode === 'normalised' && (s.camera?.length !== s.frames.length || !s.cameraSource?.trim())) {
    calibration('camera is absent, incomplete or untraceable; normalised requires supplied camera and cameraSource');
  }
  if (mode === 'fixed' && s.camera) calibration('carries camera normalization but configuration declares fixed');
  let last = -Infinity;
  for (const [i, f] of s.frames.entries()) {
    if (!Object.hasOwn(s.frames, i) || !f || !Object.hasOwn(f, 't') || !Object.hasOwn(f, 'people') || !Array.isArray(f.people)) {
      input(`frame ${i} must supply time and people`);
      return [];
    }
    for (const [j, who] of f.people.entries()) {
      if (!Object.hasOwn(f.people, j) || !who || !Object.hasOwn(who, 'id') || !Object.hasOwn(who, 'joints')) {
        input(`frame ${i} people[${j}] must supply id and joints`);
        return [];
      }
    }
    if (!finite(f.t) || f.t < 0 || f.t <= last) p.add('POSE_TIME', `shoulder ${domain} frame ${i}: expected finite, increasing nonnegative time, found ${f.t}`);
    last = f.t;
    if (mode === 'normalised' && s.camera) {
      const c = s.camera[i];
      if (!Object.hasOwn(s.camera, i) || !c || !finite(c.s) || c.s <= 0 || !finite(c.tx) || !finite(c.ty) || !Number.isInteger(c.inliers) || c.inliers < 0) {
        calibration(`camera[${i}] must supply positive finite scale, finite translation and nonnegative integer inliers`);
      }
    }
  }
  try {
    return personTrack(s, person, 'shoulder ' + domain);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    input(`person "${person}": ${e.message}`);
    return [];
  }
}
