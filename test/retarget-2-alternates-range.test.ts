import {
  afterEach,
  describe,
  expect,
  test,
  existsSync,
  rmSync,
  join,
  poseRawAnimation,
  ANGLE_TOL,
  SLOW,
  wrap,
  legacyReportRows,
  made,
  baseChains,
  type Motion,
  BASE,
  angleOf,
  dir,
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
import {
  keySkeleton,
  ALT_RIG,
  out,
  altMap,
  reportOf,
} from './retarget-2-alternates-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('alternates (#6): sets of attachments switched beside the bone keys', () => {
  describe('range: a rotate key past its range is clamped outside a set\'s span, and listed', () => {
    /** The chest still at 90°, so the right upper arm's key is its turn from rest (−100°): 10° everywhere, 50° on frames 4–7. */
    const lifted = (i: number) => i >= 4 && i <= 7;
    const RANGED: Motion = { ...BASE, trunk: () => 90, ru: (i) => -100 + (lifted(i) ? 50 : 10), rf: (i) => -100 + (lifted(i) ? 50 : 10) + 25 };
    const rangedMap = (limits: [number, number], ...sets: Array<Record<string, unknown>>) => ({ ...altMap(...sets), chains: baseChains().map((ch) => (ch.name === 'arm_r' ? { ...ch, range: { sleeve_r0: limits } } : ch)) });
    /** A set painted at the lifted arm (its key skeleton is frames 4–7's pose). */
    const lift = (o: Record<string, unknown> = {}) => ({ name: 'lift', slots: { sleeve_r0: 'seg_up' }, chains: ['arm_r'], pose: keySkeleton(-50, -25), ...o });

    test('frames 4–7 clamped at +30: the upper arm stops there, the forearm still lands on its pose angle, RANGE listed', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-30, 30]), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'RANGE')).toEqual([
        'RANGE  chain "arm_r" bone "sleeve_r0" frames 4–7 (t=0.500–0.875s): 0.500s the pose asks its rotate key past its range [-30, 30] (+50.0°, up to 20.0° past); clamped at the limit — demand for an alternate',
      ]);
      // Landing is measured against the clamped targets, and holds.
      expect(linesOf(r, 'LAND')).toHaveLength(10);
      // Read back by rig-c: the upper arm at −100 + 30 on the clamped frames, every other bone (the forearm below it too) on the pose.
      expect(misses(c.build, RANGED, (b, i) => (b === 'sleeve_r0' && lifted(i) ? -70 : angleOf(RANGED, b, i)))).toEqual([]);
      expect(misses(c.build, RANGED).every((m) => m.startsWith('sleeve_r0 '))).toBe(true);
      expect(legacyReportRows(reportOf(report).range, ['times', 'spanSeconds'])).toEqual([{ chain: 'arm_r', bone: 'sleeve_r0', frames: [4, 7], seconds: 0.5, maxOverflow: 20, key: 50, limits: [-30, 30] }]);
    }, SLOW);

    test('control: without a range the same pose is keyed as given, and nothing is listed', () => {
      const c = setup({ rig: ALT_RIG, map: altMap(), pose: poseDoc(RANGED) });
      const r = retarget(c);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'RANGE')).toEqual([]);
      expect(misses(c.build, RANGED)).toEqual([]);
    }, SLOW);

    test('inside a span of a set depicting the chain nothing is clamped; at the drawn angle the bone is posed exactly there (criterion 3)', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-30, 30], lift({ drawn: { sleeve_r0: -50, sleeve_r1: -25 } })), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH')).toEqual([
        'SWITCH set "lift" — shows "sleeve_r0" = "seg_up"; chains arm_r; frames 4–7 (t=0.500s until 1.000s) — distance max 0.0°, median 0.0°; art turn "sleeve_r0" max 0.0°, median 0.0°; "sleeve_r1" max 0.0°, median 0.0°; moved on frame 4 stays (20.0°/frame; window frames 3–5), off frame 8 stays (20.0°/frame; window frames 7–9)',
      ]);
      expect(linesOf(r, 'RANGE')).toEqual([]);
      expect(linesOf(r, 'ART-RANGE')).toEqual([]);
      expect(misses(c.build, RANGED)).toEqual([]);
      // The reference equals `drawn` on the switched frames: rig-c's poser puts each bone at its drawn world angle.
      const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: BASE.n - 1 }, () => BASE.dt));
      for (let i = 4; i <= 7; i++) {
        const b = byName(poses[i]!.bones);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r0') - -50))).toBeLessThanOrEqual(ANGLE_TOL);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r1') - -25))).toBeLessThanOrEqual(ANGLE_TOL);
      }
      const rep = reportOf(report);
      expect(rep.switches[0]!.artTurn).toEqual({ sleeve_r0: { max: 0, median: 0 }, sleeve_r1: { max: 0, median: 0 } });
      expect(rep.range).toEqual([]);
    }, SLOW);

    // Changed by #355: a key 30° from its drawing (past --switch-tolerance) chose a drawing for a pose it is not of, so it is
    // now refused; the ART-RANGE reading is held on a drawing 20° from its key, within the tolerance.
    test('ART-RANGE: inside the span the reference sits 20° off drawn, range ±10 — 10° past it, listed, and the bone not clamped; a drawing 30° off is refused (#355)', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -70 } })), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'ART-RANGE')).toEqual([
        'ART-RANGE set "lift" chain "arm_r" bone "sleeve_r0" turned +20.0° from drawn (range [-10, 10]) frames 4–7 (t=0.500–0.875s): 0.500s, up to 10.0° past it; the bone follows the pose — demand for another drawing of the set',
      ]);
      // Outside the span the key is 10°, at the limit: nothing clamped there either.
      expect(linesOf(r, 'RANGE')).toEqual([]);
      expect(misses(c.build, RANGED)).toEqual([]);
      const rep = reportOf(report);
      expect(legacyReportRows(rep.artRange, ['times', 'spanSeconds'])).toEqual([{ set: 'lift', chain: 'arm_r', bone: 'sleeve_r0', frames: [4, 7], seconds: 0.5, maxOverflow: 10, turn: 20, limits: [-10, 10], clamped: false }]);
      expect(rep.switches[0]!.artTurn).toEqual({ sleeve_r0: { max: 20, median: 20 } });
      // The old fixture: drawn −80°, its key −50°, 30° apart — refused by name, nothing written.
      const off = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -80 } })), pose: poseDoc(RANGED) });
      const refused = retarget(off);
      expect(refused.status).toBe(1);
      expect(fails(refused)).toEqual([
        'FAIL  SET_KEY_DRAWN: set "lift" bone "sleeve_r0": its key skeleton r_shoulder → r_elbow points at −50.00° and its "drawn" angle is −80.00°, 30.00° apart, more than --switch-tolerance 25°; the set is chosen by its key and shown at its drawn angle, so it would show this drawing turned that far from its pose — make the key skeleton the drawing\'s, or correct "drawn"',
      ]);
      expect(existsSync(off.out)).toBe(false);
    }, SLOW);

    test('the set\'s turn holds the art: drawn −80°, turn ±10, reference 30° past drawn — clamped at drawn +10°, listed, and the forearm keeps its own angle', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -80 }, turn: { sleeve_r0: [-10, 10] } })), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'ART-RANGE')).toEqual([
        'ART-RANGE set "lift" chain "arm_r" bone "sleeve_r0" turned +30.0° from drawn (range [-10, 10]) frames 4–7 (t=0.500–0.875s): 0.500s, up to 20.0° past it; held at the limit — demand for another drawing of the set',
      ]);
      expect(reportOf(report).artRange[0]!.clamped).toBe(true);
      const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: BASE.n - 1 }, () => BASE.dt));
      for (let i = 4; i <= 7; i++) {
        const b = byName(poses[i]!.bones);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r0') - -70))).toBeLessThanOrEqual(ANGLE_TOL);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r1') - angleOf(RANGED, 'sleeve_r1', i)))).toBeLessThanOrEqual(ANGLE_TOL);
      }
      // Every frame and half-frame: the pose's own angles, the upper arm held at drawn +10° on the span.
      expect(misses(c.build, RANGED, (b, i) => (b === 'sleeve_r0' && i >= 4 && i <= 7 ? -70 : angleOf(RANGED, b, i)))).toEqual([]);
    }, SLOW);

    test('MAP_ALT_TURN: a turn on a bone the set has no drawn angle for is refused by name', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -80 }, turn: { sleeve_r1: [-10, 10] } })), pose: poseDoc(RANGED) });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r).some((l) => l.includes('MAP_ALT_TURN') && l.includes('"sleeve_r1"'))).toBe(true);
    }, SLOW);
  });
});
