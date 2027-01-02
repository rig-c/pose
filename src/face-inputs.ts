import type { FaceAxis } from './map.ts';
import { projectBody, projectFace, type Pt } from './face-projections.ts';
import { Refusal } from './problems.ts';

export function axisRefusal(text: string): Refusal {
  return new Refusal([{ code: 'FACE_AXIS', text }]);
}

function checkPointTrack(name: string, points: readonly Pt[], frames: number): void {
  if (points.length !== frames) {
    throw axisRefusal(`${name} has ${points.length} points for ${frames} frames, expected one point per frame`);
  }
  for (let i = 0; i < frames; i++) {
    const point = points[i];
    if (!Object.hasOwn(points, i) || !Array.isArray(point) || point.length !== 2 ||
        !Object.hasOwn(point, 0) || !Object.hasOwn(point, 1) ||
        !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      const found = Array.isArray(point) ? `[${point[0]}, ${point[1]}]` : String(point);
      throw axisRefusal(`${name} frame ${i} has point ${found}, expected an own [x, y] pair in finite picture pixels`);
    }
  }
}

function checkBodyEvidence(name: string, readings: readonly number[], frames: number): void {
  if (readings.length !== frames) {
    throw axisRefusal(`body ${name} has ${readings.length} readings for ${frames} frames, expected one per frame`);
  }
  for (let i = 0; i < frames; i++) {
    if (!Object.hasOwn(readings, i) || !Number.isFinite(readings[i])) {
      throw axisRefusal(`body ${name} frame ${i} is ${readings[i]}, expected an own finite reading`);
    }
  }
}

export function projectFaceInputs(
  nose: readonly Pt[], rEye: readonly Pt[], lEye: readonly Pt[],
  rEar: readonly Pt[] | null, lEar: readonly Pt[] | null,
) {
  const n = nose.length;
  checkPointTrack('nose', nose, n);
  checkPointTrack('r_eye', rEye, n);
  checkPointTrack('l_eye', lEye, n);
  if (rEar !== null && lEar !== null) {
    checkPointTrack('r_ear', rEar, n);
    checkPointTrack('l_ear', lEar, n);
  }
  return projectFace(nose, rEye, lEye, rEar, lEar);
}

export function projectBodyInputs(
  rShoulder: readonly Pt[], lShoulder: readonly Pt[], rHip: readonly Pt[] | null, lHip: readonly Pt[] | null,
  neck: readonly Pt[] | null, scale: readonly number[] | null, faceYaw: readonly number[] | null,
) {
  const n = rShoulder.length;
  if (n === 0) throw axisRefusal('body has no frames, expected at least one shoulder width');
  checkPointTrack('r_shoulder', rShoulder, n);
  checkPointTrack('l_shoulder', lShoulder, n);
  if (rHip !== null && lHip !== null) {
    checkPointTrack('r_hip', rHip, n);
    checkPointTrack('l_hip', lHip, n);
  }
  if (neck !== null) checkPointTrack('neck', neck, n);
  if (scale !== null) checkBodyEvidence('scale', scale, n);
  if (faceYaw !== null) checkBodyEvidence('face yaw', faceYaw, n);
  return projectBody(rShoulder, lShoulder, rHip, lHip, neck, scale, faceYaw);
}

export function axisExtrema(raw: readonly number[], axis: FaceAxis) {
  if (raw.length === 0) throw axisRefusal(`bone "${axis.bone}" has no readings, expected at least one frame`);
  const limits = axis.range;
  if (!Array.isArray(limits) || limits.length !== 2 || !Object.hasOwn(limits, 0) || !Object.hasOwn(limits, 1) ||
      !Number.isFinite(limits[0]) || !Number.isFinite(limits[1])) {
    throw axisRefusal(`bone "${axis.bone}" range is ${limits}, expected two own finite endpoints in degrees`);
  }
  if (limits[0] > 0 || limits[1] < 0 || limits[0] > limits[1]) {
    throw axisRefusal(`bone "${axis.bone}" range is [${limits[0]}, ${limits[1]}], expected min ≤ 0 ≤ max in degrees`);
  }
  let rawMin = Infinity;
  let rawMax = -Infinity;
  for (const [i, x] of raw.entries()) {
    if (!Number.isFinite(x)) throw axisRefusal(`bone "${axis.bone}" frame ${i} angle is ${x}, expected finite degrees`);
    if (!Object.hasOwn(raw, i)) throw axisRefusal(`bone "${axis.bone}" frame ${i} angle is inherited, expected an own reading`);
    if (x < rawMin) rawMin = x;
    if (x > rawMax) rawMax = x;
  }
  return { limits, rawMin, rawMax };
}
