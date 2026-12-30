import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { bandTilt, drawFrame, PALETTE_STEP, pelvisTilt, tiltedCycle, variantCycle, writePelvisFixture } from '../examples/walk/make-pelvis.ts';
import { readPelvis, readPelvisKeys } from '../src/pelvis.ts';
import { readPoseSequence } from '../src/pose.ts';
import { made, tempDir } from './pelvis-pipeline-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the readers, frame by frame', () => {
  test('silhouette reads the drawn pelvis line on every frame of the drawn walk, within 1.5° of it', () => {
    const cycle = tiltedCycle();
    const seq = readPoseSequence(JSON.stringify((() => {
      const d = tempDir();
      return JSON.parse(readFileSync(writePelvisFixture(d, 'drawn').pose, 'utf8')) as unknown;
    })()), 'fixture');
    const errs = cycle.map((f, i) => {
      const r = readPelvis(drawFrame(f, 'drawn'), seq.frames[i]!.people[0]!.joints, 'silhouette');
      if (!('tilt' in r)) throw new Error(`frame ${i} declined: ${r.why}`);
      return Math.abs(r.tilt - pelvisTilt(f.phi));
    });
    expect(Math.max(...errs)).toBeLessThan(1.5);
  });

  test('waistband reads the band edge on the covered walk, and declines a frame with no garment (the drawn walk) by name', () => {
    const cycle = tiltedCycle();
    const d = tempDir();
    const seq = readPoseSequence(readFileSync(writePelvisFixture(d, 'covered').pose, 'utf8'), 'fixture');
    const errs = cycle.map((f, i) => {
      const r = readPelvis(drawFrame(f, 'covered'), seq.frames[i]!.people[0]!.joints, 'waistband');
      if (!('tilt' in r)) throw new Error(`frame ${i} declined: ${r.why}`);
      return Math.abs(r.tilt - bandTilt(f.phi));
    });
    expect(Math.max(...errs)).toBeLessThan(1.5);
    const none = readPelvis(drawFrame(cycle[0]!, 'drawn'), seq.frames[0]!.people[0]!.joints, 'waistband');
    expect('kind' in none && none.kind).toBe('no garment over the hips');
  });

  test('planted: the masked pelvis is declined by both readers, never guessed', () => {
    const cycle = tiltedCycle();
    const d = tempDir();
    const seq = readPoseSequence(readFileSync(writePelvisFixture(d, 'masked').pose, 'utf8'), 'fixture');
    for (const mode of ['silhouette', 'waistband'] as const) {
      cycle.forEach((f, i) => expect('why' in readPelvis(drawFrame(f, 'masked'), seq.frames[i]!.people[0]!.joints, mode)).toBe(true));
    }
  });

  test('rig-c/pose#293: on the 216-colour dithered band, and with the hips on its edge, waistband reads every frame within 1.5° of the band', () => {
    for (const v of ['dithered', 'dithered-edge'] as const) {
      const cycle = variantCycle(v);
      const seq = readPoseSequence(readFileSync(writePelvisFixture(tempDir(), v).pose, 'utf8'), 'fixture');
      const errs = cycle.map((f, i) => {
        const plate = drawFrame(f, v);
        // The fixture is paletted: every channel a multiple of the palette's step.
        if (i === 0) expect(plate.data.every((x, k) => k % 4 === 3 || x % PALETTE_STEP === 0)).toBe(true);
        const r = readPelvis(plate, seq.frames[i]!.people[0]!.joints, 'waistband');
        if (!('tilt' in r)) throw new Error(`${v} frame ${i} declined: ${r.why}`);
        expect(r.mean).toBe(true);
        expect(r.below !== undefined).toBe(v === 'dithered-edge');
        return Math.abs(r.tilt - bandTilt(f.phi));
      });
      expect(Math.max(...errs)).toBeLessThan(1.5);
    }
  });

  test('the hand keys: linear between keys the short way round, held outside; malformed keys refused by name', () => {
    const doc = (keys: unknown) => JSON.stringify({ spec: 'rig-pose-pelvis-keys/1', keys });
    expect(readPelvisKeys(doc([{ frame: 2, deg: 10 }, { frame: 6, deg: -10 }]), 'k.json', 8)).toEqual([10, 10, 10, 5, 0, -5, -10, -10]);
    expect(readPelvisKeys(doc([{ frame: 0, deg: 170 }, { frame: 2, deg: -170 }]), 'k.json', 3)).toEqual([170, 180, -170]);
    let err = '';
    try {
      readPelvisKeys(doc([{ frame: 3, deg: 1 }, { frame: 3, deg: 2 }, { frame: 9, deg: 0 }, { frame: 1, deg: 400 }]), 'k.json', 8);
    } catch (e) {
      err = (e as Error).message;
    }
    expect(err.split('\n')).toEqual([
      'PELVIS_KEYS: k.json keys[1] "frame" is 3, not after the key before it (3); frames strictly increase',
      'PELVIS_KEYS: k.json keys[2] "frame" is number 9; it must be a frame index in [0, 7]',
      'PELVIS_KEYS: k.json keys[3] "deg" is number 400; it must be Spine degrees in (-180, 180] (r_hip → l_hip, counter-clockwise, y up)',
    ]);
  });
});
