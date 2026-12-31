import { describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bendGroupLine, bendGroups, type BendEvent } from '../src/retarget.ts';
import { ROOT, CLI, MUTANTS, SLOW, tempDir, fails, heldPose, legsOnRest, straightKnee, run } from './output-fixtures.ts';

/** What a bend refusal must name (#238): docs/REFERENCE.md's remedy for front-facing material, on the chain refused. */
const namesFree = (line: string, chain: string): boolean => line.includes(`state "bend": "free" on chain "${chain}"`) && line.includes('seen from the front');

describe('a refusal on every frame collapses to one line per hinge, and still refuses (#238)', () => {
  test('POSE_BEND_ONE_WAY: each line\'s count is the number of per-frame refusals --verbose prints for that hinge; exit 1, nothing written', () => {
    const d = tempDir();
    try {
      const pose = heldPose(d), map = legsOnRest(d);
      const def = run(d, { pose, map });
      expect(def.status).toBe(1);
      expect(existsSync(join(d, 'out.motion.json'))).toBe(false);
      const verbose = run(d, { pose, map, extra: ['--verbose'] });
      expect(verbose.status).toBe(1);
      expect(existsSync(join(d, 'out.motion.json'))).toBe(false);
      const collapsed = fails(def);
      expect(collapsed).toHaveLength(2);
      expect(def.stderr).toContain('rig-pose retarget: 2 problem(s) — nothing written');
      const perFrame = fails(verbose).filter((l) => / hinge \w+, frame \d+ \(/.test(l));
      expect(perFrame).toHaveLength(146);
      for (const line of collapsed) {
        const [, chain, joint, n] = /chain "(\w+)" hinge (\w+), (\d+) frame\(s\) in /.exec(line)!;
        expect(Number(n)).toBe(perFrame.filter((l) => l.includes(`chain "${chain}" hinge ${joint}, frame `)).length);
        // The collapsed line is in the verbose output too, after its frames.
        expect(fails(verbose)).toContain(line);
        expect(namesFree(line, chain!)).toBe(true);
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('bendGroups: the worst is the frame furthest on the wrong side, the runs count the gaps', () => {
    const e = (frame: number, angle: number): BendEvent => ({ chain: 'arm_r', joint: 'r_elbow', frame, t: frame / 24, angle, side: 1, rest: 20 });
    const [g, ...rest] = bendGroups([e(3, -2), e(4, -9), e(5, -1), e(9, -4)]);
    expect(rest).toEqual([]);
    expect(g!.events).toHaveLength(4);
    expect(g!.worst.frame).toBe(4);
    expect(g!.runs).toBe(2);
    expect(bendGroupLine(g!, 'refuse')).toContain('4 frame(s) in 2 run(s), frames 3–9 (t=0.125–0.375s) — worst inner angle -9.0° at frame 4');
  });
});

describe('both bend refusals name "bend": "free" and when it is right (#238)', () => {
  test('POSE_BEND_ONE_WAY and MAP_BEND_SIDE each name the remedy on their chain', () => {
    const d = tempDir();
    try {
      const one = run(d, { map: legsOnRest(d) });
      expect(one.status).toBe(1);
      expect(fails(one).filter((l) => l.includes('POSE_BEND_ONE_WAY')).every((l) => namesFree(l, /chain "(\w+)"/.exec(l)![1]!))).toBe(true);
      const side = run(d, { rig: straightKnee(d), map: legsOnRest(d) });
      expect(side.status).toBe(1);
      const sideLines = fails(side).filter((l) => l.includes('MAP_BEND_SIDE'));
      expect(sideLines).toHaveLength(1);
      expect(namesFree(sideLines[0]!, 'leg_r')).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('mutant: the remedy removed from the source, both checks go red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const m = mkdtempSync(join(MUTANTS, 'm238-'));
    const d = tempDir();
    try {
      cpSync(join(ROOT, 'src'), join(m, 'src'), { recursive: true });
      cpSync(CLI, join(m, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(m, 'package.json'));
      const path = join(m, 'src', 'retarget-targets.ts');
      const src = readFileSync(path, 'utf8');
      const from = 'state "bend": "free" on chain "${chain}"; ';
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(path, src.replace(from, ''));
      const one = run(d, { map: legsOnRest(d) }, join(m, 'cli.ts'));
      const side = run(d, { rig: straightKnee(d), map: legsOnRest(d) }, join(m, 'cli.ts'));
      expect(one.status).toBe(1);
      expect(side.status).toBe(1);
      const lines = [...fails(one), ...fails(side)].filter((l) => /POSE_BEND_ONE_WAY|MAP_BEND_SIDE/.test(l));
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.some((l) => namesFree(l, /chain "(\w+)"/.exec(l)![1]!))).toBe(false);
      console.log(`  mutant "no bend remedy": ${lines.length} bend refusal(s), none naming "bend": "free"`);
    } finally {
      rmSync(m, { recursive: true, force: true });
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
