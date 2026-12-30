import { describe, expect, test } from 'bun:test';
import { type Pt, type Edit, makeSeq, run, turn, figure } from './compare-fixture.ts';

// --- head, body, legs -----------------------------------------------------------

describe('head: eye-line tilt (bar > 15°)', () => {
  const tilt = (deg: number): Edit => (i, p) => {
    if (i >= 12 && i < 20) {
      const c: Pt = [(p.r_eye![0] + p.l_eye![0]) / 2, p.r_eye![1]];
      p.r_eye = turn(p.r_eye!, c, deg);
      p.l_eye = turn(p.l_eye!, c, deg);
    }
  };
  test('20° for 8 frames is a finding; 10° is not', () => {
    const c = run(makeSeq(48, tilt(20)));
    expect(c.findings.map((f) => [f.unit, f.measure, f.frames])).toEqual([['head', 'tilt', [12, 19]]]);
    expect(c.findings[0]!.worst.figure).toBeCloseTo(20, 6);
    expect(c.findings[0]!.fix).toBeNull();
    expect(run(makeSeq(48, tilt(10))).findings).toEqual([]);
  });
});

describe('body: torso length and hip travel (the render\'s range under 0.5 × the reference\'s)', () => {
  test('a render with no bounce is one summary finding per measure, over the whole run, fix class motion', () => {
    const c = run(makeSeq(48, undefined, false));
    const body = c.findings.filter((f) => f.unit === 'body');
    expect(body.map((f) => [f.measure, f.frames])).toEqual([['torsoLength', [0, 47]], ['hipTravel', [0, 47]]]);
    expect(body.every((f) => f.fix === 'motion' && f.worst.render === 0)).toBe(true);
    // Nothing else moved enough to cross a bar.
    expect(c.findings.length).toBe(2);
  });
  test('a render with 60% of the bounce is not', () => {
    const ref = makeSeq(48);
    const ren = makeSeq(48, (i, p) => {
      const r = figure(i, true);
      const f0 = figure(i, false);
      for (const k of Object.keys(p)) p[k] = [f0[k]![0], f0[k]![1] + 0.6 * (r[k]![1] - f0[k]![1])];
    }, false);
    const c = run(ren, {}, ref);
    expect(c.findings).toEqual([]);
    const t = c.units.find((u) => u.unit === 'body')!.measures[0]!.ranges!.torso!;
    expect(t.render / t.reference).toBeCloseTo(0.6, 1);
  });
});

describe('legs: foot plant (render > 0.05 while reference < 0.02 hip widths per frame)', () => {
  test('an ankle sliding ±5 px (0.125 hip widths per frame) where the reference stands still is a finding, fix class motion', () => {
    const c = run(makeSeq(48, (i, p) => {
      if (i >= 30 && i < 38) p.r_ankle = [p.r_ankle![0] + (i % 2 === 0 ? 5 : -5), p.r_ankle![1]];
    }));
    expect(c.findings.map((f) => [f.unit, f.measure, f.subject, f.frames, f.fix])).toEqual([['legs', 'footPlant', 'foot_r', [30, 38], 'motion']]);
    expect(c.findings[0]!.worst.figure).toBeCloseTo(10 / 80, 6);
  });
  test('the same slide where the reference moves too is not', () => {
    const slide: Edit = (i, p) => {
      if (i >= 30 && i < 38) p.r_ankle = [p.r_ankle![0] + (i % 2 === 0 ? 5 : -5), p.r_ankle![1]];
    };
    expect(run(makeSeq(48, slide), {}, makeSeq(48, slide)).findings).toEqual([]);
  });
  test('a shin turned 30° for 6 frames is a legs direction finding', () => {
    const c = run(makeSeq(48, (i, p) => {
      if (i >= 5 && i < 11) p.l_ankle = turn(p.l_ankle!, p.l_knee!, 30);
    }));
    expect(c.findings.filter((f) => f.measure === 'direction').map((f) => [f.unit, f.subject, f.frames])).toEqual([['legs', 'leg_l/leg_l1', [5, 10]]]);
  });
});
