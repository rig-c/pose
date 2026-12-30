import {
  afterEach,
  describe,
  expect,
  test,
  existsSync,
  readFileSync,
  rmSync,
  join,
  poseRawAnimation,
  holdShort,
  isAcross,
  mergeRuns,
  spreadFlips,
  ANGLE_TOL,
  SLOW,
  type Pt,
  wrap,
  legacyReportRows,
  made,
  type Motion,
  BASE,
  angleOf,
  dir,
  add,
  poseDoc,
  setup,
  retarget,
  fails,
  linesOf,
  loadBuild,
  byName,
  worldAngle,
  misses,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the flip guard (#15): a segment that turns more than --flip degrees in one frame is spread', () => {
  /**
   * The left arm still (upper arm at −60°) and its forearm stepping 150°
   * counter-clockwise in one frame, from 140° to −70° (= 290°), at frame `at`.
   * The elbow's inner angle goes −160° → −10° on its rest side (clockwise)
   * the whole way, so the hinge check stays out of it.
   */
  const stepped = (at: number, to = -70): Motion => ({ ...BASE, lu: () => -60, lf: (i) => (i < at ? 140 : to) });
  /** The forearm's world angle on each frame of the gated build, by rig-c's poser. */
  const forearm = (build: string, m: Motion): number[] =>
    poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: m.n - 1 }, () => m.dt)).map((p) => worldAngle(byName(p.bones), 'sleeve_l1'));
  const turns = (xs: number[]): number[] => xs.slice(1).map((x, i) => wrap(x - xs[i]!));

  test('a 150° step: one FLIP line, and the rig turns at most 90° a frame, landing on the spread', () => {
    const m = stepped(8);
    const c = setup({ pose: poseDoc(m) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--flip', '90', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('flip 90°');
    expect(linesOf(r, 'FLIP')).toEqual([
      'FLIP   chain "arm_l" bone "sleeve_l1" (l_elbow → l_wrist) turned +150.0° from frame 7 to 8 (t=0.875–1.000s), over 90° in one frame; spread over frames 7–8 (h=1), +50.0° per frame',
    ]);
    // The landing check (against the spread targets) is green for every bone.
    expect(linesOf(r, 'LAND')).toHaveLength(10);
    // Read back by rig-c: the spread is 140° → 190° → 240° → 290°, the frames either side are the input's.
    const spread = (b: string, i: number) => (b === 'sleeve_l1' && (i === 7 || i === 8) ? 140 + 50 * (i - 6) : angleOf(m, b, i));
    expect(misses(c.build, m, spread)).toEqual([]);
    const f = forearm(c.build, m);
    expect(Math.max(...turns(f).map(Math.abs))).toBeLessThanOrEqual(90 + ANGLE_TOL);
    expect(Math.abs(wrap(f[6]! - 140))).toBeLessThan(ANGLE_TOL);
    expect(Math.abs(wrap(f[9]! - -70))).toBeLessThan(ANGLE_TOL);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { options: { flip: unknown }; flips: unknown[] };
    expect(rep.options.flip).toBe(90);
    expect(legacyReportRows(rep.flips, ['times'], true)).toEqual([{ chain: 'arm_l', bone: 'sleeve_l1', joints: ['l_elbow', 'l_wrist'], jump: expect.closeTo(150, 6), turns: [{ frame: 8, jump: expect.closeTo(150, 6) }], frames: [7, 8], h: 1, step: expect.closeTo(50, 6), clipped: null }]);
  }, SLOW);

  test('control: without the guard the same build turns 150° in one frame (what the guard is for)', () => {
    const m = stepped(8);
    const c = setup({ pose: poseDoc(m) });
    const r = retarget(c, ['--flip', 'off']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('flip off');
    expect(linesOf(r, 'FLIP')).toEqual([]);
    expect(misses(c.build, m)).toEqual([]);
    expect(Math.abs(turns(forearm(c.build, m))[7]!)).toBeCloseTo(150, 2);
  }, SLOW);

  test('control: a 60° step is under the threshold, untouched and unlisted', () => {
    const m = stepped(8, -160);
    const c = setup({ pose: poseDoc(m) });
    const r = retarget(c, ['--flip', '90']);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'FLIP')).toEqual([]);
    expect(misses(c.build, m)).toEqual([]);
  }, SLOW);

  test('a step at frame 1: the window stops at the first frame, which keeps the input\'s angle', () => {
    const m = stepped(1);
    const c = setup({ pose: poseDoc(m) });
    const r = retarget(c, ['--flip', '90']);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'FLIP')).toEqual([
      'FLIP   chain "arm_l" bone "sleeve_l1" (l_elbow → l_wrist) turned +150.0° from frame 0 to 1 (t=0.000–0.125s), over 90° in one frame; spread over frame 1 (h=1), +75.0° per frame; the window was cut short at the first frame of the pose',
    ]);
    expect(misses(c.build, m, (b, i) => (b === 'sleeve_l1' && i === 1 ? 215 : angleOf(m, b, i)))).toEqual([]);
  }, SLOW);

  test('--flip takes off or degrees in (0, 180); anything else is exit 2', () => {
    const c = setup();
    for (const v of ['0', '180', 'none', '-5']) {
      const r = retarget(c, ['--flip', v]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`--flip is "${v}"; it must be off, or degrees in (0, 180)`);
    }
    expect(existsSync(c.out)).toBe(false);
  });

  test('spreadFlips: the smallest h, centred; ends kept; a series under the threshold untouched', () => {
    const a = [0, 0, 0, 0, 0, 170, 170, 170, 170, 170];
    expect(spreadFlips(a, 90)).toEqual([{ jump: 170, turns: [{ frame: 5, jump: 170 }], frames: [4, 5], h: 1, step: expect.closeTo(170 / 3, 9), clipped: null }]);
    expect(a.map((x) => Math.round(x * 1000) / 1000)).toEqual([0, 0, 0, 0, 56.667, 113.333, 170, 170, 170, 170]);
    // A step too big for h = 1 at a tighter threshold widens to h = 2 (5 turns of 34°).
    const b = [0, 0, 0, 0, 0, 170, 170, 170, 170, 170];
    expect(spreadFlips(b, 50)[0]).toMatchObject({ frames: [3, 6], h: 2 });
    expect(Math.max(...turns(b).map(Math.abs))).toBeLessThanOrEqual(50);
    const still = [10, 40, 70, 100, 130];
    expect(spreadFlips(still, 90)).toEqual([]);
    expect(still).toEqual([10, 40, 70, 100, 130]);
  });

  test('spreadFlips: neighbouring windows merge into one; a window at the last frame says so', () => {
    // Out by +150° at frame 4 and back by −150° at frame 5: the two windows overlap and become one line.
    const a = [0, 0, 0, 0, 150, 0, 0, 0];
    const s = spreadFlips(a, 90);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ turns: [{ frame: 4 }, { frame: 5 }], frames: [3, 5], h: 1, clipped: null });
    expect(a.every((x) => Math.abs(x) < 1e-9)).toBe(true);
    const e = [0, 0, 0, 0, 0, 150];
    expect(spreadFlips(e, 90)).toEqual([{ jump: 150, turns: [{ frame: 5, jump: 150 }], frames: [4, 4], h: 1, step: 75, clipped: 'end' }]);
    // A turn the short way round: 170° → −170° is +20°, not a flip.
    expect(spreadFlips([170, -170, -150], 90)).toEqual([]);
  });

  test('the guard is off unless --flip is given: a 150° step is keyed as the pose gives it', () => {
    const m = stepped(8);
    const c = setup({ pose: poseDoc(m) });
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'FLIP')).toEqual([]);
    expect(Math.max(...turns(forearm(c.build, m)).map(Math.abs))).toBeGreaterThan(149);
  }, SLOW);
});

describe('the short hold (#22): a segment under --short of its median picture length has its angle interpolated', () => {
  /** 30 fps; the left upper arm still at −60°, its forearm turning steadily 130° → 175°, on the elbow's rest side throughout. */
  const STEADY: Motion = { ...BASE, dt: 1 / 30, lu: () => -60, lf: (i) => 130 + 3 * i };
  /** Where the shrunken forearm points in the picture: noise, every value on the elbow's rest side (inner angle in (−180°, 0°)). */
  const NOISE = [200, 290, 130, 250, 170, 280];
  /** The forearm shrunk to 5 px of its 50 (0.1) on `len` frames from `from`, pointing NOISE's way. */
  const shrunk = (from: number, len: number): Record<string, unknown> => poseDoc(STEADY, (i, j) => {
    if (i < from || i >= from + len) return;
    j.l_wrist = { state: 'observed', at: add(j.l_elbow!.at as Pt, dir(NOISE[i - from]!, 5)), score: 0.9 };
  });
  /** The angles the pose gives: NOISE on the shrunken frames. */
  const asGiven = (from: number, len: number) => (b: string, i: number): number => (b === 'sleeve_l1' && i >= from && i < from + len ? NOISE[i - from]! : angleOf(STEADY, b, i));
  interface Report { options: { short: unknown }; short: unknown[]; endOn: unknown[] }

  test('a forearm at 0.1 of its length for 6 frames (0.2 s): SHORT and END-ON, and the rig follows the interpolated angle', () => {
    const c = setup({ pose: shrunk(5, 6) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--short', '0.35', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('short 0.35');
    expect(linesOf(r, 'SHORT')).toEqual([
      'SHORT  chain "arm_l" bone "sleeve_l1" (l_elbow → l_wrist) frames 5–10 (t=0.167–0.333s): picture length down to 0.10 of its median, under 0.35; its direction is not read — interpolated from frame 4\'s angle to frame 11\'s, the short way round',
    ]);
    expect(linesOf(r, 'END-ON')).toEqual([
      'END-ON chain "arm_l" bone "sleeve_l1" (l_elbow → l_wrist) frames 5–10 (t=0.167–0.333s): 0.200s under 0.35 of its median picture length (down to 0.10), ≥ 0.15s — seen end-on, a pose the rig cannot draw',
    ]);
    expect(linesOf(r, 'LAND')).toHaveLength(10);
    // Read back by rig-c: the forearm is linear in the pose, so the line from frame 4 to 11 is its true angle.
    expect(misses(c.build, STEADY)).toEqual([]);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as Report;
    expect(rep.options.short).toBe(0.35);
    expect(legacyReportRows(rep.short, ['times'])).toEqual([{ chain: 'arm_l', bone: 'sleeve_l1', joints: ['l_elbow', 'l_wrist'], frames: [5, 10], minFraction: expect.closeTo(0.1, 9) }]);
    expect(legacyReportRows(rep.endOn, ['times', 'spanSeconds'])).toEqual([{ chain: 'arm_l', bone: 'sleeve_l1', joints: ['l_elbow', 'l_wrist'], frames: [5, 10], seconds: 0.2, minFraction: expect.closeTo(0.1, 9) }]);
  }, SLOW);

  // Since #67 a 4-frame shrink, still under END-ON's 0.15 s: clean's 5-frame median takes a 2-frame collapse out as a
  // spike, and on this fixture (the arm moving ~12 px a frame) the last frame of a 3-frame run as well.
  test('a 4-frame shrink (0.133 s, a blur): SHORT, but not END-ON', () => {
    const c = setup({ pose: shrunk(7, 4) });
    const r = retarget(c, ['--short', '0.35']);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SHORT')).toEqual([
      'SHORT  chain "arm_l" bone "sleeve_l1" (l_elbow → l_wrist) frames 7–10 (t=0.233–0.333s): picture length down to 0.10 of its median, under 0.35; its direction is not read — interpolated from frame 6\'s angle to frame 11\'s, the short way round',
    ]);
    expect(linesOf(r, 'END-ON')).toEqual([]);
    expect(misses(c.build, STEADY)).toEqual([]);
  }, SLOW);

  test('control: without --short the same pose is keyed as given, and nothing is listed', () => {
    const c = setup({ pose: shrunk(5, 6) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('short off');
    expect(linesOf(r, 'SHORT')).toEqual([]);
    expect(linesOf(r, 'END-ON')).toEqual([]);
    expect(misses(c.build, STEADY, asGiven(5, 6))).toEqual([]);
    expect(misses(c.build, STEADY).some((m) => m.startsWith('sleeve_l1 frame 5'))).toBe(true);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as Report;
    expect(rep.options.short).toBe('off');
    expect(rep.short).toEqual([]);
    expect(rep.endOn).toEqual([]);
  }, SLOW);

  test('with --flip 90 as well, the held span is not also a FLIP; control: --flip 90 alone spreads its jumps', () => {
    const c = setup({ pose: shrunk(5, 6) });
    const both = retarget(c, ['--short', '0.35', '--flip', '90']);
    expect(both.status).toBe(0);
    expect(linesOf(both, 'SHORT')).toHaveLength(1);
    expect(linesOf(both, 'FLIP')).toEqual([]);
    expect(misses(c.build, STEADY)).toEqual([]);
    const flipOnly = retarget(c, ['--flip', '90', '--bends', 'clamp']);
    expect(flipOnly.status).toBe(0);
    expect(linesOf(flipOnly, 'SHORT')).toEqual([]);
    expect(linesOf(flipOnly, 'FLIP').length).toBeGreaterThan(0);
    expect(linesOf(flipOnly, 'FLIP').every((l) => l.includes('bone "sleeve_l1"'))).toBe(true);
  }, SLOW);

  test('--short takes off or a fraction in (0, 1); anything else is exit 2', () => {
    const c = setup();
    for (const v of ['0', '1', '1.5', '-0.2', 'none']) {
      const r = retarget(c, ['--short', v]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`--short is "${v}"; it must be off, or a fraction in (0, 1)`);
    }
    expect(existsSync(c.out)).toBe(false);
  });

  test('POSE_SHORT_MEDIAN: a segment of zero length on most frames has no median to measure against', () => {
    // Since #67 frames 0–9: the collapsed wrist rides the elbow 12 px a frame, so on the run's last frame the
    // per-coordinate 5-frame median mixes in the far side of the step and clean takes it as a spike; 9 of 16 stay zero.
    const pose = poseDoc(STEADY, (i, j) => {
      if (i <= 9) j.l_wrist = { ...j.l_elbow! };
    });
    const c = setup({ pose });
    const r = retarget(c, ['--short', '0.35']);
    expect(r.status).toBe(1);
    expect(fails(r)).toEqual([
      'FAIL  POSE_SHORT_MEDIAN: chain "arm_l" — bone "sleeve_l1"\'s segment l_elbow → l_wrist has median picture length 0px over the 16 frames; --short measures a frame\'s length against that median, and there is none to measure against',
    ]);
    expect(existsSync(c.out)).toBe(false);
    // Control: without --short the same pose writes.
    expect(retarget(c, ['--bends', 'clamp']).status).toBe(0);
  }, SLOW);

  test('holdShort: the short way round between the reliable ends; flat at either end; a series above the cutoff untouched', () => {
    const a = [170, 175, 0, 90, -175, -170];
    expect(holdShort(a, [1, 1, 0.1, 0.2, 1, 1], 0.35)).toEqual([{ frames: [2, 3], minFraction: 0.1 }]);
    // 175° → −175° is +10° the short way, over three steps.
    expect(a.map((x) => Math.round(x * 1000) / 1000)).toEqual([170, 175, 178.333, -178.333, -175, -170]);
    const start = [5, 99, 30, 40];
    expect(holdShort(start, [0.1, 0.3, 1, 1], 0.35)).toEqual([{ frames: [0, 1], minFraction: 0.1 }]);
    expect(start).toEqual([30, 30, 30, 40]);
    const end = [10, 20, 99, 5];
    expect(holdShort(end, [1, 1, 0.2, 0.3], 0.35)).toEqual([{ frames: [2, 3], minFraction: 0.2 }]);
    expect(end).toEqual([10, 20, 20, 20]);
    const fine = [1, 2, 3];
    expect(holdShort(fine, [0.35, 1, 0.9], 0.35)).toEqual([]);
    expect(fine).toEqual([1, 2, 3]);
  });

  test('mergeRuns: spans one frame apart merge, two apart do not', () => {
    expect(mergeRuns([{ frames: [2, 3], minFraction: 0.3 }, { frames: [5, 5], minFraction: 0.1 }, { frames: [8, 8], minFraction: 0.2 }], 1)).toEqual([
      { frames: [2, 5], minFraction: 0.1 },
      { frames: [8, 8], minFraction: 0.2 },
    ]);
  });
});

describe('--short leaves a line across the body alone (the hip line, the eye line)', () => {
  test('isAcross: a left joint and its right twin, either way round, and nothing else', () => {
    expect(isAcross('r_hip', 'l_hip')).toBe(true);
    expect(isAcross('l_eye', 'r_eye')).toBe(true);
    expect(isAcross('r_hip', 'r_knee')).toBe(false);
    expect(isAcross('mid_hip', 'neck')).toBe(false);
  });
});
