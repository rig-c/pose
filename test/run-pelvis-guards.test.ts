import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import { readBelowCover, readPelvis } from '../src/pelvis.ts';
import { pelvisRegion } from '../src/pelvis-region.ts';
import type { Joint } from '../src/pose.ts';
import type { Animation } from '../src/retarget.ts';
import { readRunInputs } from '../src/run-inputs.ts';
import type { SolvedPose } from '../src/run-solve.ts';
import { composeTracks } from '../src/run-tracks.ts';
import type { RetargetArgs } from '../src/run-types.ts';

const wave = join(import.meta.dir, '..', 'examples', 'wave');
for (const key of ['__proto__', 'constructor', 'idle']) {
  test(`only own animations reserve "${key}" and supply its idle tracks`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'pose-animation-'));
    try {
      const motion = join(dir, 'motion.json');
      const args: RetargetArgs = {
        rig: dir, map: join(wave, 'map.json'), pose: join(wave, 'pose.json'), out: join(dir, 'out.json'),
        name: 'dance', coco: false, profile: 'spine', minScore: 0.3, flip: 'off', short: 'off',
        bends: 'refuse', bendTolerance: 0, switchTolerance: 25, switchMin: 0.25, switchAt: 'first',
      };
      writeFileSync(join(dir, 'rig.json'), JSON.stringify({ spec: 'rigc-rig/1', name: 'stick' }));
      const base = { spec: 'rigc-motion/1', archetype: 'stick' };
      writeFileSync(motion, JSON.stringify({ ...base, animations: {} }));
      const free = readRunInputs({ ...args, name: key });
      expect(Object.hasOwn(free.animations, key)).toBe(false);
      expect(() => readRunInputs({ ...args, idle: key })).toThrow(new Error(
        `IDLE_NAME: --idle "${key}" the rig's motion spec ${motion} has no animation "${key}" (it has none); name the rig's idle with --idle`,
      ));

      const animation: Animation = { duration: 1, tracks: [] };
      writeFileSync(motion, JSON.stringify({ ...base, animations: { [key]: animation } }));
      expect(() => readRunInputs({ ...args, name: key })).toThrow(new Error(
        `MOTION_NAME_FREE: the rig's motion spec already has an animation "${key}" (it has ${key}); name this one with --name`,
      ));
      const own = readRunInputs({ ...args, idle: key });
      // Exercise composition without a build. Give only this dictionary an inherited animation.
      const fields: Partial<SolvedPose> = { r: { animation } as SolvedPose['r'], rest: new Map(), slots: new Map(), depthFeet: null };
      const solved = fields as SolvedPose;
      const inherited = {};
      Object.setPrototypeOf(inherited, { [key]: { duration: 2, tracks: [] } });
      const lines: string[] = [];
      expect(composeTracks({ ...own, animations: inherited }, solved, null, line => lines.push(line)).idle).toBeNull();
      expect(lines).toEqual([`  IDLE   the rig's motion spec has no animation "idle" (it has none); no idle read (--idle names another)`]);
      expect(composeTracks(own, solved, null, () => {}).idle).toMatchObject({ animation: key, duration: 1, tracks: 0 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

const plate = new Plate(24, 24);
const hip = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y] });
for (const name of ['r_hip', 'l_hip'] as const) {
  for (const axis of [0, 1] as const) {
    test(`${name} coordinate ${axis} must be finite before reading the frame`, () => {
      const joints = { r_hip: hip(4, 12), l_hip: hip(20, 12) };
      expect(pelvisRegion(plate, joints)).toMatchObject({ c: [12, 12], span: 16, cols: 17 });
      const at = joints[name].at!;
      for (const value of [NaN, Infinity, -Infinity]) {
        at[axis] = value;
        const reading = { kind: 'no hips', why: `${name} is at (${at[0]}, ${at[1]}); the hips need finite pixel coordinates` };
        expect(readPelvis(plate, joints, 'silhouette')).toEqual(reading);
        expect(readPelvis(plate, joints, 'waistband')).toEqual(reading);
        expect(readBelowCover(plate, joints)).toEqual({ reading, detail: null });
      }
    });
  }
}
