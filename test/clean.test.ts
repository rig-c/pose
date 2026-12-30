import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BODY18 } from '../src/joints.ts';
import { clean, cleanLine } from '../src/clean.ts';
import { cleanup, ROOT, MUTANTS, tempDir, cli, linesOf, type Wave, SMOOTH, type JointDoc, seqDoc, seqOf, atOf, PLANTED, plant } from './clean-fixture.ts';

afterEach(cleanup);

describe('spikes: a joint more than 0.2 trunk lengths from its 5-frame median takes the median', () => {
  test('every planted spike is found and named; every other joint is bit-identical (pure)', () => {
    const doc = seqDoc(32, SMOOTH, plant);
    const input = seqOf(doc);
    const c = clean(input, { loop: false, legs: 1, rest: 1 }, undefined, 'mem');
    expect(c.trunk.length).toBeCloseTo(100, 9);
    expect(c.record.spikes.found as Array<{ frame: number; joint: string }>).toEqual(PLANTED.map(([frame, joint]) => ({ frame, joint })).sort((a, b) => a.frame - b.frame));
    const planted = new Set(PLANTED.map(([f, n]) => `${f}:${n}`));
    let same = 0;
    for (let i = 0; i < 32; i++) {
      for (const name of BODY18) {
        const was = atOf(input, i, name)!;
        const now = atOf(c.seq, i, name)!;
        if (planted.has(`${i}:${name}`)) {
          // The median of the clean neighbours: back within a few px of the smooth path.
          const smooth = (seqDoc(32).frames as Array<{ people: Array<{ joints: Record<string, JointDoc> }> }>)[i]!.people[0]!.joints[name]!.at!;
          expect(Math.hypot(now[0] - smooth[0], now[1] - smooth[1])).toBeLessThan(5);
        } else {
          expect(now[0]).toBe(was[0]);
          expect(now[1]).toBe(was[1]);
          same++;
        }
      }
    }
    expect(same).toBe(32 * 18 - PLANTED.length);
  });

  test('a sequence with no spike reports 0, and windows of 1 return it bit-identical', () => {
    const input = seqOf(seqDoc(32));
    const c = clean(input, { loop: false, legs: 1, rest: 1 }, undefined, 'mem');
    expect(c.record.spikes).toEqual({ found: [], untested: [0, 1, 30, 31] });
    expect(c.occluded).toEqual([]);
    for (let i = 0; i < 32; i++) for (const name of BODY18) expect(atOf(c.seq, i, name)).toEqual(atOf(input, i, name)!);
    expect(c.record.jitter.after).toBe(c.record.jitter.before);
  });

  test('the command line names each spike by frame and joint, and records them in "cleaned"', () => {
    const dir = tempDir();
    const input = join(dir, 'pose.json');
    const out = join(dir, 'pose.clean.json');
    writeFileSync(input, JSON.stringify(seqDoc(32, SMOOTH, plant)));
    const r = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'TRUNK')).toEqual(['TRUNK  neck → mid_hip: median 100.00 px over 32 frame(s); a spike is > 20.00 px (0.2 trunk) from its 5-frame median']);
    const spikes = linesOf(r, 'SPIKE');
    expect(spikes).toHaveLength(PLANTED.length);
    expect(spikes[1]).toStartWith('SPIKE  joint "l_ankle" frame 11 (t=0.367s): ');
    expect(spikes[1]).toEndWith('px from its 5-frame median, over 20.00 — took the median');
    expect(linesOf(r, 'SPIKES')).toEqual([`SPIKES ${PLANTED.length} replaced; frames 0, 1, 30, 31 untested (a clip end cuts the 5-frame window)`]);
    expect(linesOf(r, 'SMOOTH')).toEqual(['SMOOTH quadratic Savitzky–Golay per joint: legs (r_hip, r_knee, r_ankle, l_hip, l_knee, l_ankle) over 1 frame (none), the rest over 1 frame (none); the window cut at the ends']);
    expect(linesOf(r, 'CLEAN')[0]).toStartWith('CLEAN  rig-pose-clean/1: legs 1, rest 1 — no smoothing, no loop; 5 spike(s) replaced (frame 4 r_wrist, frame 11 l_ankle, frame 12 l_ankle, frame 20 nose, frame 27 r_knee), frames 0, 1, 30, 31 untested (a clip end cuts the 5-frame window); jitter');
    const doc = JSON.parse(readFileSync(out, 'utf8')) as { cleaned: { spec: string; params: unknown; spikes: unknown } };
    expect(doc.cleaned.spec).toBe('rig-pose-clean/1');
    expect(doc.cleaned.params).toEqual({ loop: false, legs: 1, rest: 1, hold: { speed: 0.015, reach: 0.03, minSeconds: 0.5, blend: 6 } });
    expect(doc.cleaned.spikes).toEqual({
      found: [{ frame: 4, joint: 'r_wrist' }, { frame: 11, joint: 'l_ankle' }, { frame: 12, joint: 'l_ankle' }, { frame: 20, joint: 'nose' }, { frame: 27, joint: 'r_knee' }],
      untested: [0, 1, 30, 31],
    });
    // Determinism: the same input writes the same bytes.
    const first = readFileSync(out);
    rmSync(out);
    expect(cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1']).status).toBe(0);
    expect(readFileSync(out).equals(first)).toBe(true);
  });
});

describe('the edge: a frame whose 5-frame window a clip end cuts is not tested, and is named', () => {
  /** A wrist sweeping 25 px a frame — over the 20 px limit from a neighbour's value, never a spike. */
  const FAST: Wave = (k, i) => (k === 4 ? [25 * i, 0] : SMOOTH(k, i));

  test('a joint moving steadily through the first and last frames is not a spike; the four edge frames are recorded untested', () => {
    const c = clean(seqOf(seqDoc(16, FAST)), { loop: false, legs: 1, rest: 1 }, undefined, 'mem');
    expect(c.record.spikes).toEqual({ found: [], untested: [0, 1, 14, 15] });
  });

  test('control: the same sweep with the edge guard removed (a mutant) is flagged at both ends — the flaw the guard is for', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'clean-filters.ts');
      const from = 'return loop ? n >= size : i - h >= 0 && i + h < n;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'return loop ? n >= size : n >= 0 && h >= 0;'));
      const dir = tempDir();
      const input = join(dir, 'pose.json');
      const out = join(dir, 'out.json');
      writeFileSync(input, JSON.stringify(seqDoc(16, FAST)));
      const r = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1'], join(d, 'cli.ts'));
      expect(r.status).toBe(0);
      const found = (JSON.parse(readFileSync(out, 'utf8')) as { cleaned: { spikes: { found: Array<{ frame: number; joint: string }> } } }).cleaned.spikes.found;
      expect(found).toEqual([{ frame: 0, joint: 'r_wrist' }, { frame: 15, joint: 'r_wrist' }]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);

  test('a spike planted on an untested frame stays, named as untested on the SPIKES line; one frame in is found', () => {
    const dir = tempDir();
    const input = join(dir, 'pose.json');
    const out = join(dir, 'out.json');
    writeFileSync(input, JSON.stringify(seqDoc(16, SMOOTH, (i, j) => {
      if (i === 1 || i === 2) j.nose!.at = [j.nose!.at![0] + 50, j.nose!.at![1]];
    })));
    const r = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1']);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SPIKES')).toEqual(['SPIKES 1 replaced; frames 0, 1, 14, 15 untested (a clip end cuts the 5-frame window)']);
    expect(linesOf(r, 'SPIKE')[0]).toStartWith('SPIKE  joint "nose" frame 2 ');
  });

  test('under --loop there is no edge: every frame is tested', () => {
    const c = clean(seqOf(seqDoc(16)), { loop: true, legs: 1, rest: 1 }, undefined, 'mem');
    expect(c.record.spikes.untested).toEqual([]);
    expect(linesOfClean(c.record)).toContain('every frame tested');
  });
});
const linesOfClean = (r: Parameters<typeof cleanLine>[0]): string => cleanLine(r);

/** Mutants of the spike median: each must make the planted-spike test red. */
const SPIKE_MUTANTS: Array<{ name: string; from: string; to: string }> = [
  { name: 'a 3-frame median instead of 5', from: 'export const SPIKE_WINDOW = 5;', to: 'export const SPIKE_WINDOW = 3;' },
  { name: 'no median: each joint against itself', from: 'export const SPIKE_WINDOW = 5;', to: 'export const SPIKE_WINDOW = 1;' },
];

describe('mutants without the 5-frame median make the spike test red', () => {
  for (const mu of SPIKE_MUTANTS) {
    test(mu.name, () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'clean-model.ts');
        const before = readFileSync(path, 'utf8');
        expect(before.split(mu.from)).toHaveLength(2);
        writeFileSync(path, before.replace(mu.from, mu.to));
        const dir = tempDir();
        const input = join(dir, 'pose.json');
        const out = join(dir, 'out.json');
        writeFileSync(input, JSON.stringify(seqDoc(32, SMOOTH, plant)));
        const r = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1'], join(d, 'cli.ts'));
        expect(r.status).toBe(0);
        const found = (JSON.parse(readFileSync(out, 'utf8')) as { cleaned: { spikes: { found: Array<{ frame: number; joint: string }> } } }).cleaned.spikes.found;
        const want = PLANTED.map(([frame, joint]) => ({ frame, joint })).sort((a, b) => a.frame - b.frame);
        const red = JSON.stringify(found) !== JSON.stringify(want);
        console.log(`  mutant "${mu.name}": found ${found.length} of ${want.length} planted spikes: ${found.map((s) => `${s.frame} ${s.joint}`).join(', ') || 'none'}`);
        if (!red) throw new Error(`mutant "${mu.name}" survived: every planted spike found`);
        expect(red).toBe(true);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, 60_000);
  }
});

// ===========================================================================

describe('occlusion: a joint not observed, or scored under 0.3, takes its 3-frame median', () => {
  test('an occluded joint and a low-score one move to the median; a missing one stays missing; states and scores are kept', () => {
    const doc = seqDoc(12, SMOOTH, (i, j) => {
      if (i === 5) j.r_elbow = { state: 'occluded', at: [j.r_elbow!.at![0] + 12, j.r_elbow!.at![1] + 12], score: 0.5 };
      if (i === 7) j.l_knee = { state: 'observed', at: [j.l_knee!.at![0] - 10, j.l_knee!.at![1]], score: 0.2 };
      if (i === 8) j.l_wrist = { state: 'missing' };
      if (i === 9) j.l_wrist = { state: 'missing' };
    });
    const input = seqOf(doc);
    const c = clean(input, { loop: false, legs: 1, rest: 1 }, undefined, 'mem');
    expect(c.record.spikes.found).toEqual([]);
    expect(c.occluded.map((o) => `${o.frame} ${o.joint} ${o.why}`)).toEqual(['5 r_elbow occluded', '7 l_knee score 0.200 < 0.3']);
    const med = (a: number, b: number, x: number) => [a, b, x].sort((p, q) => p - q)[1]!;
    for (const [i, name] of [[5, 'r_elbow'], [7, 'l_knee']] as const) {
      const xs = [i - 1, i, i + 1].map((f) => atOf(input, f, name)!);
      expect(atOf(c.seq, i, name)).toEqual([med(xs[0]![0], xs[1]![0], xs[2]![0]), med(xs[0]![1], xs[1]![1], xs[2]![1])]);
    }
    const j5 = (c.seq.frames[5]!.people[0]!.joints as Record<string, JointDoc>).r_elbow!;
    expect([j5.state, j5.score]).toEqual(['occluded', 0.5]);
    const j7 = (c.seq.frames[7]!.people[0]!.joints as Record<string, JointDoc>).l_knee!;
    expect([j7.state, j7.score]).toEqual(['observed', 0.2]);
    expect((c.seq.frames[8]!.people[0]!.joints as Record<string, JointDoc>).l_wrist).toEqual({ state: 'missing' });
    expect(c.missing).toEqual([{ joint: 'l_wrist', from: 8, to: 9 }]);
    // Control: the observed neighbours are untouched.
    expect(atOf(c.seq, 4, 'r_elbow')).toEqual(atOf(input, 4, 'r_elbow')!);
    expect(atOf(c.seq, 6, 'r_elbow')).toEqual(atOf(input, 6, 'r_elbow')!);
  });
});
