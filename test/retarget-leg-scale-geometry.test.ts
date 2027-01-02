import {
  afterEach,
  describe,
  expect,
  test,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  join,
  poseRawAnimation,
  ROOT,
  MUTANTS,
  SLOW,
  type Pt,
  made,
  type BoneSpec,
  type Motion,
  BASE,
  dir,
  poseDoc,
  cli,
  setup,
  retarget,
  fails,
  loadBuild,
  byName,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('leg-scale (#148): one straight length per segment for both legs, so consecutive landings on opposite feet place the hip at the same height', () => {
  const N = 24;
  const DT = 1 / 24;
  const THIGH = 90;
  const SHIN = 90;
  const BONE_LEN = 150;

  /**
   * Two consecutive landings on opposite feet (`r` on frames 0–3, flight on 4–9, `l` on frames 10–13, flight on 14–19, `r` on 20–23):
   * - On right-support frames (`0–3, 20–23`), `r_ankle` is at identical detector pixel distance (`141 px` below `r_hip`: thigh `76 px`, shin `65 px`), while on flight frames (`4–9, 14–19`) the right leg kicks out to `80 + 70 = 150 px`, giving right thigh/shin a 95th-percentile straight length of `80 px` / `70 px`.
   * - The left leg (`l`) reaches only `76 + 65 = 141 px` at its peak and lands at the exact same `141 px` pixel distance on `10–13` (`76 px` thigh, `65 px` shin).
   * With shared straight length (#148), both legs divide by `80 px` (thigh) and `70 px` (shin), so both landings place the hip at the exact same height (`141.00 u` above the floor). With per-side denominators, `l` gets `scale = 1.0` (`150.00 u`) while `r` gets `scale = 141 / 150 = 0.94` (`141.00 u`), creating a `9.00 u` (`6.0%`) alternating landing height step.
   */
  function asymmetricPeakSymmetricLandingPose(): Record<string, unknown> {
    const motion: Motion = {
      ...BASE,
      n: N,
      dt: DT,
      trunk: () => 90,
      rt: () => THIGH,
      rs: () => SHIN,
      lt: () => THIGH,
      ls: () => SHIN,
      hip: (i) => {
        const flight = (i >= 4 && i <= 9) || (i >= 14 && i <= 19);
        return [0, flight ? -30 : 0];
      },
    };
    return poseDoc(motion, (i, j) => {
      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      const rSupport = i <= 3 || i >= 20;
      const lSupport = i >= 10 && i <= 13;
      const flight = !rSupport && !lSupport;
      // Right leg: 76 + 65 = 141 px on support (0..3, 20..23) and during left support (lifted to 110 px); 80 + 70 = 150 px in flight (8 frames = 33% of 24 -> 95th percentile is 80 / 70).
      if (rSupport) {
        j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 76], score: 0.9 };
        j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 141], score: 0.9 };
      } else if (flight) {
        j.r_knee = { state: 'observed', at: [rHip[0] + 64, rHip[1] + 48], score: 0.9 }; // hypot(64, 48) = 80
        j.r_ankle = { state: 'observed', at: [rHip[0] + 64 + 56, rHip[1] + 48 + 42], score: 0.9 }; // hypot(56, 42) = 70
      } else {
        j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 55], score: 0.9 };
        j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 110], score: 0.9 };
      }

      // Left leg: never exceeds 76 + 65 = 141 px; on left support (10..13), identical vertical 76 + 65 = 141 px as right support!
      if (lSupport) {
        j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 76], score: 0.9 };
        j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 141], score: 0.9 };
      } else if (flight) {
        j.l_knee = { state: 'observed', at: [lHip[0] + 60.8, lHip[1] + 45.6], score: 0.9 }; // hypot = 76
        j.l_ankle = { state: 'observed', at: [lHip[0] + 60.8 + 52, lHip[1] + 45.6 + 39], score: 0.9 }; // hypot = 65
      } else {
        j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 55], score: 0.9 };
        j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 110], score: 0.9 };
      }
    });
  }

  test('shares the larger 95th-percentile straight length across both legs so consecutive landings on opposite feet place the hip at the same height', () => {
    const c = setup({ pose: asymmetricPeakSymmetricLandingPose() });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.5,1.5', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('larger 95th percentile of 24 frames, both legs');

    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      legScale: Array<{ bone: string; straight: number }>;
    };
    const byBone = new Map(rep.legScale.map((s) => [s.bone, s.straight]));
    expect(byBone.get('leg_r0')).toBeCloseTo(80, 3);
    expect(byBone.get('leg_l0')).toBeCloseTo(80, 3);
    expect(byBone.get('leg_r1')).toBeCloseTo(70, 3);
    expect(byBone.get('leg_l1')).toBeCloseTo(70, 3);

    const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const hipY0 = byName(poses[0]!.bones).get('hip')!.worldY;
    const hipY10 = byName(poses[10]!.bones).get('hip')!.worldY;
    expect(Math.abs(hipY0 - hipY10) / BONE_LEN).toBeLessThan(0.01);
  }, SLOW);

  test('mutant (per-side): taking each leg\'s 95th percentile separately gives opposite landings different hip heights', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm148-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-legs.ts');
      const from = 'const ls = legScaleOf(seg.lengths, limits, straightByKind.get(seg.kind)! * rigShareOf(seg));';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const ls = legScaleOf(seg.lengths, limits, seg.ownStraight);'));

      const cMut = setup({ pose: asymmetricPeakSymmetricLandingPose() });
      const rMut = retarget(cMut, ['--leg-scale', '0.5,1.5', '--plant-feet'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);

      const poses = poseRawAnimation(loadBuild(cMut.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const hipY0 = byName(poses[0]!.bones).get('hip')!.worldY;
      const hipY10 = byName(poses[10]!.bones).get('hip')!.worldY;
      const diff = Math.abs(hipY10 - hipY0);
      console.log(`  mutant "per-side": landing hipY0=${hipY0.toFixed(2)}u vs hipY10=${hipY10.toFixed(2)}u, diff=${diff.toFixed(2)}u (${((diff / BONE_LEN) * 100).toFixed(2)}% > 1%)`);
      expect(diff / BONE_LEN).toBeGreaterThan(0.05);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('leg-scale (#153): respect noScale and noScaleOrReflection inheritance when solving a leg segment under a scaled parent', () => {
  /** A 16-frame pose where the right thigh shortens to ~0.75 of straight on frame 15 while the right shin turns 45° across it. */
  function foreshortenedPose(): Record<string, unknown> {
    return poseDoc(BASE, (i, j) => {
      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 80], score: 0.9 };
      j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 150], score: 0.9 };
      if (i < 15) {
        j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 80], score: 0.9 };
        j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 150], score: 0.9 };
      } else {
        j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 60], score: 0.9 };
        j.r_ankle = { state: 'observed', at: [rHip[0] - 45, rHip[1] + 105], score: 0.9 };
      }
    });
  }

  test('lands scale, angle and ankle under direct noScale / noScaleOrReflection and under an unmapped noScale control bone (dense and --reduce)', () => {
    for (const mode of ['noScale', 'noScaleOrReflection', 'ctl-noScale'] as const) {
      const c = setup({
        pose: foreshortenedPose(),
        rig: {
          bones: (bs) => {
            if (mode !== 'ctl-noScale') {
              return bs.map((b) => (b.name === 'leg_r1' || b.name === 'leg_l1' ? { ...b, inherit: mode } : b));
            }
            const out: BoneSpec[] = [];
            for (const b of bs) {
              if (b.name === 'leg_r1' || b.name === 'leg_l1') {
                const ctl = `${b.name}_ctl`;
                out.push({ name: ctl, parent: b.parent, x: b.x, y: b.y, rotation: b.rotation, length: 0, inherit: 'noScale' });
                out.push({ ...b, parent: ctl, x: 0, y: 0, rotation: 0, inherit: 'normal' });
              } else {
                out.push(b);
              }
            }
            return out;
          },
        },
      });
      for (const extra of [[], ['--reduce', '0.5']]) {
        const report = join(c.dir, `report_${mode}_${extra.length}.json`);
        const r = retarget(c, ['--leg-scale', '0.55,1.05', '--plant-feet', '--report', report, ...extra]);
        expect(r.stderr).toBe('');
        expect(r.status).toBe(0);
        const rep = JSON.parse(readFileSync(report, 'utf8')) as {
          landings: Array<{ bone: string; kind: string; worst: number; tolerance: number }>;
          shear: Array<{ bone: string; shear: number }>;
        };
        for (const l of rep.landings) expect(l.worst).toBeLessThanOrEqual(l.tolerance);
        const shinShear = rep.shear.find((s) => s.bone === 'leg_r1')!;
        expect(shinShear.shear).toBeLessThan(1e-3);
      }
    }
  }, SLOW);

  test('mutant (ignore-noscale): treating a noScale shin as normal divides by the stripped parent scale and fails POSE_LANDS', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm153-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs-path.ts');
      const from = "const noScale = rb.inherit === 'noScale' || rb.inherit === 'noScaleOrReflection' ? rb.inherit : null;";
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const noScale = null;'));

      const cMut = setup({
        pose: foreshortenedPose(),
        rig: {
          bones: (bs) => bs.map((b) => (b.name === 'leg_r1' || b.name === 'leg_l1' ? { ...b, inherit: 'noScale' } : b)),
        },
      });
      const rMut = retarget(cMut, ['--leg-scale', '0.55,1.05', '--plant-feet'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(1);
      expect(rMut.stderr).toContain('POSE_LANDS: bone "leg_r1" scale');
      expect(rMut.stderr).toContain('POSE_LANDS: bone "leg_r1:tip" ankle');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
