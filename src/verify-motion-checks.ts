import type { RawBone } from '@rig-c/core/core';
import { Refusal } from './problems.ts';

export function refuse(text: string): never {
  throw new Refusal([{ code: 'POSE_LANDS', text }]);
}

/** A missing frame must not disappear in map, filter or forEach. */
export function dense(rows: readonly unknown[], label: string, expected?: number): void {
  if (expected !== undefined && rows.length !== expected) refuse(`${label} has ${rows.length} entries, expected ${expected}`);
  for (let i = 0; i < rows.length; i++) {
    if (!Object.hasOwn(rows, i) || rows[i] == null) refuse(`${label} is missing entry ${i}, expected a dense series`);
  }
}

export function checkPoses(poses: ReadonlyArray<ReadonlyMap<string, RawBone>>, label: string): void {
  if (!poses.length) refuse(`${label} needs at least one posed frame`);
  dense(poses, `${label} posed frames`);
}

export function boneAt(bones: ReadonlyMap<string, RawBone>, name: string, frame: number): RawBone {
  const bone = bones.get(name);
  if (!bone) refuse(`bone "${name}" is missing on frame ${frame}, expected one posed bone`);
  return bone;
}
