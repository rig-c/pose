import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BODY18 } from '../src/joints.ts';
import { cleanLine } from '../src/clean.ts';
import { readPoseSequence, type PoseSequence } from '../src/pose.ts';
import { cleanup, ROOT, CLI, MUTANTS, tempDir, cli, type Wave, seqDoc, atOf } from './clean-fixture.ts';
import { HOLD, runClean, CHOPPED, noise } from './clean-hold-fixture.ts';

/** Per seam, the largest frame-to-frame movement of its joint over the frames of its two holds, px, beside the step between their medians, px. */
const seamSteps = (seq: PoseSequence, holds: ReadonlyArray<{ joint: string; frames: readonly [number, number] }>, seams: ReadonlyArray<{ joint: string; frame: number; gap: number }>): Array<{ moved: number; step: number; gap: number }> => seams.map((s) => {
  const one = holds.find((h) => h.joint === s.joint && h.frames[1] === s.frame - s.gap - 1)!;
  const two = holds.find((h) => h.joint === s.joint && h.frames[0] === s.frame)!;
  const m1 = atOf(seq, one.frames[0], s.joint)!;
  const m2 = atOf(seq, two.frames[1], s.joint)!;
  let moved = 0;
  for (let i = one.frames[0] + 1; i <= two.frames[1]; i++) {
    const p = atOf(seq, i - 1, s.joint)!;
    const q = atOf(seq, i, s.joint)!;
    moved = Math.max(moved, Math.hypot(q[0] - p[0], q[1] - p[1]));
  }
  return { moved, step: Math.hypot(m2[0] - m1[0], m2[1] - m1[1]), gap: s.gap };
});
/** As `travel`, with a quieter noise (under 0.25 px a coordinate), so a 2.5 px step stays over the 1.5 px speed limit on every joint. */
const quiet = (path: (i: number) => number): Wave => (k, i) => {
  const e = noise(k, i);
  return [path(i) + 0.625 * e[0], 0.625 * e[1]];
};
/** Still, then three 2.5 px steps (frames 28, 30, 32: over the speed limit) with stops between, then still: only frame 30's 5-frame median speed fails — a 1-frame gap between two holds. */
const GAP1 = quiet((i) => 2.5 * (i < 28 ? 0 : i < 30 ? 1 : i < 32 ? 2 : 3));
/** Still, then three 2.5 px steps on frames 29, 30, 31, then still: frames 29–31 fail the speed — a 3-frame gap. */
const GAP3 = quiet((i) => 2.5 * (i < 29 ? 0 : i < 32 ? i - 28 : 3));

afterEach(cleanup);

describe('the stillness hold (#91): a joint that has stopped is written at one position', () => {
  test('a slow drift chopped into back-to-back holds: each seam is recorded and cross-faded, and no frame inside the holds moves more than a sixth of a step', () => {
    const r = runClean(seqDoc(60, CHOPPED), HOLD);
    expect(r.seams.length).toBeGreaterThan(0);
    expect(r.record.seams).toEqual(r.seams);
    const worst = seamSteps(r.seq, r.holds, r.seams);
    for (const w of worst) expect(w.moved).toBeLessThanOrEqual(w.step / 6 + 1e-9);
    // The cross-fade's frames: the 6 centred on the seam take 1/12, 3/12, … 11/12 of the way.
    const s0 = r.seams[0]!;
    const one = r.holds.find((h) => h.joint === s0.joint && h.frames[1] === s0.frame - 1)!;
    const two = r.holds.find((h) => h.joint === s0.joint && h.frames[0] === s0.frame)!;
    const m1 = atOf(r.seq, one.frames[0], s0.joint)!;
    const m2 = atOf(r.seq, two.frames[1], s0.joint)!;
    for (let j = 0; j < 6; j++) {
      const now = atOf(r.seq, s0.frame - 3 + j, s0.joint)!;
      const w = (2 * j + 1) / 12;
      expect(now[0]).toBeCloseTo(m1[0] + w * (m2[0] - m1[0]), 9);
    }
    expect(cleanLine(r.record)).toContain(`seams cross-faded: ${r.seams[0]!.joint} ${r.seams[0]!.frame} (step `);
  });

  test('a 1-frame and a 3-frame gap between two holds are two holds meeting: each is a seam with its gap, cross-faded over 6 + gap frames, no frame moving more than 1/(6 + gap) of the step', () => {
    for (const [doc, gap] of [[GAP1, 1], [GAP3, 3]] as const) {
      const r = runClean(seqDoc(60, doc), HOLD);
      expect(r.seams.length).toBe(18);
      for (const s of r.seams) expect(s.gap).toBe(gap);
      for (const s of r.seams) expect(s.frame).toBe(gap === 1 ? 31 : 32);
      for (const w of seamSteps(r.seq, r.holds, r.seams)) expect(w.moved).toBeLessThanOrEqual(w.step / (6 + gap) + 1e-9);
      // The cross-fade's frames: 6 + gap, symmetric about the gap's centre, (2j + 1)/(2(6 + gap)) of the way.
      const s0 = r.seams[0]!;
      const one = r.holds.find((h) => h.joint === s0.joint && h.frames[1] === s0.frame - gap - 1)!;
      const two = r.holds.find((h) => h.joint === s0.joint && h.frames[0] === s0.frame)!;
      const m1 = atOf(r.seq, one.frames[0], s0.joint)!;
      const m2 = atOf(r.seq, two.frames[1], s0.joint)!;
      for (let j = 0; j < 6 + gap; j++) {
        const now = atOf(r.seq, one.frames[1] - 2 + j, s0.joint)!;
        const w = (2 * j + 1) / (2 * (6 + gap));
        expect(now[0]).toBeCloseTo(m1[0] + w * (m2[0] - m1[0]), 9);
        expect(now[1]).toBeCloseTo(m1[1] + w * (m2[1] - m1[1]), 9);
      }
      expect(cleanLine(r.record)).toContain(`(step ${s0.step.toFixed(4)}, gap ${gap})`);
      expect(cleanLine(r.record)).toMatch(/; jitter after [^;]* px\/f² \(ramp\)/);
    }
  });

  test('mutant: without the gap rule a 1-frame and a 3-frame gap step, and the gap test is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'clean-holds.ts');
      const from = 'if (gap < 0 || gap >= HOLD_BLEND) continue;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'if (gap !== 0) continue;'));
      const dir = tempDir();
      const input = join(dir, 'pose.json');
      const out = join(dir, 'out.json');
      // The largest frame-to-frame movement of any joint from its first hold's start to its second hold's end, as a share of the step between their medians.
      const worstShare = (cliPath: string, doc: Wave): number => {
        writeFileSync(input, JSON.stringify(seqDoc(60, doc)));
        const ran = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1'], cliPath);
        expect(ran.status).toBe(0);
        const seq = readPoseSequence(readFileSync(out, 'utf8'), out);
        let worst = 0;
        for (const name of BODY18) {
          const hs = seq.cleaned!.holds!.filter((h) => h.joint === name);
          if (hs.length < 2) continue;
          const m1 = atOf(seq, hs[0]!.frames[0], name)!;
          const m2 = atOf(seq, hs[1]!.frames[1], name)!;
          const step = Math.hypot(m2[0] - m1[0], m2[1] - m1[1]);
          for (let i = hs[0]!.frames[0] + 1; i <= hs[1]!.frames[1]; i++) {
            const p = atOf(seq, i - 1, name)!;
            const q = atOf(seq, i, name)!;
            worst = Math.max(worst, Math.hypot(q[0] - p[0], q[1] - p[1]) / step);
          }
        }
        return worst;
      };
      const mutant = [worstShare(join(d, 'cli.ts'), GAP1), worstShare(join(d, 'cli.ts'), GAP3)];
      console.log(`  mutant "no gap rule": the largest frame-to-frame move is ${mutant.map((x) => x.toFixed(3)).join(' (1-frame gap) and ')} (3-frame gap) of the step`);
      if (!(mutant[0]! > 1 / 6 + 0.01 && mutant[1]! > 1 / 6 + 0.01)) throw new Error('mutant "no gap rule" survived: the gaps did not step');
      expect(mutant[0]!).toBeGreaterThan(1 / 6 + 0.01);
      expect(mutant[1]!).toBeGreaterThan(1 / 6 + 0.01);
      // Control: the real source; the writer's 0.01 px rounding is the slack.
      expect(worstShare(CLI, GAP1)).toBeLessThan(1 / 7 + 0.01);
      expect(worstShare(CLI, GAP3)).toBeLessThan(1 / 9 + 0.01);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);

  test('mutant: without the cross-fade a seam steps in one frame, and the seam test is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'clean-holds.ts');
      const from = 'out[i] = [one.at[0] + w * (two.at[0] - one.at[0]), one.at[1] + w * (two.at[1] - one.at[1])];';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'void w;'));
      const dir = tempDir();
      const input = join(dir, 'pose.json');
      const out = join(dir, 'out.json');
      const stepsOf = (cliPath: string) => {
        writeFileSync(input, JSON.stringify(seqDoc(60, CHOPPED)));
        const ran = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1'], cliPath);
        expect(ran.status).toBe(0);
        const seq = readPoseSequence(readFileSync(out, 'utf8'), out);
        const holds = seq.cleaned!.holds!;
        return seamSteps(seq, holds, seq.cleaned!.seams!);
      };
      // The writer rounds to 0.01 px, so the bar here carries 0.02 px of slack.
      const over = (ws: Array<{ moved: number; step: number }>) => ws.filter((w) => w.moved > w.step / 6 + 0.02);
      const mutant = stepsOf(join(d, 'cli.ts'));
      console.log(`  mutant "no cross-fade": ${over(mutant).length} of ${mutant.length} seam(s) step by more than a sixth, the largest ${Math.max(...mutant.map((w) => w.moved / w.step)).toFixed(3)} of the step in one frame`);
      if (over(mutant).length === 0) throw new Error('mutant "no cross-fade" survived: no seam stepped');
      expect(over(mutant).length).toBeGreaterThan(0);
      // Control: the real source.
      expect(over(stepsOf(CLI))).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);
});
