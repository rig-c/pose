import {
  afterEach,
  describe,
  expect,
  test,
  rmSync,
  join,
  SLOW,
  type Pt,
  legacyReportRows,
  made,
  type RigOpts,
  type Motion,
  BASE,
  dir,
  add,
  poseDoc,
  type Ran,
  setup,
  retarget,
  linesOf,
  misses,
} from './retarget-fixture.ts';
import {
  keySkeleton,
  ALT_RIG,
  up,
  out,
  altMap,
  slotTracks,
  reportOf,
} from './retarget-2-alternates-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('alternates (#6): sets of attachments switched beside the bone keys', () => {
  describe('TURN: a line across the body short or reversed for ≥ 0.15 s', () => {
    /** 30 fps, so 6 frames are 0.2 s and 2 are 0.067 s. */
    const T: Motion = { ...BASE, dt: 1 / 30 };
    /** The hips moved to `r` and `l` about their midpoint on `len` frames from `from`, each leg moved with its hip (every segment the map aims keeps its angle). */
    const hips = (from: number, len: number, r: Pt, l: Pt): Record<string, unknown> => poseDoc(T, (i, j) => {
      if (i < from || i >= from + len) return;
      const rh = j.r_hip!.at as Pt;
      const lh = j.l_hip!.at as Pt;
      const mid: Pt = [(rh[0] + lh[0]) / 2, (rh[1] + lh[1]) / 2];
      const move = (names: string[], from: Pt, to: Pt) => {
        for (const nm of names) {
          const a = j[nm]!.at as Pt;
          j[nm] = { state: 'observed', at: [a[0] + to[0] - from[0], a[1] + to[1] - from[1]], score: 0.9 };
        }
      };
      move(['r_knee', 'r_ankle', 'r_hip'], rh, add(mid, r));
      move(['l_knee', 'l_ankle', 'l_hip'], lh, add(mid, l));
    });

    test('the hip line at 0.3 of its length for 6 frames: TURN, and no key moves', () => {
      const c = setup({ pose: hips(5, 6, [-4.5, 0], [4.5, 0]) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([
        'TURN   line "hip" (r_hip → l_hip) frames 5–10 (t=0.167–0.333s): 0.200s picture length down to 0.30 of its median, under 0.5, ≥ 0.15s — the body or head turned, a pose the rig cannot draw',
      ]);
      expect(legacyReportRows(reportOf(report).turns, ['times', 'spanSeconds', 'bones'])).toEqual([{ line: 'hip', joints: ['r_hip', 'l_hip'], frames: [5, 10], seconds: 0.2, minFraction: expect.closeTo(0.3, 9), reversed: false }]);
      expect(misses(c.build, T)).toEqual([]);
    }, SLOW);

    test('control: 2 frames (0.067 s) is no TURN', () => {
      const c = setup({ pose: hips(7, 2, [-4.5, 0], [4.5, 0]) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([]);
      expect(reportOf(report).turns).toEqual([]);
    }, SLOW);

    test('the hips swapped for 6 frames (full length, pointing the other way): TURN, reversed', () => {
      const c = setup({ pose: hips(5, 6, [15, 0], [-15, 0]) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([
        'TURN   line "hip" (r_hip → l_hip) frames 5–10 (t=0.167–0.333s): 0.200s reversed (pointing more than 90° from r_hip → l_hip\'s own way), picture length down to 1.00 of its median, ≥ 0.15s — the body or head turned, a pose the rig cannot draw',
      ]);
      expect(legacyReportRows(reportOf(report).turns, ['times', 'spanSeconds', 'bones'])).toEqual([{ line: 'hip', joints: ['r_hip', 'l_hip'], frames: [5, 10], seconds: 0.2, minFraction: expect.closeTo(1, 9), reversed: true }]);
    }, SLOW);

    test('a line the map does not use is read too: the eye line at 0.3 for 6 frames', () => {
      const pose = poseDoc(T, (i, j) => {
        if (i < 5 || i > 10) return;
        const nose = j.nose!.at as Pt;
        j.r_eye = { state: 'observed', at: add(nose, [-1.8, -5]), score: 0.9 };
        j.l_eye = { state: 'observed', at: add(nose, [1.8, -5]), score: 0.9 };
      });
      const c = setup({ pose });
      const r = retarget(c);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([
        'TURN   line "eye" (r_eye → l_eye) frames 5–10 (t=0.167–0.333s): 0.200s picture length down to 0.30 of its median, under 0.5, ≥ 0.15s — the body or head turned, a pose the rig cannot draw',
      ]);
    }, SLOW);
  });

  describe('uncovered folds', () => {
    /** The right forearm folded back on frames 6–9. */
    const HARD: Motion = { ...BASE, rf: (i) => (i >= 6 && i <= 9 ? BASE.ru(i) + 170 : BASE.rf(i)) };
    /** A key skeleton within 10° of frames 6 and 7 only (frame 8 is 12° off, 9 is 20°). */
    const folded = keySkeleton(172, 342);
    const MESH_RIG: RigOpts = { mesh: true, extra: { ...ALT_RIG.extra, arm_mesh: { arm_mesh_up: { image: 'seg.png', x: 30, y: 0, rotation: 90 } } }, extraSlots: ALT_RIG.extraSlots };
    const foldTimes = (r: Ran): number[] => {
      const l = linesOf(r, 'FOLD').find((x) => x.includes('"arm_mesh"'));
      return l === undefined ? [] : l.split('t=')[1]!.split(', ').flatMap((s) => {
        const [a, b] = s.split('–').map(Number);
        const ts: number[] = [];
        for (let t = a!; t <= (b ?? a!) + 1e-9; t += 0.125) ts.push(Math.round(t * 1000) / 1000);
        return ts;
      });
    };

    test('control: with no switch the mesh folds on frames 6–9, and every fold is uncovered', () => {
      const c = setup({ rig: MESH_RIG, pose: poseDoc(HARD) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.status).toBe(0);
      expect(foldTimes(r)).toEqual([0.75, 0.875, 1, 1.125]);
      expect(legacyReportRows(reportOf(report).uncovered, ['domain'])).toEqual([{ slot: 'arm_mesh', attachment: 'arm_mesh', chains: ['arm_r'], times: [0.75, 0.875, 1, 1.125] }]);
      // No map alternates, no UNCOVERED lines.
      expect(linesOf(r, 'UNCOVERED')).toEqual([]);
    }, SLOW);

    test('the folding mesh replaced on frames 6–7: rigc reads no fold there, and the folds on 8–9 are uncovered', () => {
      const set = { name: 'folded', slots: { arm_mesh: 'arm_mesh_up' }, chains: ['arm_r'], pose: folded };
      const c = setup({ rig: MESH_RIG, map: altMap(set), pose: poseDoc(HARD) });
      const report = join(c.dir, 'report.json');
      // Kept where the selection puts it (--switch-at first): what is read here is the coverage, not the timing.
      const r = retarget(c, ['--report', report, '--switch-tolerance', '10', '--switch-at', 'first']);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH')[0]).toContain('frames 6–7');
      expect(foldTimes(r)).toEqual([1, 1.125]);
      expect(legacyReportRows(reportOf(report).uncovered, ['domain'])).toEqual([{ slot: 'arm_mesh', attachment: 'arm_mesh', chains: ['arm_r'], times: [1, 1.125] }]);
      expect(linesOf(r, 'UNCOVERED')).toEqual(['UNCOVERED mesh "arm_mesh" (slot "arm_mesh"; chains arm_r) folds with no switch covering it on 2 frame(s): t=1.000–1.125']);
    }, SLOW);

    test('the folding mesh hidden by a set that shows another slot: no fold read on its span either', () => {
      const c = setup({ rig: MESH_RIG, map: altMap(up({ hides: ['arm_mesh'], pose: folded })), pose: poseDoc(HARD) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report, '--switch-tolerance', '10', '--switch-at', 'first']);
      expect(r.status).toBe(0);
      expect(slotTracks(c.out).map((t) => t.slot)).toEqual(['sleeve_r0', 'cap_r', 'arm_mesh']);
      expect(foldTimes(r)).toEqual([1, 1.125]);
      expect(legacyReportRows(reportOf(report).uncovered, ['domain'])).toEqual([{ slot: 'arm_mesh', attachment: 'arm_mesh', chains: ['arm_r'], times: [1, 1.125] }]);
    }, SLOW);
  });
});
