import {
  afterEach,
  describe,
  expect,
  test,
  createHash,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  join,
  poseRawAnimation,
  clean,
  readPoseSequence,
  writePoseSequence,
  ROOT,
  CLI,
  MUTANTS,
  RAD,
  SLOW,
  type Pt,
  wrap,
  made,
  tempDir,
  type RigOpts,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  SCALE,
  dir,
  add,
  poseDoc,
  cleanedDoc,
  type Ran,
  cli,
  type Case,
  setup,
  retarget,
  fails,
  linesOf,
  loadBuild,
  byName,
  motionOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#225: per-leg setup-weighted straight length and clamped asked values in report', () => {
  const N = 24;
  const DT = 1 / 24;

  function makeAsymmetricLegCase() {
    const motion: Motion = {
      ...BASE,
      n: N,
      dt: DT,
      trunk: () => 90,
      rt: () => -90,
      rs: () => -90,
      lt: () => -90,
      ls: () => -90,
      hip: () => [0, 0],
    };
    const pose = poseDoc(motion, (i, j) => {
      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      if (i < 6) {
        // Left leg starts lower (150 px vs right 146 px) so left leg supports continuously from frame 0.
        j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 80], score: 0.9 };
        j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 150], score: 0.9 };
        j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 78], score: 0.9 };
        j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 146], score: 0.9 };
      } else if (i < 18) {
        // Both legs straight at 80 + 70 = 150 px for 12/24 frames -> P95 straight is 80 / 70 px on both sides.
        j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 80], score: 0.9 };
        j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 150], score: 0.9 };
        j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 80], score: 0.9 };
        j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 150], score: 0.9 };
      } else {
        // On frames 18..23, left leg supports at 76.0 + 67.2 = 143.2 px while right leg lifts by 9.4 px (133.8 px: thigh 78.8 px, shin 55.0 px).
        j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 76.0], score: 0.9 };
        j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 143.2], score: 0.9 };
        j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 78.8], score: 0.9 };
        j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 133.8], score: 0.9 };
      }
    });
    // Setup rig has asymmetric legs: left leg 81.2 + 70.5 = 151.7 u (+2.29% longer than right leg 78.8 + 69.5 = 148.3 u).
    return setup({
      rig: {
        bones: (bs) =>
          bs.map((b) => {
            if (b.name === 'leg_r0') return { ...b, rotation: -90, length: 78.8 };
            if (b.name === 'leg_r1') return { ...b, x: 78.8, rotation: 0, length: 69.5 };
            if (b.name === 'leg_l0') return { ...b, rotation: -90, length: 81.2 };
            if (b.name === 'leg_l1') return { ...b, x: 81.2, rotation: 0, length: 70.5 };
            return b;
          }),
      },
      map: {
        ...baseMap(),
        chains: baseChains().map((ch) => (ch.name === 'leg_r' ? { ...ch, bend: 'free' } : ch)),
      },
      pose,
    });
  }

  function liftRatioOnSpan(buildDir: string): number {
    const doc = loadBuild(buildDir);
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const ratios: number[] = [];
    const seqLift = 9.4; // 143.2 - 133.8 px (rig mean leg 150u / sequence straight leg 150px = 1.0 u/px)
    for (let i = 18; i < N; i++) {
      const b = byName(poses[i]!.bones);
      const rShin = b.get('leg_r1')!;
      const lShin = b.get('leg_l1')!;
      const rAnkleY = rShin.worldY + rShin.c * 69.5;
      const lAnkleY = lShin.worldY + lShin.c * 70.5;
      ratios.push((rAnkleY - lAnkleY) / seqLift);
    }
    ratios.sort((a, b) => a - b);
    return ratios[Math.floor(ratios.length / 2)]!;
  }

  test('weights reference straight length by each leg segment\'s setup bone share and records clamped asked values in LEG-SCALE and report.json', () => {
    const c = makeAsymmetricLegCase();
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.04', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const legLines = linesOf(r, 'LEG-SCALE');
    expect(legLines[0]).toContain('chain "leg_r" bone "leg_r0" (r_hip → r_knee): straight length 78.8px');
    expect(legLines[1]).toContain('chain "leg_r" bone "leg_r1" (r_knee → r_ankle): straight length 69.5px');
    expect(legLines[1]).toContain('6 frame(s) under 0.8, clamped (frames 18–23) (asked 0.791)');
    expect(legLines[2]).toContain('chain "leg_l" bone "leg_l0" (l_hip → l_knee): straight length 81.2px');
    expect(legLines[3]).toContain('chain "leg_l" bone "leg_l1" (l_knee → l_ankle): straight length 70.5px');

    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      legScale: Array<{
        bone: string;
        straight: number;
        clamped: Array<{ frames: [number, number]; times: [number, number]; limit: 'low' | 'high'; asked: { min: number; max: number } }>;
      }>;
    };
    const r0 = rep.legScale.find((s) => s.bone === 'leg_r0')!;
    const r1 = rep.legScale.find((s) => s.bone === 'leg_r1')!;
    const l0 = rep.legScale.find((s) => s.bone === 'leg_l0')!;
    const l1 = rep.legScale.find((s) => s.bone === 'leg_l1')!;
    expect(r0.straight).toBeCloseTo(78.8, 3);
    expect(r1.straight).toBeCloseTo(69.5, 3);
    expect(l0.straight).toBeCloseTo(81.2, 3);
    expect(l1.straight).toBeCloseTo(70.5, 3);
    expect(r1.clamped).toHaveLength(1);
    expect(r1.clamped[0]!.frames).toEqual([18, 23]);
    expect(r1.clamped[0]!.limit).toBe('low');
    expect(r1.clamped[0]!.times[0]).toBeCloseTo(18 * DT, 5);
    expect(r1.clamped[0]!.times[1]).toBeCloseTo(23 * DT, 5);
    expect(r1.clamped[0]!.asked.min).toBeCloseTo(55.0 / 69.5, 6);
    expect(r1.clamped[0]!.asked.max).toBeCloseTo(55.0 / 69.5, 6);

    const ratio = liftRatioOnSpan(c.build);
    expect(ratio).toBeCloseTo(8.8 / 9.4, 3);
    expect(ratio).toBeGreaterThanOrEqual(0.85);
    expect(ratio).toBeLessThanOrEqual(1.15);

    // Mutant (Bar 3): pooling the straight reference length across both legs without setup-bone weighting pushes the lifted foot ratio past 1.15.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm225-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const pRet = join(d, 'src', 'retarget-legs.ts');
      const srcRet = readFileSync(pRet, 'utf8');
      const fromRet = 'const ls = legScaleOf(seg.lengths, limits, straightByKind.get(seg.kind)! * rigShareOf(seg));';
      expect(srcRet.split(fromRet)).toHaveLength(2);
      writeFileSync(pRet, srcRet.replace(fromRet, 'const ls = legScaleOf(seg.lengths, limits, straightByKind.get(seg.kind)!);'));

      const cMut = makeAsymmetricLegCase();
      const rMut = retarget(cMut, ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.04'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const ratioMut = liftRatioOnSpan(cMut.build);
      expect(ratioMut).toBeGreaterThan(1.15);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('crouch-invariant per-frame figure scale across support spans (#226)', () => {
  const N = 180;
  const DT = 1 / 24;
  const spans = [
    { idx: 1, side: 'l' as const, a: 0, b: 35 },
    { idx: 2, side: 'r' as const, a: 36, b: 59 },
    { idx: 3, side: 'l' as const, a: 60, b: 109 },
    { idx: 4, side: 'r' as const, a: 110, b: 149 },
    { idx: 5, side: 'l' as const, a: 150, b: 179 },
  ];

  function crouchDancePose(): Record<string, unknown> {
    const m: Motion = {
      ...BASE,
      n: N,
      dt: DT,
      trunk: () => 90,
      rt: () => -90,
      rs: () => -90,
      lt: () => -90,
      ls: () => -90,
      hip: () => [0, 0],
    };
    return poseDoc(m, (i, j) => {
      // Clip-wide camera scale grows +25% across the sequence so 5-series consensus exceeds ±2%.
      const camZ = 1.0 + (0.25 * i) / (N - 1);
      const sp = spans.find((s) => i >= s.a && i <= s.b)!;
      const u = (i - sp.a) / Math.max(1, sp.b - sp.a);
      // Support leg foreshortens in the interior of spans 2-5 (after the 3-frame plant blend) and stands straight at the span edges.
      let legFrac = 1.0;
      let headDrop = 0;
      if (sp.idx === 2) {
        legFrac = u >= 0.25 && u <= 0.65 ? 0.9 : 1.0;
        headDrop = u >= 0.25 && u <= 0.65 ? 10 : 0;
      } else if (sp.idx === 3) {
        // Span 3 has a deep crouch followed by pre-jump extension where nose rises while straight segment length stays constant.
        legFrac = u >= 0.2 && u <= 0.55 ? 0.84 : 1.0;
        headDrop = u >= 0.2 && u <= 0.55 ? 32 : u >= 0.75 ? -22 : 0;
      } else if (sp.idx === 4) {
        legFrac = u >= 0.25 && u <= 0.65 ? 0.86 : 1.0;
        headDrop = u >= 0.25 && u <= 0.65 ? 14 : 0;
      } else if (sp.idx === 5) {
        legFrac = u >= 0.25 && u <= 0.65 ? 0.92 : 1.0;
        headDrop = u >= 0.25 && u <= 0.65 ? 8 : 0;
      }
      const floorY = 350 * camZ;
      const supLen = 150 * camZ * legFrac;
      const freeLift = 12 * camZ;
      const mhY = floorY - supLen;
      const rHipX = -15 * camZ;
      const lHipX = 15 * camZ;
      j.r_hip = { state: 'observed', at: [rHipX, mhY], score: 0.95 };
      j.l_hip = { state: 'observed', at: [lHipX, mhY], score: 0.95 };
      const setLeg = (side: 'r' | 'l', x: number, ankleY: number) => {
        const thigh = (80 / 150) * (ankleY - mhY);
        j[`${side}_knee`] = { state: 'observed', at: [x, mhY + thigh], score: 0.95 };
        j[`${side}_ankle`] = { state: 'observed', at: [x, ankleY], score: 0.95 };
      };
      if (sp.side === 'l') {
        setLeg('l', lHipX, floorY);
        setLeg('r', rHipX, floorY - freeLift);
      } else {
        setLeg('r', rHipX, floorY);
        setLeg('l', lHipX, floorY - freeLift);
      }
      const trunkLen = 100 * camZ;
      const shY = mhY - trunkLen;
      j.neck = { state: 'observed', at: [0, shY], score: 0.95 };
      j.r_shoulder = { state: 'observed', at: [-25 * camZ, shY], score: 0.95 };
      j.l_shoulder = { state: 'observed', at: [25 * camZ, shY], score: 0.95 };
      j.r_elbow = { state: 'observed', at: [-25 * camZ, shY + 45 * camZ], score: 0.95 };
      j.l_elbow = { state: 'observed', at: [25 * camZ, shY + 45 * camZ], score: 0.95 };
      j.r_wrist = { state: 'observed', at: [-25 * camZ, shY + 85 * camZ], score: 0.95 };
      j.l_wrist = { state: 'observed', at: [25 * camZ, shY + 85 * camZ], score: 0.95 };
      const noseY = shY - 30 * camZ + headDrop * camZ;
      j.nose = { state: 'observed', at: [0, noseY], score: 0.95 };
      j.r_eye = { state: 'observed', at: [-6 * camZ, noseY - 5 * camZ], score: 0.95 };
      j.l_eye = { state: 'observed', at: [6 * camZ, noseY - 5 * camZ], score: 0.95 };
      j.r_ear = { state: 'observed', at: [-12 * camZ, noseY - 5 * camZ], score: 0.95 };
      j.l_ear = { state: 'observed', at: [12 * camZ, noseY - 5 * camZ], score: 0.95 };
    });
  }

  function spanHipVerticalRatios(buildDir: string, pose: Record<string, unknown>): Map<string, number> {
    const doc = loadBuild(buildDir);
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const frames = (pose.frames as Array<{ people: Array<{ joints: Record<string, { at: Pt }> }> }>).map((f) => f.people[0]!.joints);
    const rigL = 150;
    const seqL = 150 * 1.07;
    const out = new Map<string, number>();
    for (const sp of spans.slice(1)) {
      const ankJ = `${sp.side}_ankle`;
      const shinB = sp.side === 'l' ? 'leg_l1' : 'leg_r1';
      const rv: number[] = [];
      const sv: number[] = [];
      for (let i = sp.a; i <= sp.b; i++) {
        const b = byName(poses[i]!.bones);
        const r0 = b.get('leg_r0')!;
        const l0 = b.get('leg_l0')!;
        const shin = b.get(shinB)!;
        const footY = shin.worldY + shin.c * 70;
        const midHipY = (r0.worldY + l0.worldY) / 2;
        rv.push((midHipY - footY) / rigL);
        const j = frames[i]!;
        const seqMidHipY = (j.r_hip!.at[1] + j.l_hip!.at[1]) / 2;
        sv.push((j[ankJ]!.at[1] - seqMidHipY) / seqL);
      }
      const wr = Math.max(...rv) - Math.min(...rv);
      const ws = Math.max(...sv) - Math.min(...sv);
      out.set(`span ${sp.idx}`, wr / ws);
    }
    return out;
  }

  test('keeps hip-vertical amplitude ratio within 0.85..1.15 on spans 2..5; mutant restoring vertical ankle-nose height fails on span 3 by name', () => {
    const pose = crouchDancePose();
    const c = setup({ pose });
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const ratios = spanHipVerticalRatios(c.build, pose);
    for (const name of ['span 2', 'span 3', 'span 4', 'span 5']) {
      const v = ratios.get(name)!;
      expect(v, `${name} hip-vertical ratio ${v.toFixed(3)} must be in 0.85..1.15`).toBeGreaterThanOrEqual(0.85);
      expect(v, `${name} hip-vertical ratio ${v.toFixed(3)} must be in 0.85..1.15`).toBeLessThanOrEqual(1.15);
    }

    // Mutant (Bar 3): restoring vertical ankle-to-nose height shrinks continuousScale in the crouch and stretches it before takeoff, dropping span 3 below 0.85.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm226-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const pRet = join(d, 'src', 'retarget-camera.ts');
      const srcRet = readFileSync(pRet, 'utf8');
      const fromRet = 'const segH =';
      expect(srcRet.split(fromRet)).toHaveLength(2);
      writeFileSync(
        pRet,
        srcRet.replace(
          fromRet,
          "const top = heldPt('nose') ?? heldPt('neck'); if (top !== null) { const h = ar.map((r, i) => Math.max(r[1], al[i]![1]) - top[i]![1]); if (h.every((v) => v > 1e-6)) return h; }\n          const segH =",
        ),
      );

      const cMut = setup({ pose });
      const rMut = retarget(cMut, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutRatios = spanHipVerticalRatios(cMut.build, pose);
      const span3Mut = mutRatios.get('span 3')!;
      expect(span3Mut, `mutant span 3 hip-vertical ratio ${span3Mut.toFixed(3)} must fail (< 0.85)`).toBeLessThan(0.85);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('continuous figure scale across inter-span airborne gaps (#231)', () => {
  const N = 240;
  const DT = 1 / 24;

  function jumpLandingPose(): Record<string, unknown> {
    const m: Motion = {
      ...BASE,
      n: N,
      dt: DT,
      trunk: () => 90,
      rt: () => -90,
      rs: () => -90,
      lt: () => -90,
      ls: () => -90,
      hip: () => [0, 0],
    };
    const doc = poseDoc(m, (i, j) => {
      // Span 1 [0..70] at camZ = 1.000; Span 2 [71..145] at camZ = 1.145;
      // airborne jump [146..150] at camZ = 1.197; Span 3 [151..239] at camZ = 1.258
      // with an 18-frame landing crouch (legFrac = 0.85) before standing upright on 169..239.
      const camZ = i <= 70 ? 1.0 : i <= 145 ? 1.145 : i <= 150 ? 1.197 : 1.258;
      let legFrac = 1.0;
      let jumpLift = 0;
      if (i >= 146 && i <= 150) {
        jumpLift = 35 * camZ;
        legFrac = 1.0;
      } else if (i >= 151 && i <= 168) {
        legFrac = 0.85;
      }
      const floorY = 380;
      const ankY = floorY - jumpLift;
      const supLen = 150 * camZ * legFrac;
      const mhY = ankY - supLen;
      const rHipX = -15 * camZ;
      const lHipX = 15 * camZ;
      j.r_hip = { state: 'observed', at: [rHipX, mhY], score: 0.95 };
      j.l_hip = { state: 'observed', at: [lHipX, mhY], score: 0.95 };
      const setLeg = (side: 'r' | 'l', x: number, ay: number) => {
        const thigh = (80 / 150) * (ay - mhY);
        j[`${side}_knee`] = { state: 'observed', at: [x, mhY + thigh], score: 0.95 };
        j[`${side}_ankle`] = { state: 'observed', at: [x, ay], score: 0.95 };
      };
      if (i <= 70) {
        setLeg('l', lHipX, ankY);
        setLeg('r', rHipX, ankY - 5 * camZ);
      } else if (i <= 145) {
        setLeg('r', rHipX, ankY);
        setLeg('l', lHipX, ankY - 5 * camZ);
      } else if (i <= 150) {
        setLeg('l', lHipX, ankY);
        setLeg('r', rHipX, ankY);
      } else {
        setLeg('l', lHipX, ankY);
        setLeg('r', rHipX, ankY - 5 * camZ);
      }
      const shY = mhY - 100 * camZ;
      j.neck = { state: 'observed', at: [0, shY], score: 0.95 };
      j.r_shoulder = { state: 'observed', at: [-25 * camZ, shY], score: 0.95 };
      j.l_shoulder = { state: 'observed', at: [25 * camZ, shY], score: 0.95 };
      j.r_elbow = { state: 'observed', at: [-25 * camZ, shY + 45 * camZ], score: 0.95 };
      j.l_elbow = { state: 'observed', at: [25 * camZ, shY + 45 * camZ], score: 0.95 };
      j.r_wrist = { state: 'observed', at: [-25 * camZ, shY + 85 * camZ], score: 0.95 };
      j.l_wrist = { state: 'observed', at: [25 * camZ, shY + 85 * camZ], score: 0.95 };
      const noseY = shY - 30 * camZ;
      j.nose = { state: 'observed', at: [0, noseY], score: 0.95 };
      j.r_eye = { state: 'observed', at: [-6 * camZ, noseY - 5 * camZ], score: 0.95 };
      j.l_eye = { state: 'observed', at: [6 * camZ, noseY - 5 * camZ], score: 0.95 };
      j.r_ear = { state: 'observed', at: [-12 * camZ, noseY - 5 * camZ], score: 0.95 };
      j.l_ear = { state: 'observed', at: [12 * camZ, noseY - 5 * camZ], score: 0.95 };
    });
    return cleanedDoc(doc);
  }

  test('ramps figure scale across an airborne gap into the landing support span with 0% landing-frame scale step; mutant without gap ramp steps > 4% at landing', () => {
    const pose = jumpLandingPose();
    const c = setup({ pose });
    const camPath = join(c.dir, 'camera.json');
    const repPath = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--camera', camPath, '--report', repPath]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const rep = JSON.parse(readFileSync(repPath, 'utf8')) as { feet: { supports: Array<{ frames: [number, number] }> } };
    const landSpan = rep.feet.supports.find((sp) => sp.frames[0] >= 151)!;
    const land = landSpan.frames[0];
    const cam = JSON.parse(readFileSync(camPath, 'utf8')) as { frames: Array<{ s: number }> };
    const landingStep = Math.abs(cam.frames[land]!.s - cam.frames[land - 1]!.s) / cam.frames[land - 1]!.s;
    expect(landingStep).toBeLessThan(0.001);

    // Mutant: removing the inter-span gap ramp leaves the airborne gap as a flat plateau that locks as a false frozen span and steps > 4% on landing.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm231-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const pRet = join(d, 'src', 'retarget-camera.ts');
      const srcRet = readFileSync(pRet, 'utf8');
      const fromRet = 'if (a <= b && ms[k + 1]! > ms[k]!) {';
      expect(srcRet.split(fromRet)).toHaveLength(2);
      writeFileSync(pRet, srcRet.replace(fromRet, 'if (false) {'));

      const cMut = setup({ pose });
      const camMutPath = join(cMut.dir, 'camera.json');
      const rMut = retarget(
        cMut,
        ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--camera', camMutPath],
        join(d, 'cli.ts'),
      );
      expect(rMut.status).toBe(0);
      const camMut = JSON.parse(readFileSync(camMutPath, 'utf8')) as { frames: Array<{ s: number }> };
      const mutLandingStep = Math.abs(camMut.frames[land]!.s - camMut.frames[land - 1]!.s) / camMut.frames[land - 1]!.s;
      expect(mutLandingStep).toBeGreaterThan(0.04);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#237: --stance and --leg-scale name their unit, and LEG-SCALE and STANCE say what the clamp did to the free ankle', () => {
  const THIGH = -95;
  const SHIN = -97;
  const N = 24;
  const DT = 1 / 24;
  /** The left leg's picture length, of straight: 1, folding to 0.69 on frame 12 (collinear), so its ankle rises 0.31 of the leg; no frame sits on the 0.85 floor (frame 8: 0.845). */
  const fL = (i: number): number => (i < 6 || i > 18 ? 1 : 1 - 0.31 * Math.sin(((i - 6) / 12) * Math.PI));
  const STILL: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };
  /** The rig leg's vertical extent along the pose's angles, units (80 and 70 at −95° and −97°); the left rig leg at setup is straight, 150 units. */
  const WY = Math.abs(80 * Math.sin(THIGH * RAD) + 70 * Math.sin(SHIN * RAD));
  const RIG_LEG = 150;
  function liftPose(): Record<string, unknown> {
    return poseDoc(STILL, (i, j) => {
      const hip = j.l_hip!.at as Pt;
      const knee = add(hip, dir(THIGH, 80 * fL(i)));
      j.l_knee = { state: 'observed', at: knee, score: 0.9 };
      j.l_ankle = { state: 'observed', at: add(knee, dir(SHIN, 70 * fL(i))), score: 0.9 };
    });
  }
  type Shift = { units: number; legLengths: number } | null;
  type Free = { side: string; frames: Array<[number, number]>; count: number; above: Shift; below: Shift };
  type Rep = {
    legScale: Array<{ bone: string; straight: number; limits: [number, number]; ratio: { min: number; median: number; max: number }; free?: Free }>;
    feet: { legLength: { r: number; l: number }; straight: { r: number; l: number }; rigLeg: { r: number; l: number }; segments: Array<{ bone: string; straight: number; ratio: { min: number; median: number; max: number } }> };
    stance: { tolerance: number; runs: Array<{ state: string; side: string; frames: [number, number]; absorbed?: true; moved?: Free }> };
  };
  const run = (extra: string[], cliPath = CLI) => {
    const c = setup({ pose: liftPose() });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, [...extra, '--report', report], cliPath);
    return { c, r, rep: r.status === 0 ? (JSON.parse(readFileSync(report, 'utf8')) as Rep) : null };
  };
  const FLAGS = ['--leg-scale', '0.85,1.05', '--plant-feet', '--stance', '0.07'];
  /** numpy's linear percentile, independent of src/. */
  const pct = (xs: number[], q: number): number => {
    const s = [...xs].sort((a, b) => a - b);
    const pos = q * (s.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(s.length - 1, lo + 1);
    return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
  };

  test('LEG-SCALE names its unit in px and in FEET\'s leg length, and prints what the clamps did to the free ankle, derived from the report\'s own fields', () => {
    const { r, rep } = run(FLAGS);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const ls = linesOf(r, 'LEG-SCALE');
    const l0 = rep!.legScale.find((x) => x.bone === 'leg_l0')!;
    const line = ls.find((x) => x.includes('bone "leg_l0"'))!;
    // The straight length against FEET's leg length, and the limits in px — each from the report's fields.
    expect(line).toContain(`straight length ${l0.straight.toFixed(1)}px (larger 95th percentile of ${N} frames, both legs) = ${(l0.straight / rep!.feet.legLength.l).toFixed(3)} of FEET's leg length (median hip → ankle, l ${rep!.feet.legLength.l.toFixed(1)}px)`);
    expect(line).toContain(`scalex keyed in [0.85, 1.05] of the straight length (${(0.85 * l0.straight).toFixed(1)}–${(1.05 * l0.straight).toFixed(1)}px): `);
    // The free ankle: clamped at 0.85 where the picture folds it to fL < 0.85 (frames 8–16), it hangs (0.85 − fL) of the
    // rig leg's vertical extent below the picture's. Recomputed here from the fixture, not from src/.
    const free = l0.free!;
    expect(free.side).toBe('l');
    expect(free.frames).toEqual([[8, 16]]);
    expect(free.count).toBe(9);
    expect(free.above).toBeNull();
    const want = ((0.85 - fL(12)) * WY) / RIG_LEG;
    expect(Math.abs(free.below!.legLengths - want)).toBeLessThan(1e-4);
    expect(rep!.feet.rigLeg.l).toBeCloseTo(RIG_LEG, 3);
    expect(free.below!.legLengths).toBeCloseTo(free.below!.units / rep!.feet.rigLeg.l, 12);
    expect(line).toContain(`; its leg free (the other foot supporting) on 9 of its 9 clamped frame(s) (frames 8–16): the clamps on that leg left the free ankle up to ${free.below!.legLengths.toFixed(4)} leg lengths (${(free.below!.legLengths * rep!.feet.legLength.l).toFixed(1)} px of FEET's) below the picture's (the leg at picture length ÷ straight) (leg lengths: the rig's l leg at setup, thigh origin → ankle, ${rep!.feet.rigLeg.l.toFixed(1)} units)`);
    // The supporting leg is never clamped here: no free clause.
    expect(ls.find((x) => x.includes('bone "leg_r0"'))).not.toContain('free');
  }, SLOW);

  test('STANCE prints its unit in px and as a share of the straight leg, from the report\'s fields; "height kept" is absent on the frames the clamp moved', () => {
    const { r, rep } = run(FLAGS);
    expect(r.status).toBe(0);
    const st = linesOf(r, 'STANCE');
    const { legLength, straight } = rep!.feet;
    const tol = rep!.stance.tolerance;
    expect(st[0]).toBe(`STANCE unit: --stance ${tol} is in FEET's leg length (each side's median picture length hip → ankle, r ${legLength.r.toFixed(1)} / l ${legLength.l.toFixed(1)} px), not a straight length (a 95th percentile, as LEG-SCALE reads a segment's: the straight leg hip → ankle r ${straight.r.toFixed(1)} / l ${straight.l.toFixed(1)} px): ${tol} leg lengths = r ${(tol * legLength.r).toFixed(1)} / l ${(tol * legLength.l).toFixed(1)} px = r ${((tol * legLength.r) / straight.r).toFixed(4)} / l ${((tol * legLength.l) / straight.l).toFixed(4)} of the straight leg`);
    const lifted = rep!.stance.runs.find((x) => x.state === 'lifted' && x.absorbed !== true)!;
    expect(lifted.frames).toEqual([7, 17]);
    expect(lifted.moved!.frames).toEqual([[8, 16]]);
    expect(lifted.moved!.count).toBe(9);
    const line = st.find((x) => x.startsWith('STANCE lifted:'))!;
    expect(line).toContain(`the tolerance ${tol} leg lengths (r ${(tol * legLength.r).toFixed(1)} / l ${(tol * legLength.l).toFixed(1)} px)`);
    expect(line).not.toMatch(/; the pose's height kept$/);
    expect(line).toContain(`the pose's height kept on 2 of its 11 frame(s); on 9 (frames 8–16) --leg-scale's clamps moved the free ankle off it, up to ${lifted.moved!.below!.legLengths.toFixed(4)} leg lengths`);
  }, SLOW);

  test('control: with the floor under the fold (0.5) nothing is clamped, so the lifted run keeps the pose\'s height and says so', () => {
    const { r, rep } = run(['--leg-scale', '0.5,1.05', '--plant-feet', '--stance', '0.07']);
    expect(r.status).toBe(0);
    const lifted = rep!.stance.runs.find((x) => x.state === 'lifted' && x.absorbed !== true)!;
    expect(lifted.moved).toBeUndefined();
    expect(linesOf(r, 'STANCE').find((x) => x.startsWith('STANCE lifted:'))).toMatch(/; the pose's height kept$/);
    for (const l of rep!.legScale) expect(l.free).toBeUndefined();
  }, SLOW);

  test('the FEET segment lines print without --leg-scale, and their min · median · max are recomputed from the sequence; with --leg-scale they are LEG-SCALE\'s', () => {
    const { c, r, rep } = run([]);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'LEG-SCALE')).toEqual([]);
    const doc = JSON.parse(readFileSync(c.pose, 'utf8')) as { frames: Array<{ people: Array<{ joints: Record<string, { at: Pt }> }> }> };
    const at = (i: number, j: string) => doc.frames[i]!.people[0]!.joints[j]!.at;
    const len = (s: 'r' | 'l', a: string, b: string) => doc.frames.map((_, i) => Math.hypot(at(i, `${s}_${b}`)[0] - at(i, `${s}_${a}`)[0], at(i, `${s}_${b}`)[1] - at(i, `${s}_${a}`)[1]));
    const feet = linesOf(r, 'FEET');
    for (const [bone, a, b] of [['leg_r0', 'hip', 'knee'], ['leg_r1', 'knee', 'ankle'], ['leg_l0', 'hip', 'knee'], ['leg_l1', 'knee', 'ankle']] as const) {
      const side = bone.includes('_r') ? 'r' : 'l';
      const straight = Math.max(pct(len('r', a, b), 0.95), pct(len('l', a, b), 0.95));
      const ratio = len(side, a, b).map((x) => x / straight).sort((p, q) => p - q);
      const want = { min: ratio[0]!, median: (ratio[N / 2 - 1]! + ratio[N / 2]!) / 2, max: ratio[N - 1]! };
      const seg = rep!.feet.segments.find((x) => x.bone === bone)!;
      expect(Math.abs(seg.straight - straight)).toBeLessThan(1e-9);
      for (const k of ['min', 'median', 'max'] as const) expect(Math.abs(seg.ratio[k] - want[k])).toBeLessThan(1e-9);
      const line = feet.find((x) => x.includes(`bone "${bone}"`))!;
      expect(line).toContain(`min ${want.min.toFixed(4)} · median ${want.median.toFixed(4)} · max ${want.max.toFixed(4)}`);
    }
    expect(rep!.feet.segments.find((x) => x.bone === 'leg_l0')!.ratio.min).toBeCloseTo(fL(12), 6);
    // With --leg-scale the same reading is LEG-SCALE's straight and ratio.
    const withFlag = run(FLAGS).rep!;
    for (const l of withFlag.legScale) {
      const seg = withFlag.feet.segments.find((x) => x.bone === l.bone)!;
      expect(seg.straight).toBe(l.straight);
      expect(seg.ratio).toEqual(l.ratio);
    }
  }, SLOW);

  test('the readings move no key: motion.json is byte-identical with the reading removed (mutant), and on the public example to its bytes before #237', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm237-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-plant.ts');
      const from = 'if (legScaleOn && feet !== null && legPath !== null && rigLeg !== null';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'if (false && legScaleOn && feet !== null && legPath !== null && rigLeg !== null'));
      const a = run(FLAGS);
      const b = run(FLAGS, join(d, 'cli.ts'));
      expect(b.r.status).toBe(0);
      expect(b.rep!.legScale.some((l) => l.free !== undefined)).toBe(false);
      expect(a.rep!.legScale.some((l) => l.free !== undefined)).toBe(true);
      expect(readFileSync(b.c.out)).toEqual(readFileSync(a.c.out));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
    // The public example, measured at v0.31.1 (47d0575) before #237 with the same flags.
    const BEFORE: Array<[string[], string]> = [
      [[], 'bd1ca2506217c21769169b884a306ad2defabaadecb93abd0572969291aa2e59'],
      [['--leg-scale', '0.8,1.05'], '8c265adfa4afc2608d4cc5c9da85ac2ddc4c3624775e931cb95d69dc693460df'],
      [['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07'], '2f39a35e90cb2e543125a8f2db349bb79babec8d322c3e3fd49417191457dabd'],
    ];
    const ex = join(ROOT, 'examples', 'wave');
    for (const [flags, sha] of BEFORE) {
      const out = join(tempDir(), 'wave.motion.json');
      const r = cli(['retarget', '--rig', join(ex, 'rig'), '--map', join(ex, 'map.json'), '--pose', join(ex, 'pose.json'), '--out', out, ...flags]);
      expect(r.status).toBe(0);
      expect(createHash('sha256').update(readFileSync(out)).digest('hex')).toBe(sha);
    }
  }, SLOW);

  test('mutant: a clamp floor moved by +0.05 moves the printed shortfall by 0.05 of the rig leg\'s vertical extent', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm237f-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs.ts');
      const from = 'const scale = ratio.map((r) => Math.min(Math.max(r, limits[0]), limits[1]));';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const scale = ratio.map((r) => Math.min(Math.max(r, limits[0] + 0.05), limits[1]));'));
      const ok = run(FLAGS).rep!.legScale.find((x) => x.bone === 'leg_l0')!.free!.below!.legLengths;
      const m = run(FLAGS, join(d, 'cli.ts'));
      expect(m.r.status).toBe(0);
      const moved = m.rep!.legScale.find((x) => x.bone === 'leg_l0')!.free!.below!.legLengths;
      console.log(`  mutant "clamp floor +0.05": free ankle shortfall ${ok.toFixed(4)} → ${moved.toFixed(4)} leg lengths`);
      expect(Math.abs(moved - ok - (0.05 * WY) / RIG_LEG)).toBeLessThan(1e-4);
      expect(linesOf(m.r, 'LEG-SCALE').find((x) => x.includes('bone "leg_l0"'))).toContain(`up to ${moved.toFixed(4)} leg lengths`);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('mutant: printing "height kept" without reading the clamp says it on the lifted run the clamp moved, and the STANCE test is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm237k-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'run.ts');
      const from = `if (r.moved === undefined) return "the pose's height kept";`;
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, `return "the pose's height kept";`));
      const m = run(FLAGS, join(d, 'cli.ts'));
      expect(m.r.status).toBe(0);
      expect(m.rep!.stance.runs.find((x) => x.state === 'lifted' && x.absorbed !== true)!.moved!.count).toBe(9);
      expect(linesOf(m.r, 'STANCE').find((x) => x.startsWith('STANCE lifted:'))).toMatch(/; the pose's height kept$/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#242: "in-place" is the sequence\'s property — its supports and its nod are read in place with or without --plant-feet', () => {
  /** One gait cycle, frames; the sequence repeats it CYCLES times, at 24 fps. */
  const C = 24;
  const CYCLES = 7;
  const NN = C * CYCLES;
  /** The loop bar the cycle-1 against cycle-N comparison is held to, degrees on the head's rotate key and world units on its nod. */
  const LOOP_DEG = 0.05;
  const LOOP_UNITS = 0.05;
  const headRig: NonNullable<RigOpts['bones']> = (b) => [
    ...b,
    { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
    { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
    { name: 'eye_r', parent: 'head', x: -6, y: 10 },
    { name: 'eye_l', parent: 'head', x: 6, y: 10 },
  ];
  const mapWithHead = (): Record<string, unknown> => ({
    ...baseMap(),
    chains: [...baseChains(), { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] }],
  });
  const phase = (i: number): number => (2 * Math.PI * (i % C)) / C;
  /**
   * A walk in place, `clean --loop`ed (which writes `"travel": "in-place"`): the hips still, the thighs swinging ±20°
   * a cycle in opposition, so a supporting ankle slides back up to 0.09 leg lengths a frame (past a step's 0.03); the
   * swinging foot lifted up to 10 px; the eyes bobbing 3 px twice a cycle against a still neck (the nod), level.
   */
  function walkInPlace(): Record<string, unknown> {
    const m: Motion = {
      ...BASE,
      n: NN,
      dt: 1 / 24,
      trunk: () => 90,
      ru: () => -100,
      rf: () => -95,
      lu: () => -80,
      lf: () => -85,
      rt: (i) => -90 + 20 * Math.sin(phase(i)),
      rs: (i) => -95 + 20 * Math.sin(phase(i)),
      lt: (i) => -90 - 20 * Math.sin(phase(i)),
      ls: (i) => -90 - 20 * Math.sin(phase(i)),
      hip: () => [0, 0],
    };
    const doc = poseDoc(m, (i, j) => {
      const lift = { r: 10 * Math.max(0, Math.cos(phase(i))), l: 10 * Math.max(0, -Math.cos(phase(i))) };
      for (const s of ['r', 'l'] as const) {
        const a = j[`${s}_ankle`]!.at as Pt;
        j[`${s}_ankle`] = { ...j[`${s}_ankle`], at: [a[0], a[1] - lift[s]] };
      }
      const bob = 3 * Math.sin(2 * phase(i));
      for (const e of ['r_eye', 'l_eye']) {
        const a = j[e]!.at as Pt;
        j[e] = { ...j[e], at: [a[0], a[1] + bob] };
      }
    });
    const seq = readPoseSequence(JSON.stringify(doc), 'fixture');
    const c = clean(seq, { loop: true, legs: 1, rest: 1 }, undefined, 'fixture');
    expect(c.seq.travel).toBe('in-place');
    return JSON.parse(writePoseSequence(c.seq)) as Record<string, unknown>;
  }
  interface Read {
    ran: Ran;
    supports: Array<{ side: string; frames: [number, number] }>;
    steps: unknown[];
    /** The largest |cycle 1 − cycle N| over a cycle's frames: the head's rotate key (degrees) and its nod translate (units). */
    loop: { rotate: number; nod: number };
  }
  function read(c: Case, extra: string[], cliPath = CLI): Read {
    const report = join(c.dir, `report${extra.length}.json`);
    const ran = retarget(c, ['--report', report, ...extra], cliPath);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { supports: Read['supports']; steps: unknown[] } };
    const tracks = motionOf(c.out).animations.dance!.tracks;
    const keysOf = (property: string, k: number) => {
      const keys = tracks.find((t) => t.bone === 'head' && t.property === property)!.keys;
      // #275 adds the closing endpoint; the nod still reports NN distinct pose frames.
      expect(keys).toHaveLength(NN + 1);
      expect(keys.at(-1)!.v).toEqual(keys[0]!.v);
      return keys.slice(0, NN).map((x) => x.v[k]!);
    };
    const rot = keysOf('rotate', 0);
    const nodX = keysOf('translate', 0);
    const nodY = keysOf('translate', 1);
    expect(rot).toHaveLength(NN);
    let rotate = 0;
    let nod = 0;
    for (let k = 0; k < C; k++) {
      const last = (CYCLES - 1) * C + k;
      rotate = Math.max(rotate, Math.abs(wrap(rot[last]! - rot[k]!)));
      nod = Math.max(nod, Math.hypot(nodX[last]! - nodX[k]!, nodY[last]! - nodY[k]!));
    }
    return { ran, supports: rep.feet.supports, steps: rep.feet.steps, loop: { rotate, nod } };
  }
  const covered = (s: Read['supports']): number => s.reduce((t, x) => t + x.frames[1] - x.frames[0] + 1, 0);
  const show = (r: Read): string => `${r.supports.length} support span(s) covering ${covered(r.supports)} of ${NN} frames, ${r.steps.length} step(s); head cycle 1 vs ${CYCLES}: rotate ${r.loop.rotate.toFixed(3)}°, nod ${r.loop.nod.toFixed(3)} units`;

  test('without --plant-feet: one support span per foot per cycle, every frame supported, no step; the head\'s cycle 1 is its cycle N; the line names what stays --plant-feet\'s; control: --plant-feet reads the same supports', () => {
    const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: walkInPlace() });
    const free = read(c, []);
    console.log(`  #242 in place, not planted: ${show(free)}`);
    expect(free.steps).toEqual([]);
    // Two spans a cycle, alternating, half a cycle each; frame 0 is mid-way through a support, so the seam splits that one
    // span in two (the first and the last, half a cycle between them): 2 × CYCLES + 1 spans, every frame supported.
    expect(free.supports).toHaveLength(2 * CYCLES + 1);
    expect(covered(free.supports)).toBe(NN);
    expect(free.supports.map((s) => s.side)).toEqual(Array.from({ length: 2 * CYCLES + 1 }, (_, k) => (k % 2 === 0 ? free.supports[0]!.side : free.supports[1]!.side)));
    expect(free.supports.slice(1, -1).map((s) => s.frames[1] - s.frames[0] + 1)).toEqual(new Array<number>(2 * CYCLES - 1).fill(C / 2));
    const [first, last] = [free.supports[0]!, free.supports[2 * CYCLES]!];
    expect(first.frames[1] - first.frames[0] + 1 + (last.frames[1] - last.frames[0] + 1)).toBe(C / 2);
    expect(free.loop.rotate).toBeLessThan(LOOP_DEG);
    expect(free.loop.nod).toBeLessThan(LOOP_UNITS);
    const travel = linesOf(free.ran, 'TRAVEL');
    expect(travel).toHaveLength(1);
    expect(travel[0]).toMatch(/^TRAVEL sequence declares travel: in-place but --plant-feet is off — its supports and the head nod are read in place as with it; the loop closure is --plant-feet's \(it closes the planted hip\), so the hip follows the pose's own travel: x [+-]\d+\.\d{2} units from the first frame to the last, not closed$/);
    // Control: planted, the supports are the same reading (the closure prints in place of TRAVEL).
    const planted = read(c, ['--plant-feet']);
    expect(planted.supports).toEqual(free.supports);
    expect(linesOf(planted.ran, 'TRAVEL')).toEqual([]);
    // Control: a sequence without the declaration prints no TRAVEL line.
    const open = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: (({ travel: _t, ...rest }) => rest)(walkInPlace()) });
    expect(linesOf(read(open, []).ran, 'TRAVEL')).toEqual([]);
  }, SLOW);

  test('mutant: the coupling restored (`plantOn &&`) fragments the supports, and the test above is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm242-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-legs.ts');
      const src = readFileSync(path, 'utf8');
      const from = 'const inPlace = opts.travel === TRAVEL_IN_PLACE;';
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(path, src.replace(from, 'const inPlace = plantOn && opts.travel === TRAVEL_IN_PLACE;'));
      const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: walkInPlace() });
      const m = read(c, [], join(d, 'cli.ts'));
      console.log(`  #242 mutant "plantOn &&": ${show(m)}`);
      const red = m.supports.length !== 2 * CYCLES + 1 || covered(m.supports) !== NN || m.loop.rotate >= LOOP_DEG || m.loop.nod >= LOOP_UNITS;
      if (!red) throw new Error('mutant "plantOn &&" survived: the supports and the head loop read as in place');
      expect(covered(m.supports)).toBeLessThan(NN);
      // #241: this mutant reads the walk as a travelling clip, and the head's loop it used to open (1.057°, 0.661 units)
      // came from the nod's detrend window cut at the clip's ends. That window now wraps on a `clean --loop` sequence, so
      // the head stays closed under this mutant too; #241's own mutant (the window cut again) is the one that opens it.
      expect(m.loop.rotate).toBeLessThan(LOOP_DEG);
      expect(m.loop.nod).toBeLessThan(LOOP_UNITS);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
