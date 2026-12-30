import { describe, expect, test } from 'bun:test';
import { clothFigures, gradient, reversals, xcorrLag, type ClothTrack } from '../src/compare.ts';
import { FPS, makeSeq, run } from './compare-fixture.ts';

// --- cloth -----------------------------------------------------------------------

describe('cloth: #34\'s figures against the reference\'s bands', () => {
  const N = 240;
  /** Hips swaying ±0.5 hip widths at 0.8 Hz; the hem follows `lag` frames later at `gain` times the hip's travel. */
  const x = (k: number) => 0.5 * Math.sin(2 * Math.PI * 0.8 * (k / FPS));
  const track = (where: string, gain: number, lag: number, unit: ClothTrack['unit'] = 'picture px', hipWidth = 80): ClothTrack => ({
    where, unit, hipWidth,
    times: Array.from({ length: N }, (_, i) => Math.round((i / FPS) * 1e5) / 1e5),
    hip: Array.from({ length: N }, (_, i) => x(i)),
    hem: Array.from({ length: N }, (_, i) => gain * x(i - lag)),
  });
  const windows = [{ name: 'A', from: 1, to: 9 }];

  test('cloth times within 1 ms still have to increase', () => {
    const seq = makeSeq(N);
    seq.frames[1]!.t = 0.0005;
    const reference = track('reference', 2, 1);
    const render = track('render', 2, 1);
    reference.times[1] = render.times[1] = seq.frames[1]!.t;
    const measure = () => run(seq, { cloth: { reference, render, windows } }, seq);
    expect(measure().frames).toBe(N);
    render.times[1] = 0;
    expect(measure).toThrow(/COMPARE_CLOTH_TIMES.*render frame 1.*after frame 0/);
  });

  test('the reference against itself is in every band; a hem that only follows the hips (ratio 1, not 2) is a swing-ratio finding, fix class rig', () => {
    const seq = makeSeq(N);
    const same = run(seq, { cloth: { reference: track('cr', 2, 1), render: track('cr', 2, 1), windows } }, seq);
    expect(same.findings).toEqual([]);
    expect(same.cloth!.windows[0]!.reference.swingRatio).toBeCloseTo(2, 1);
    const c = run(seq, { cloth: { reference: track('cr', 2, 1), render: track('cn', 1, 1), windows } }, seq);
    const swing = c.findings.filter((f) => f.measure === 'swingRatio');
    expect(swing.map((f) => [f.unit, f.subject, f.fix])).toEqual([['cloth', 'window A', 'rig']]);
    expect(swing[0]!.worst.render).toBeCloseTo(1, 1);
    expect(c.findings.some((f) => f.measure === 'lag')).toBe(false);
  });
  test('a hem 4 frames late is a lag finding', () => {
    const seq = makeSeq(N);
    const c = run(seq, { cloth: { reference: track('cr', 2, 1), render: track('cn', 2, 4), windows } }, seq);
    expect(c.findings.filter((f) => f.measure === 'lag').map((f) => f.subject)).toEqual(['window A']);
  });
  test('a render track in rig world units is carried by the retarget\'s scale, and refused without it', () => {
    const seq = makeSeq(N);
    const cloth = { reference: track('cr', 2, 1, 'picture px', 128.1), render: track('cn', 2, 1, 'rig world units', 92.202), windows };
    expect(() => run(seq, { cloth }, seq)).toThrow('COMPARE_CLOTH_SCALE');
    const c = run(seq, { cloth, retargetScale: 0.5415153605535532 }, seq);
    // HQ's skirt criteria, Revision 1: 0.2 reference hip widths is 0.1505 of the rig's.
    expect(c.cloth!.stroke.render).toBeCloseTo(0.2 * 128.1 * 0.5415153605535532 / 92.202, 9);
    expect(c.cloth!.stroke.render).toBeCloseTo(0.1505, 4);
  });
  test('the pieces match numpy: gradient, the parabola-refined lag, the wiggle dropped as a pair', () => {
    expect(gradient([0, 1, 4, 9])).toEqual([1, 2, 4, 5]);
    const x = Array.from({ length: 80 }, (_, i) => Math.sin(i / 4));
    const y = Array.from({ length: 80 }, (_, i) => Math.sin((i - 2) / 4));
    // HQ's metrics.py (numpy) on the same input: (2.148801697553295, 1.0089193091278477); the parabola is a sub-frame estimate, not exact.
    expect(xcorrLag(x, y).lag).toBeCloseTo(2.148801697553295, 9);
    expect(xcorrLag(x, y).peak).toBeCloseTo(1.0089193091278477, 9);
    // A wiggle between the turns at 3 and 10 (under 0.2) is dropped as a pair; metrics.py gives [3, 10] too.
    const hip = [0, 0.5, 0.9, 1, 0.9, 0.85, 0.88, 0.9, 0.5, 0.2, 0, 0.3, 0.6];
    expect(reversals(hip, 0, hip.length, 0.2)).toEqual([3, 10]);
    const f = clothFigures(Array.from({ length: 100 }, (_, i) => Math.sin(i / 5)), Array.from({ length: 100 }, (_, i) => 2 * Math.sin(i / 5)), 10, 90, 0.2);
    expect(f.swingRatio).toBeCloseTo(2, 2);
    expect(f.lag).toBeCloseTo(0, 6);
  });
});
