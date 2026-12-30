import { describe, expect, test } from 'bun:test';
import { summaryLine, UNITS, type HandScores, type Span } from '../src/compare.ts';
import { type Pt, makeSeq, run, turn, forearm } from './compare-fixture.ts';

// --- the control -------------------------------------------------------------

describe('the control: a sequence compared with itself', () => {
  test('finds nothing in any unit, and every summary line says 0', () => {
    const seq = makeSeq(48);
    const c = run(seq, {}, seq);
    expect(c.findings).toEqual([]);
    expect(c.units.map((u) => u.unit)).toEqual([...UNITS]);
    for (const u of c.units) {
      expect(summaryLine(u, c.times)).toStartWith('0 findings');
      for (const m of u.measures) expect(m.overBar).toBe(0);
    }
    expect(summaryLine(c.units.find((u) => u.unit === 'cloth')!, c.times)).toContain('not measured: no cloth tracks');
  });
});

// --- arms ----------------------------------------------------------------------

describe('arms: a mapped segment\'s direction (bar > 20°)', () => {
  test('a forearm turned 30° for 6 frames is one finding, on its frames, fix class rig (no set depicts the chain)', () => {
    const c = run(makeSeq(48, forearm(30, 20, 6)));
    expect(c.findings.length).toBe(1);
    const f = c.findings[0]!;
    expect([f.unit, f.measure, f.subject, f.chain]).toEqual(['arms', 'direction', 'arm_r/sleeve_r1', 'arm_r']);
    expect(f.frames).toEqual([20, 25]);
    expect(f.over).toBe(6);
    expect(f.worst.figure).toBeCloseTo(30, 6);
    expect(f.fix).toBe('rig');
    expect(f.seconds).toBeCloseTo(0.25, 4);
  });

  test('inside a set\'s span from the retarget report it is paint; outside every span, rig', () => {
    const inside: Span[] = [{ set: 'K1', chains: ['arm_r', 'arm_l'], frames: [15, 30] }];
    const a = run(makeSeq(48, forearm(30, 20, 6)), { spans: inside });
    expect(a.findings[0]!.fix).toBe('paint');
    expect(a.findings[0]!.fixWhy).toContain('"K1"');
    const elsewhere: Span[] = [{ set: 'K1', chains: ['arm_r'], frames: [30, 40] }, { set: 'K9', chains: ['arm_l'], frames: [15, 30] }];
    const b = run(makeSeq(48, forearm(30, 20, 6)), { spans: elsewhere });
    expect(b.findings[0]!.fix).toBe('rig');
  });

  test('10° is under the bar: no finding, no frame over it', () => {
    const c = run(makeSeq(48, forearm(10, 20, 6)));
    expect(c.findings).toEqual([]);
    expect(c.units.find((u) => u.unit === 'arms')!.measures[0]!.overBar).toBe(0);
  });

  test('the 0.15 s edge at 24 fps: 4 frames (0.167 s) are a finding, 3 frames (0.125 s) are not', () => {
    const four = run(makeSeq(48, forearm(30, 20, 4)));
    expect(four.findings.length).toBe(1);
    expect(four.findings[0]!.seconds).toBeCloseTo(4 / 24, 4);
    const three = run(makeSeq(48, forearm(30, 20, 3)));
    expect(three.findings).toEqual([]);
    expect(three.units.find((u) => u.unit === 'arms')!.measures[0]!.overBar).toBe(3);
  });

  test('two runs a frame apart merge into one; two frames apart they do not', () => {
    const gap1 = (i: number, p: Record<string, Pt>) => {
      if ((i >= 10 && i < 12) || (i >= 13 && i < 15)) p.r_wrist = turn(p.r_wrist!, p.r_elbow!, 30);
    };
    const c = run(makeSeq(48, gap1));
    expect(c.findings.map((f) => f.frames)).toEqual([[10, 14]]);
    expect(c.findings[0]!.over).toBe(4);
    const gap2 = (i: number, p: Record<string, Pt>) => {
      if ((i >= 10 && i < 12) || (i >= 14 && i < 16)) p.r_wrist = turn(p.r_wrist!, p.r_elbow!, 30);
    };
    expect(run(makeSeq(48, gap2)).findings).toEqual([]);
  });

  test('findings are listed worst first', () => {
    const two = (i: number, p: Record<string, Pt>) => {
      if (i >= 5 && i < 11) p.r_wrist = turn(p.r_wrist!, p.r_elbow!, 25);
      if (i >= 30 && i < 36) p.l_wrist = turn(p.l_wrist!, p.l_elbow!, -60);
    };
    const c = run(makeSeq(48, two));
    expect(c.findings.map((f) => f.subject)).toEqual(['arm_l/sleeve_l1', 'arm_r/sleeve_r1']);
  });
});

describe('arms: hand visibility (reference ≥ 0.6 while render < 0.4)', () => {
  const hands = (where: string, r: (i: number) => number): HandScores => ({
    where, times: makeSeq(48).frames.map((f) => f.t), r: Array.from({ length: 48 }, (_, i) => r(i)), l: Array.from({ length: 48 }, () => 0.8),
  });
  test('from the hand points: a hand seen in the video and hidden in the render for 10 frames is a finding, fix class depth', () => {
    const c = run(makeSeq(48), { hands: { reference: hands('rh', () => 0.8), render: hands('nh', (i) => (i >= 10 && i < 20 ? 0.2 : 0.8)) } });
    expect(c.findings.length).toBe(1);
    const f = c.findings[0]!;
    expect([f.measure, f.subject, f.fix]).toEqual(['visibility', 'hand_r', 'depth']);
    expect(f.frames).toEqual([10, 19]);
    expect(f.worst.reference).toBeCloseTo(0.8, 6);
    expect(f.worst.render).toBeCloseTo(0.2, 6);
    expect(summaryLine(c.units.find((u) => u.unit === 'arms')!, c.times)).toContain('from hand points');
  });
  test('the bars: render at 0.4 or reference at 0.59 is not a finding', () => {
    expect(run(makeSeq(48), { hands: { reference: hands('rh', () => 0.8), render: hands('nh', (i) => (i >= 10 && i < 20 ? 0.4 : 0.8)) } }).findings).toEqual([]);
    expect(run(makeSeq(48), { hands: { reference: hands('rh', () => 0.59), render: hands('nh', (i) => (i >= 10 && i < 20 ? 0.1 : 0.8)) } }).findings).toEqual([]);
  });
  test('without hands files it reads the wrist scores, and the summary line says so', () => {
    const c = run(makeSeq(48, (i, _p, s) => {
      if (i >= 10 && i < 20) s.l_wrist = 0.3;
    }));
    expect(c.findings.map((f) => [f.subject, f.points[0]])).toEqual([['hand_l', 'l_wrist']]);
    expect(summaryLine(c.units.find((u) => u.unit === 'arms')!, c.times)).toContain('from wrist scores (no --reference-hands/--render-hands');
  });
});
