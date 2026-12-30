import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, ROOT, CLI, MUTANTS, tempDir, cli, seqDoc } from './clean-fixture.ts';
import { travel, HOLD, runClean, DRIFT, ONE_FRAME_PAUSE, SHORT_PAUSE } from './clean-hold-fixture.ts';

afterEach(cleanup);

describe('the stillness hold (#91): a joint that has stopped is written at one position', () => {
  test('a slow drift of the whole figure under the speed limit is NOT held: it leaves its median by more than the reach; control: with a reach of 1 trunk it is', () => {
    const drift = runClean(seqDoc(60, DRIFT), HOLD);
    expect(drift.holds).toEqual([]);
    expect(drift.record.holds).toEqual([]);
    const wide = runClean(seqDoc(60, DRIFT), { speed: 0.015, reach: 1 });
    // Each joint is held over most of the clip (the noise puts a few edge frames' speed over the limit).
    expect(new Set(wide.holds.map((h) => h.joint)).size).toBe(18);
    for (const h of wide.holds) expect(h.seconds).toBeGreaterThan(1);
    // Control on the speed: moving 3 px a frame is never still, whatever the reach.
    expect(runClean(seqDoc(60, travel((i) => 3 * i)), { speed: 0.015, reach: 1 }).holds).toEqual([]);
  });

  test('a one-frame pause is not held, nor a 0.2 s one (under the 0.5 s minimum)', () => {
    // A one-frame stop never passes a 5-frame median speed: the median reads the motion either side.
    expect(runClean(seqDoc(60, ONE_FRAME_PAUSE), HOLD).holds).toEqual([]);
    // The 0.2 s pause (frames 30–35) does pass the speed test on a few frames, and the 0.5 s minimum refuses it.
    expect(runClean(seqDoc(60, SHORT_PAUSE), HOLD).holds).toEqual([]);
  });

  test('mutant: without the 0.5 s minimum the 0.2 s pause is held, and the pause test is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'clean-model.ts');
      const from = 'export const HOLD_MIN_SECONDS = 0.5;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'export const HOLD_MIN_SECONDS = 0;'));
      const dir = tempDir();
      const input = join(dir, 'pose.json');
      const out = join(dir, 'out.json');
      const holdsOf = (cliPath: string): Array<{ joint: string; frames: [number, number] }> => {
        writeFileSync(input, JSON.stringify(seqDoc(60, SHORT_PAUSE)));
        const r = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1'], cliPath);
        expect(r.status).toBe(0);
        return (JSON.parse(readFileSync(out, 'utf8')) as { cleaned: { holds: Array<{ joint: string; frames: [number, number] }> } }).cleaned.holds;
      };
      const mutant = holdsOf(join(d, 'cli.ts'));
      console.log(`  mutant "no 0.5 s minimum": ${mutant.length} joint hold(s) on the 0.2 s pause, e.g. ${mutant.slice(0, 3).map((h) => `${h.joint} ${h.frames.join('–')}`).join(', ') || 'none'}`);
      if (mutant.length === 0) throw new Error('mutant "no 0.5 s minimum" survived: the pause was not held');
      expect(mutant.length).toBeGreaterThan(0);
      // Control: the same input through the real source holds nothing.
      expect(holdsOf(CLI)).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);
});
