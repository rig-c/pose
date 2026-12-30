import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BODY18 } from '../src/joints.ts';
import { cleanLine } from '../src/clean.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { cleanup, ROOT, CLI, MUTANTS, tempDir, cli, type Wave, seqDoc, atOf } from './clean-fixture.ts';
import { travel, HOLD, runClean, R_WRIST, spansOf } from './clean-hold-fixture.ts';

afterEach(cleanup);

describe('the stillness hold (#91): a joint that has stopped is written at one position', () => {
  /** Still over 24 frames (0.8 s at 30 fps), except r_wrist steps +6 px on `len` interior frames starting at frame 9 (9 frames before, 15 − len after: neither side ≥ 0.5 s alone). */
  const withExcursion = (len: number): Wave => travel(() => 0, (k, i) => (k === R_WRIST && i >= 9 && i < 9 + len ? 6 : 0));

  test('short excursion (#108): a still joint with a 6-frame excursion stays held around it and keeps the dip; a 7-frame excursion releases it', () => {
    const six = runClean(seqDoc(24, withExcursion(6)), HOLD);
    const wrist6 = six.holds.find((h) => h.joint === 'r_wrist');
    expect(wrist6).toBeDefined();
    expect(wrist6!.frames).toEqual([0, 23]);
    expect(wrist6!.excursion).toEqual([9, 14]);
    expect(six.unheld).toEqual([]);
    expect(six.record.holds!.find((h) => h.joint === 'r_wrist')!.excursion).toEqual([9, 14]);
    // Outside the excursion (frames 0–8 and 15–23) the joint is held at its span median; inside (9–14) the excursion is kept, blended from either held side.
    const heldAt = atOf(six.seq, 0, 'r_wrist')!;
    for (let i = 0; i <= 8; i++) expect(atOf(six.seq, i, 'r_wrist')).toEqual(heldAt);
    for (let i = 15; i <= 23; i++) expect(atOf(six.seq, i, 'r_wrist')).toEqual(heldAt);
    const dipPeak = Math.max(...Array.from({ length: 6 }, (_, u) => atOf(six.seq, 9 + u, 'r_wrist')![0] - heldAt[0]));
    expect(dipPeak).toBeGreaterThan(1.5);
    expect(cleanLine(six.record)).toContain('r_wrist 0–23 (excursion 9–14 kept)');
    expect(writePoseSequence(readPoseSequence(writePoseSequence(six.seq), 'mem'))).toBe(writePoseSequence(six.seq));

    // Control: a 7-frame excursion (frames 9–15) exceeds HOLD_EXCURSION (6) and releases the joint.
    const seven = runClean(seqDoc(24, withExcursion(7)), HOLD);
    expect(seven.holds.find((h) => h.joint === 'r_wrist')).toBeUndefined();
    expect(seven.unheld.map((u) => [u.joint, u.frames, u.test])).toEqual([['r_wrist', [0, 23], 'reach']]);
  });

  test('mutant (#108): without the excursion rule a 6-frame excursion releases the joint, and the excursion test is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'clean-model.ts');
      const from = 'export const HOLD_EXCURSION = 6;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'export const HOLD_EXCURSION = 0;'));
      const dir = tempDir();
      const input = join(dir, 'pose.json');
      const out = join(dir, 'out.json');
      const wristHoldOf = (cliPath: string) => {
        writeFileSync(input, JSON.stringify(seqDoc(24, withExcursion(6))));
        const ran = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1'], cliPath);
        expect(ran.status).toBe(0);
        const seq = readPoseSequence(readFileSync(out, 'utf8'), out);
        return seq.cleaned!.holds!.find((h) => h.joint === 'r_wrist') ?? null;
      };
      const mutant = wristHoldOf(join(d, 'cli.ts'));
      console.log(`  mutant "no excursion rule": r_wrist hold on 6-frame excursion is ${JSON.stringify(mutant)}`);
      if (mutant !== null) throw new Error('mutant "no excursion rule" survived: r_wrist stayed held on the 6-frame excursion');
      expect(mutant).toBeNull();
      // Control: the real source keeps r_wrist held around the 6-frame excursion.
      expect(wristHoldOf(CLI)?.excursion).toEqual([9, 14]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);

  const FACE_JOINTS = ['nose', 'r_eye', 'l_eye', 'r_ear', 'l_ear'] as const;
  const L_EYE = BODY18.indexOf('l_eye');
  /** As STOPS (still from frame 20 on), except l_eye drifts 0.7 px/frame after frame 20 (or after frame 40 when `late` is true). */
  const EYE_DRIFTS = travel((i) => 3 * Math.min(i, 20), (k, i) => (k === L_EYE ? 0.7 * Math.max(0, i - 20) : 0));
  const EYE_DRIFTS_LATE = travel((i) => 3 * Math.min(i, 20), (k, i) => (k === L_EYE ? 0.7 * Math.max(0, i - 40) : 0));

  test('face group (#109): a face with one eye still and one drifting is held whole (over the span where all five pass) or not at all', () => {
    // l_eye drifts over the whole still span (21–59): none of the five face joints is held, while every non-face joint is held on 21–59.
    const noneFace = runClean(seqDoc(60, EYE_DRIFTS), HOLD);
    const spansNone = spansOf(noneFace);
    for (const f of FACE_JOINTS) expect(spansNone[f]).toBeUndefined();
    for (const name of BODY18) if (!FACE_JOINTS.includes(name as typeof FACE_JOINTS[number])) expect(spansNone[name]).toEqual([[21, 59]]);

    // l_eye stays still through frame 40 and then drifts: all five face joints are held together over the shared span where all five pass, and released together after.
    const sharedFace = runClean(seqDoc(60, EYE_DRIFTS_LATE), HOLD);
    const spansShared = spansOf(sharedFace);
    const noseSpan = spansShared.nose;
    expect(noseSpan).toBeDefined();
    expect(noseSpan!).toHaveLength(1);
    for (const f of FACE_JOINTS) expect(spansShared[f]).toEqual(noseSpan!);
    for (const name of BODY18) if (!FACE_JOINTS.includes(name as typeof FACE_JOINTS[number])) expect(spansShared[name]).toEqual([[21, 59]]);
  });

  test('mutant (#109): without the face group rule one eye is held while the other drifts, and the face group test is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'clean-holds.ts');
      const from = 'const group: readonly Body18[] = FACE.includes(name) ? FACE : [name];';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const group: readonly Body18[] = [name];'));
      const dir = tempDir();
      const input = join(dir, 'pose.json');
      const out = join(dir, 'out.json');
      const faceHoldsOf = (cliPath: string) => {
        writeFileSync(input, JSON.stringify(seqDoc(60, EYE_DRIFTS)));
        const ran = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1'], cliPath);
        expect(ran.status).toBe(0);
        const seq = readPoseSequence(readFileSync(out, 'utf8'), out);
        return seq.cleaned!.holds!.filter((h) => (FACE_JOINTS as readonly string[]).includes(h.joint));
      };
      const mutant = faceHoldsOf(join(d, 'cli.ts'));
      console.log(`  mutant "piecewise face hold": held ${mutant.length} face joint(s) while l_eye drifted: ${mutant.map((h) => `${h.joint} ${h.frames.join('–')}`).join(', ')}`);
      if (mutant.length === 0) throw new Error('mutant "piecewise face hold" survived: no face joint was held');
      expect(mutant.map((h) => h.joint)).toContain('r_eye');
      expect(mutant.map((h) => h.joint)).not.toContain('l_eye');
      // Control: the real source holds none of the face joints when l_eye drifts.
      expect(faceHoldsOf(CLI)).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);
});
