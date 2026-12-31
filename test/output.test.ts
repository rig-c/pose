/**
 * rig-c/pose#238: retarget's output a person can read. The CLEAN line counts
 * the stillness hold instead of inlining it; a hinge's wrong-way frames are one
 * line (count, frame range, worst angle, the remedy); `--summary` prints one
 * line per measure; `--verbose` prints what the run printed before #238.
 *
 * The inputs are public: the wave example as it is, and the same pose put
 * through `rig-pose clean` at today's defaults, whose stillness hold writes the
 * per-joint record a long CLEAN line came from.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cleanLine, cleanSummaryLine } from '../src/clean.ts';
import { readPoseSequence } from '../src/pose.ts';
import { bendGroupLine, bendGroups, bendLine, type BendEvent } from '../src/retarget.ts';
import { SLOW, tempDir, linesOf, tagged, longest, heldPose, legsOnRest, run } from './output-fixtures.ts';

describe('the default output on the public example (#238)', () => {
  // Measured on this commit's parent: the wave printed 41 lines, the longest 260 characters (a LAND/JITTER line);
  // re-cleaned with the hold on, 41 lines and a CLEAN line of 3021 characters. After: 41 and 260; 41 and 366.
  // #239 writes the report by default, and its wrote line is one more: re-measured, 42 and 260; 42 and 366.
  // #240 adds two SCALE lines on the wave (the bands beside the factor, the hip's travel; the third, `outside both
  // bands`, does not fire there) and no character: 44 and 260; 44 and 366, measured on #240's head.
  // #241 adds the NOD line (the wave's head chain carries the eye line and keys no nod; the line says why, 161
  // characters): 45 and 260; 45 and 366, measured on #241's head.
  // #216 adds the SEAM line (the wave declares no neighbour pair; the line says so and why, 97 characters):
  // 46 and 260; 46 and 366, measured on #216's head.
  test('the wave as shipped: at most 46 lines, none longer than 260 characters', () => {
    const d = tempDir();
    try {
      const r = run(d);
      expect(r.status).toBe(0);
      expect(linesOf(r.stdout).length).toBeLessThanOrEqual(46);
      expect(longest(r.stdout)).toBeLessThanOrEqual(260);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('the wave re-cleaned with the hold on: at most 46 lines, the CLEAN line counts the holds and is at most 366 characters', () => {
    const d = tempDir();
    try {
      const pose = heldPose(d);
      const r = run(d, { pose });
      expect(r.status).toBe(0);
      expect(linesOf(r.stdout).length).toBeLessThanOrEqual(46);
      expect(longest(r.stdout)).toBeLessThanOrEqual(366);
      const record = readPoseSequence(readFileSync(pose, 'utf8'), pose).cleaned!;
      expect(record.holds!.length).toBeGreaterThan(0);
      expect(tagged(r, 'CLEAN')).toEqual([`CLEAN  ${cleanSummaryLine(record)}`]);
      expect(tagged(r, 'CLEAN')[0]).toContain(`${record.holds!.length} HOLD(s) over ${new Set(record.holds!.map((h) => h.joint)).size} joint(s)`);
      // Control: the full line is the long one, and the summary is not it.
      expect(cleanLine(record).length).toBeGreaterThan(2000);
      expect(cleanSummaryLine(record)).not.toBe(cleanLine(record));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('--verbose prints what the run printed before #238', () => {
  test('the wave as shipped: --verbose and the default are the same bytes (nothing on it collapses)', () => {
    const d = tempDir();
    try {
      // Each run writes the default report (#239); removed between them, so the second's wrote line does not name a replaced one.
      const a = run(d);
      rmSync(join(d, 'out.motion.report.json'));
      const b = run(d, { extra: ['--verbose'] });
      expect(a.status).toBe(0);
      expect(b.stdout).toBe(a.stdout);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('re-cleaned, knees clamped: --verbose is the default with the full CLEAN line and one BEND line per frame, and --report keeps every record that left stdout', () => {
    const d = tempDir();
    try {
      const pose = heldPose(d), map = legsOnRest(d);
      // The default report (#239), read and removed before the verbose run so its wrote line does not name a replaced one.
      const report = join(d, 'out.motion.report.json');
      const def = run(d, { pose, map, extra: ['--bends', 'clamp'] });
      expect(def.status).toBe(0);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { bends: BendEvent[]; cleaned: { holds: unknown[]; unheld: unknown[]; seams: unknown[] } };
      rmSync(report);
      const verbose = run(d, { pose, map, extra: ['--bends', 'clamp', '--verbose'] });
      expect(verbose.status).toBe(0);
      const record = readPoseSequence(readFileSync(pose, 'utf8'), pose).cleaned!;
      // The report's cleaned record is the sequence's, whole: the holds, the joints not held and the seams the CLEAN line now counts.
      // (The report adds each record's times and bones beside it; every field of the record is there.)
      expect(rep.cleaned.holds).toMatchObject(record.holds!);
      expect(rep.cleaned.unheld).toMatchObject(record.unheld!);
      expect(rep.cleaned.seams).toMatchObject(record.seams!);
      // The report's bends are every frame; the verbose BEND lines are those frames as bendLine says them.
      expect(rep.bends.length).toBe(146);
      expect(tagged(verbose, 'BEND')).toEqual(rep.bends.map((e) => `BEND   ${bendLine(e)} — clamped straight`));
      expect(tagged(verbose, 'CLEAN')).toEqual([`CLEAN  ${cleanLine(record)}`]);
      // Substitute exactly those lines in the verbose output and the default comes out, byte for byte.
      const groups = bendGroups(rep.bends);
      const derived: string[] = [];
      let bendsDone = false;
      for (const l of linesOf(verbose.stdout)) {
        if (l.startsWith('  CLEAN  ')) derived.push(`  CLEAN  ${cleanSummaryLine(record)}`);
        else if (l.startsWith('  BEND   ')) {
          if (!bendsDone) for (const g of groups) derived.push(`  BEND   ${bendGroupLine(g, 'clamp')}`);
          bendsDone = true;
        } else derived.push(l);
      }
      expect(derived).toEqual(linesOf(def.stdout));
      // The collapsed lines count what they stand for.
      const counts = tagged(def, 'BEND').map((l) => Number(/, (\d+) frame\(s\) in /.exec(l)![1]));
      expect(counts.reduce((t, n) => t + n, 0)).toBe(rep.bends.length);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('--verbose with --summary is a usage error', () => {
    const d = tempDir();
    try {
      const r = run(d, { extra: ['--verbose', '--summary'] });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('--verbose and --summary are both given');
      expect(existsSync(join(d, 'out.motion.json'))).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
