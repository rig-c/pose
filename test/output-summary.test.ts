import { describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { stanceLines, summaryLines } from '../src/run.ts';
import type { Stance } from '../src/legs.ts';
import { SLOW, tempDir, linesOf, tagged, run } from './output-fixtures.ts';

describe('--summary: one line per measure, from the records the full lines print (#238)', () => {
  const num = (re: RegExp, s: string): number => Number(re.exec(s)![1]);

  test('the wave, feet planted with a stance: GATE, FEET, LIFT, JITTER and LAND agree with the full lines', () => {
    const d = tempDir();
    try {
      const extra = ['--plant-feet', '--stance', '0.07'];
      const full = run(d, { extra });
      const sum = run(d, { extra: [...extra, '--summary'] });
      expect(full.status).toBe(0);
      expect(sum.status).toBe(0);
      const out = linesOf(sum.stdout);
      // The run line, the five measures, the wrote lines (the report's, #239, and the motion's).
      expect(out).toHaveLength(8);
      expect(out[0]).toBe(linesOf(full.stdout)[0]);
      expect(out.slice(1, 6).map((l) => l.trim().split(/\s+/)[0])).toEqual(['GATE', 'FEET', 'LIFT', 'JITTER', 'LAND']);
      expect(out[6]!.trim()).toStartWith('wrote ');
      expect(out[6]).toContain("the run's report (rig-pose-report/1)");
      expect(out[7]).toBe(linesOf(full.stdout).at(-1)!);
      expect(tagged(sum, 'GATE')).toEqual(tagged(full, 'GATE'));
      // FEET: the posed build's two lines' figures.
      const posed = tagged(full, 'FEET').filter((l) => l.includes('the posed build') || l.includes('the supporting ankle over each support span'));
      expect(posed).toHaveLength(2);
      const feet = tagged(sum, 'FEET')[0]!;
      expect(feet).toContain(/lowest ankle's vertical range ([^(]+) \(/.exec(posed[0]!)![1]!.trim());
      expect(feet).toContain(posed[1]!.replace(/^FEET {3}the supporting ankle over each support span: /, ''));
      // LIFT: the STANCE runs, counted.
      const stance = tagged(full, 'STANCE');
      expect(num(/planted both (\d+) run/, tagged(sum, 'LIFT')[0]!)).toBe(stance.filter((l) => l.startsWith('STANCE planted both:')).length);
      expect(num(/lifted (\d+) run/, tagged(sum, 'LIFT')[0]!)).toBe(stance.filter((l) => l.startsWith('STANCE lifted:')).length);
      // JITTER: the worst ratio over the JITTER lines.
      const ratios = tagged(full, 'JITTER').map((l) => /\(([\d.]+)×\)/.exec(l)).filter((x) => x !== null).map((x) => Number(x[1]));
      expect(num(/worst ([\d.]+)×/, tagged(sum, 'JITTER')[0]!)).toBe(Math.max(...ratios));
      expect(num(/^JITTER (\d+) bone/, tagged(sum, 'JITTER')[0]!)).toBe(tagged(full, 'JITTER').length);
      // LAND: the count, and each kind's worst over the LAND lines.
      const land = tagged(full, 'LAND');
      const s = tagged(sum, 'LAND')[0]!;
      expect(num(/^LAND {3}(\d+) landed/, s)).toBe(land.length);
      const worstOf = (what: string) => Math.max(...land.filter((l) => l.includes(`" ${what} — `)).map((l) => num(/worst \|reached − asked\| ([\d.e+-]+)/, l)));
      expect(num(/aim \d+, worst ([\d.e+-]+)°/, s)).toBe(worstOf('aim'));
      expect(num(/origin \d+, worst ([\d.e+-]+) units/, s)).toBe(worstOf('origin'));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('LIFT counts the same runs the STANCE lines print, lifted ones included', () => {
    const run0 = (state: 'both' | 'lifted' | 'below', frames: [number, number], maxHeight: number, absorbed = false) => ({ state, side: 'l' as const, frames, maxHeight, k: state === 'both' ? { min: 1, max: 1.01 } : null, ...(state === 'below' ? { maxDepth: 0.2 } : {}), ...(absorbed ? { absorbed: true as const } : {}) });
    const st: Stance = { tolerance: 0.07, release: 0.5, minSeconds: 0.1, bounds: [0.92, 1.08], runs: [run0('both', [0, 9], 0.01), run0('lifted', [10, 19], 0.31), run0('lifted', [12, 13], 0.02, true), run0('both', [20, 29], 0.02), run0('lifted', [30, 34], 0.12)], over: [], stretch: [] };
    const times = Array.from({ length: 35 }, (_, i) => i / 24);
    const lines = stanceLines(st, times);
    const lift = summaryLines({ gate: 'g', feet: null, stance: st, jitter: [], landings: [], times }).find((l) => l.startsWith('LIFT'))!;
    expect(num(/lifted (\d+) run/, lift)).toBe(lines.filter((l) => l.startsWith('lifted:')).length);
    expect(num(/planted both (\d+) run/, lift)).toBe(lines.filter((l) => l.startsWith('planted both:')).length);
    expect(num(/lifted \d+ run\(s\), (\d+) frame/, lift)).toBe(15);
    expect(lift).toContain('highest 0.3100 leg lengths (l 10–19)');
  });
});
