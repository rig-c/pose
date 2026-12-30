import {
  afterEach, describe, expect, test, readFileSync, rmSync, join, SLOW, type Pt, legacyReportRows,
  made, baseChains, baseMap, dir, type JointsDoc, setup, retarget, fails, linesOf,
} from './retarget-fixture.ts';
import { N, legsPose, posedLegs, spread } from './retarget-legs-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#47: --leg-scale and --plant-feet', () => {
  test('a step: the supporting ankle moving > 0.03 leg lengths a frame is released, the other foot (6 px up) does not take support (#113), and it re-plants once still', () => {
    /** The right ankle (supporting: the left is 6 px up) slides 10 px left a frame on frames 8–10 (0.067 leg lengths a frame; its knee bends the way it bends at rest), then stays. */
    const slide = (i: number): number => -10 * Math.min(3, Math.max(0, i - 7));
    const stepPose = (both: boolean) => {
      const doc = legsPose(() => 1, (_, s) => (s === 'l' ? 6 : 0));
      const frames = doc.frames as Array<{ people: Array<{ joints: JointsDoc }> }>;
      frames.forEach((f, i) => {
        const j = f.people[0]!.joints;
        for (const s of both ? ['r', 'l'] : ['r']) {
          const a = j[`${s}_ankle`]!.at as Pt;
          j[`${s}_ankle`] = { ...j[`${s}_ankle`], at: [a[0] + slide(i), a[1]] };
        }
      });
      return doc;
    };
    const c = setup({ pose: stepPose(false) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    // #113: the old assertion here (`r 8–11 → l supports`, `l 8–13`) was the bug — a 6 px-higher ankle took support.
    // Still on frames 11 and 12 (< 0.01): re-planted at 12, and the lower foot, it takes support there. #113: the left
    // ankle is 6 px (0.04 leg lengths) higher, so it does not take support on the step — before #113 it did (l 8–13);
    // the hip follows the pose's travel until the right foot is still.
    expect(linesOf(r, 'FEET')).toContain('FEET   steps (the supporting ankle > 0.03 leg lengths a frame; re-planted after 2 frames < 0.01): r 8–11 → the pose\'s travel, re-planted at 12');
    expect(linesOf(r, 'FEET')).toContain('FEET   supports: r 0–7, r 12–23');
    expect(linesOf(r, 'FEET')).toContain('FEET   support read from the lower ankle (a foot ≥ 0.02 leg lengths higher than the other does not take support, rig-c/pose#113): 4 frame(s) read differently from before — frames 8–11 l → none (the only foot free to take support was the higher one)');
    const p = posedLegs(c.build);
    expect(spread(p.ankle.r.slice(0, 8))).toBeLessThan(0.01);
    // Re-planted where it stepped to: held from the end of the blend on, well left of where it was (the rigid 70-unit
    // shin turned toward the 30 px the ankle slid; measured 15.9 units), not dragged back to its old anchor.
    expect(spread(p.ankle.r.slice(17))).toBeLessThan(0.01);
    expect(p.ankle.r[0]![0] - p.ankle.r[17]![0]).toBeGreaterThan(10);
    // Both feet stepping at once: nothing is planted, so the hip follows the pose's travel.
    const both = setup({ pose: stepPose(true) });
    const rb = retarget(both, ['--plant-feet']);
    expect(rb.status).toBe(0);
    expect(linesOf(rb, 'FEET').find((l) => l.startsWith('FEET   steps'))).toContain('r 8–11 → the pose\'s travel, re-planted at 12');
  }, SLOW);

  test('#92: travel "in-place" — the sliding foot is followed, not released; the loop is closed and reported; control: without it, today\'s step', () => {
    /** The right ankle (supporting: the left is 6 px up) slides 10 px left a frame on frames 8–10, then stays: a step's speed. */
    const slide = (i: number): number => -10 * Math.min(3, Math.max(0, i - 7));
    const doc = legsPose(() => 1, (_, s) => (s === 'l' ? 6 : 0));
    (doc.frames as Array<{ people: Array<{ joints: JointsDoc }> }>).forEach((f, i) => {
      const j = f.people[0]!.joints;
      const a = j.r_ankle!.at as Pt;
      j.r_ankle = { ...j.r_ankle, at: [a[0] + slide(i), a[1]] };
    });
    const c = setup({ pose: { ...doc, travel: 'in-place' } });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const feet = linesOf(r, 'FEET');
    expect(feet).toContain('FEET   supports: r 0–23');
    expect(feet.find((l) => l.startsWith('FEET   steps'))).toBeUndefined();
    expect(feet.find((l) => l.startsWith('FEET   in place (the sequence\'s travel "in-place"): each supporting foot follows its own ankle\'s picture x, scaled'))).toBeDefined();
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { steps: unknown; closure: { drift: number; frames: number } | null } };
    expect(rep.feet.steps).toEqual([]);
    expect(rep.feet.closure!.frames).toBe(N);
    const p = posedLegs(c.build);
    // Closed, as rig-c poses the build: the last frame's hip x is the first's.
    expect(Math.abs(p.hip[N - 1]![0] - p.hip[0]![0])).toBeLessThan(0.01);
    // The right ankle follows its track: 30 px left in the picture, 45 units on the rig (scale 1.5), less the closure's share.
    const moved = p.ankle.r[N - 1]![0] - p.ankle.r[0]![0];
    expect(Math.abs(moved - (-45 - rep.feet.closure!.drift))).toBeLessThan(0.01);
    // #113: the old assertion here (`r 8–11 → l supports`) was the bug — a 6 px-higher ankle took support.
    // Control: the same joints without the declaration read today's step (the left, 6 px up, not taking support: #113) and print no closure.
    const today = setup({ pose: doc });
    const rt = retarget(today, ['--plant-feet', '--report', report]);
    expect(rt.status).toBe(0);
    expect(linesOf(rt, 'FEET')).toContain('FEET   steps (the supporting ankle > 0.03 leg lengths a frame; re-planted after 2 frames < 0.01): r 8–11 → the pose\'s travel, re-planted at 12');
    expect((JSON.parse(readFileSync(report, 'utf8')) as { feet: { closure: unknown } }).feet.closure).toBeNull();
  }, SLOW);

  test('a change of support: the other ankle lower for 0.1 s takes over from landing, the hip blends in y over 3 frames, and each foot holds while it supports', () => {
    /** The left foot 6 px up (0.04 leg lengths) until frame 7, then the right one — 3 px a frame (0.02 leg lengths: not a step). */
    const lift = (i: number, s: 'r' | 'l'): number => {
      const l = i < 8 ? 6 : i === 8 ? 3 : 0;
      return s === 'l' ? l : 6 - l;
    };
    const c = setup({ pose: legsPose(() => 1, lift) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    // Lower (by 6 px) from frame 9; 0.1 s is reached on frame 11 (frames 9–11 last 0.125 s, 9–10 0.083 s), so it takes support from frame 9 (#102).
    expect(linesOf(r, 'FEET')).toContain('FEET   supports: r 0–8, l 9–23');
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { changes: unknown; steps: unknown } };
    expect(legacyReportRows(rep.feet.changes, ['t'])).toEqual([{ frame: 0, from: null, to: 'r' }, { frame: 9, from: 'r', to: 'l' }]);
    expect(rep.feet.steps).toEqual([]);
    const p = posedLegs(c.build);
    expect(spread(p.ankle.r.slice(0, 9))).toBeLessThan(0.01);
    expect(spread(p.ankle.l.slice(9))).toBeLessThan(0.01);
    // Control: lower on one frame only (9), short of 0.1 s, changes nothing.
    const once = (i: number): number => (i < 8 || i > 10 ? 6 : i === 9 ? 0 : 3);
    const short = setup({ pose: legsPose(() => 1, (i, s) => (s === 'l' ? once(i) : 6 - once(i))) });
    const rs = retarget(short, ['--plant-feet']);
    expect(rs.status).toBe(0);
    expect(linesOf(rs, 'FEET')).toContain('FEET   supports: r 0–23');
  }, SLOW);

  test('PIVOT: the hip\'s origin against its thigh roots\' midpoint, in units and hip widths', () => {
    const c = setup();
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'PIVOT')[0]).toStartWith('PIVOT  bone "hip"\'s origin is 0.00 units (0.000 hip widths) from its thigh roots\' midpoint (leg_r0 + leg_l0)');
    const off = setup({ rig: { bones: (bs) => bs.map((b) => (b.name.startsWith('leg_') && b.name.endsWith('0') ? { ...b, y: -10 } : b)) } });
    const ro = retarget(off);
    expect(ro.status).toBe(0);
    expect(linesOf(ro, 'PIVOT')[0]).toContain('is 10.00 units (0.333 hip widths)');
  }, SLOW);

  test('--leg-scale takes off or min,max with 0 < min ≤ 1 ≤ max; anything else is exit 2', () => {
    const c = setup();
    for (const v of ['0.8', '1.1,1.2', '0,1', '0.8,0.9', 'a,b']) {
      const r = retarget(c, ['--leg-scale', v]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`--leg-scale is "${v}"`);
    }
  }, SLOW);

  test('LEGS_MAP: --plant-feet with no chain ending at an ankle is refused by name', () => {
    const map = { ...baseMap(), chains: baseChains().filter((x) => x.name !== 'leg_l') };
    const c = setup({ map });
    const r = retarget(c, ['--plant-feet']);
    expect(r.status).toBe(1);
    expect(fails(r)).toContain('FAIL  LEGS_MAP: --plant-feet needs one chain ending at "l_ankle" (its last bone\'s x axis ends at the ankle); the map has none');
    // Control: the same map reads, without the flag.
    expect(retarget(c).status).toBe(0);
  }, SLOW);
});
