import { afterEach, describe, expect, test } from 'bun:test';
import { BODY18 } from '../src/joints.ts';
import { cleanLine } from '../src/clean.ts';
import { cleanup, seqDoc, atOf } from './clean-fixture.ts';
import { HOLD, runClean, STOPS, WRIST_DRIFTS, STOPS_AND_GOES, spansOf } from './clean-hold-fixture.ts';

afterEach(cleanup);

describe('the stillness hold (#91): a joint that has stopped is written at one position', () => {
  test('a still figure with planted detector noise: every joint is held, its jitter goes to 0, the frames before the blend are bit-identical, the blend in is linear', () => {
    const off = runClean(seqDoc(60, STOPS), 'off');
    const on = runClean(seqDoc(60, STOPS), HOLD);
    // Frame 20 is the first still position, but its speed window (18–22) still reads three moving frames.
    expect(spansOf(on)).toEqual(Object.fromEntries(BODY18.map((name) => [name, [[21, 59]]])));
    expect(on.unheld).toEqual([]);
    expect(on.record.unheld).toEqual([]);
    for (const h of on.holds) {
      expect(h.jitter.after).toBe(0);
      expect(h.jitter.before!).toBeGreaterThan(0);
      expect(h.blendIn).toEqual([16, 20]);
      expect(h.blendOut).toBeNull();
    }
    for (const name of BODY18) {
      const held = atOf(on.seq, 21, name)!;
      for (let i = 21; i < 60; i++) expect(atOf(on.seq, i, name)).toEqual(held);
      for (let i = 0; i <= 15; i++) expect(atOf(on.seq, i, name)).toEqual(atOf(off.seq, i, name)!);
      for (let k = 1; k <= 5; k++) {
        const was = atOf(off.seq, 21 - k, name)!;
        const now = atOf(on.seq, 21 - k, name)!;
        const w = (6 - k) / 6;
        expect(now[0]).toBeCloseTo(was[0] + w * (held[0] - was[0]), 9);
        expect(now[1]).toBeCloseTo(was[1] + w * (held[1] - was[1]), 9);
      }
    }
    // The held position is the joint's per-coordinate median of its cleaned positions over the span.
    const xs = Array.from({ length: 39 }, (_, u) => atOf(off.seq, 21 + u, 'r_wrist')![0]).sort((a, b) => a - b);
    expect(atOf(on.seq, 30, 'r_wrist')![0]).toBe(xs[19]!);
  });

  test('one joint drifting while the rest are still: the rest are held, the drifting one keeps its track and is named with its reach', () => {
    const off = runClean(seqDoc(60, WRIST_DRIFTS), 'off');
    const on = runClean(seqDoc(60, WRIST_DRIFTS), HOLD);
    const spans = spansOf(on);
    expect(spans.r_wrist).toBeUndefined();
    expect(Object.keys(spans).sort()).toEqual(BODY18.filter((n) => n !== 'r_wrist').sort());
    for (const name of BODY18) if (name !== 'r_wrist') expect(spans[name]).toEqual([[21, 59]]);
    for (let i = 0; i < 60; i++) expect(atOf(on.seq, i, 'r_wrist')).toEqual(atOf(off.seq, i, 'r_wrist')!);
    expect(on.unheld).toHaveLength(1);
    expect(on.unheld[0]!.joint).toBe('r_wrist');
    expect(on.unheld[0]!.frames).toEqual([21, 59]);
    expect(on.unheld[0]!.test).toBe('reach');
    expect(on.unheld[0]!.value!).toBeGreaterThan(0.1);
    const line = cleanLine(on.record);
    expect(line).toContain('; HOLD frames 21–59: held nose, neck, r_shoulder, r_elbow, l_shoulder,');
    expect(line).toMatch(/; not held: r_wrist 21–59 \(reach 0\.\d{4} > 0\.03\)/);
  });

  test('the blend out: a hold that ends before the clip does blends out over the 6 frames after it, mirroring the blend in', () => {
    const off = runClean(seqDoc(70, STOPS_AND_GOES), 'off');
    const on = runClean(seqDoc(70, STOPS_AND_GOES), HOLD);
    expect(on.unheld).toEqual([]);
    for (const name of BODY18) {
      const h = on.holds.filter((x) => x.joint === name);
      expect(h).toHaveLength(1);
      const [a, b] = h[0]!.frames;
      expect(a).toBe(21);
      expect(b).toBe(44);
      expect(h[0]!.blendOut).toEqual([45, 49]);
      const held = atOf(on.seq, a, name)!;
      for (let k = 1; k <= 5; k++) {
        const was = atOf(off.seq, b + k, name)!;
        const now = atOf(on.seq, b + k, name)!;
        const w = (6 - k) / 6;
        expect(now[0]).toBeCloseTo(was[0] + w * (held[0] - was[0]), 9);
        expect(now[1]).toBeCloseTo(was[1] + w * (held[1] - was[1]), 9);
      }
      for (let i = b + 6; i < 70; i++) expect(atOf(on.seq, i, name)).toEqual(atOf(off.seq, i, name)!);
    }
  });
});
