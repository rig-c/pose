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
  type RawBone,
  scaleSupport,
  type Feet,
  type LegScale,
  type Chain,
  ROOT,
  MUTANTS,
  RAD,
  SLOW,
  type Pt,
  made,
  type BoneSpec,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  SCALE,
  dir,
  add,
  poseDoc,
  cli,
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

describe('#107: --leg-scale clamp floor does not lift the hip, and POSTURE reads the bounce per support span', () => {
  const THIGH = -95;
  const SHIN = -97;
  const N = 24;
  const DT = 1 / 24;
  /** Knee bend asks down to 0.70 on frame 12, below the 0.85 clamp floor. */
  const askF = (i: number): number => (i < 6 || i > 18 ? 1 : 1 - 0.30 * Math.sin(((i - 6) / 12) * Math.PI));
  const STILL: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };
  const V = add(dir(THIGH, 80), dir(SHIN, 70));
  const W: Pt = [80 * Math.cos(THIGH * RAD) + 70 * Math.cos(SHIN * RAD), 80 * Math.sin(THIGH * RAD) + 70 * Math.sin(SHIN * RAD)];

  function bendPose(): Record<string, unknown> {
    return poseDoc(STILL, (i, j) => {
      const drop: Pt = [(1 - askF(i)) * V[0], (1 - askF(i)) * V[1]];
      for (const [name, at] of Object.entries(j)) {
        const a = at.at as Pt;
        if (name.endsWith('_ankle') || name.endsWith('_knee')) continue;
        j[name] = { ...at, at: [a[0] + drop[0], a[1] + drop[1]] };
      }
      for (const s of ['r', 'l'] as const) {
        const hip = j[`${s}_hip`]!.at as Pt;
        const knee = add(hip, dir(THIGH, 80 * askF(i)));
        const ankle = add(knee, dir(SHIN, 70 * askF(i)));
        j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
        j[`${s}_ankle`] = { state: 'observed', at: ankle, score: 0.9 };
      }
    });
  }

  function mapWithPelvis(): Record<string, unknown> {
    return {
      ...baseMap(),
      chains: [
        { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
        ...baseChains(),
      ],
    };
  }

  test('a leg asking below the clamp floor holds the bone at the floor without lifting the hip, every scale lands, and POSTURE prints the bounce per support span', () => {
    const c = setup({ map: mapWithPelvis(), pose: bendPose() });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.85,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    // Landing holds every scale.
    const lands = linesOf(r, 'LAND');
    expect(lands.filter((l) => l.includes(' scale — '))).toHaveLength(4);
    const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const hip0 = byName(poses[0]!.bones).get('hip')!;
    for (let i = 0; i < N; i++) {
      const b = byName(poses[i]!.bones);
      // The supporting leg (r) scales to askF(i) so its ankle stays on #85's floor (#133); the free leg (l) is held at the 0.85 clamp floor.
      const wantSupport = askF(i);
      const wantFree = Math.max(0.85, askF(i));
      for (const seg of ['leg_r0', 'leg_r1']) {
        expect(Math.abs(Math.hypot(b.get(seg)!.a, b.get(seg)!.c) - wantSupport)).toBeLessThan(1e-4);
      }
      for (const seg of ['leg_l0', 'leg_l1']) {
        expect(Math.abs(Math.hypot(b.get(seg)!.a, b.get(seg)!.c) - wantFree)).toBeLessThan(1e-4);
      }
      // The hip is placed from the asked scale askF(i), not lifted by the 0.85 clamp floor.
      const wantHip: Pt = [hip0.worldX + (1 - askF(i)) * W[0], hip0.worldY + (1 - askF(i)) * W[1]];
      const h = b.get('hip')!;
      expect(Math.hypot(h.worldX - wantHip[0], h.worldY - wantHip[1])).toBeLessThan(0.05);
    }
    const posture = linesOf(r, 'POSTURE');
    const bounceLine = posture.find((l) => l.startsWith('POSTURE bounce r 0–23'));
    expect(bounceLine).toBeDefined();
    expect(bounceLine).toContain('r=1.000');
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { posture: { bounce: Array<{ side: string; frames: [number, number]; hip: { ratio: number; corr: number }; neck: { ratio: number; corr: number }; eyesNeck: { ratio: number; corr: number | null } }> } };
    expect(rep.posture.bounce).toHaveLength(1);
    expect(rep.posture.bounce[0]!.side).toBe('r');
    expect(rep.posture.bounce[0]!.frames).toEqual([0, 23]);
    expect(rep.posture.bounce[0]!.hip.corr).toBeCloseTo(1, 5);
    expect(rep.posture.bounce[0]!.neck.corr).toBeCloseTo(1, 5);
    expect(rep.posture.bounce[0]!.eyesNeck.ratio).toBeNull();
  }, SLOW);

  test('mutant (#107): placing the hip from the clamped scale lifts the hip when the leg asks below the floor', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm107-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-plant.ts');
      const from = 'const lp = poseLegsWith(i, askedScales);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const lp = poseLegs(i);'));
      const c = setup({ map: mapWithPelvis(), pose: bendPose() });
      const r = retarget(c, ['--leg-scale', '0.85,1.05', '--plant-feet'], join(d, 'cli.ts'));
      expect(r.status).toBe(0);
      const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const hip0 = byName(poses[0]!.bones).get('hip')!;
      const hip12 = byName(poses[12]!.bones).get('hip')!;
      const wantY = hip0.worldY + (1 - askF(12)) * W[1];
      const lift = hip12.worldY - wantY;
      console.log(`  mutant "plantHip from clamped scale": frame 12 hip lifted by +${lift.toFixed(2)} units`);
      expect(lift).toBeGreaterThan(20);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#133: a supporting leg that asks under --leg-scale\'s floor is scaled to its own range so its ankle stays on #85\'s floor', () => {
  const THIGH = -90;
  const SHIN = -90;
  const N = 24;
  const DT = 1 / 24;
  /** Knee bend asks down to 0.60 on frame 12, below the 0.80 clamp floor. */
  const askF = (i: number): number => (i < 6 || i > 18 ? 1 : 1 - 0.40 * Math.sin(((i - 6) / 12) * Math.PI));
  const STILL: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };
  const V = add(dir(THIGH, 80), dir(SHIN, 70));
  const BONE_LEN = 80 + 70;

  /** Right foot is planted as the supporting leg on the floor; left foot is lifted in the air as the free leg; both legs ask askF(i) down to 0.60. */
  function supportAndFreeBendPose(): Record<string, unknown> {
    return poseDoc(STILL, (i, j) => {
      const drop: Pt = [(1 - askF(i)) * V[0], (1 - askF(i)) * V[1]];
      for (const [name, at] of Object.entries(j)) {
        const a = at.at as Pt;
        if (name.endsWith('_ankle') || name.endsWith('_knee')) continue;
        j[name] = { ...at, at: [a[0] + drop[0], a[1] + drop[1]] };
      }
      for (const s of ['r', 'l'] as const) {
        const hip = j[`${s}_hip`]!.at as Pt;
        const knee = add(hip, dir(THIGH, 80 * askF(i)));
        const ankle = add(knee, dir(SHIN, 70 * askF(i)));
        j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
        j[`${s}_ankle`] = { state: 'observed', at: ankle, score: 0.9 };
      }
    });
  }

  function mapWithPelvis(): Record<string, unknown> {
    return {
      ...baseMap(),
      chains: [
        { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
        ...baseChains(),
      ],
    };
  }

  test('supporting leg asking 0.6 with floor 0.8 scales to 0.6 and plants on #85\'s floor, while free leg asking 0.6 stays clamped at 0.8', () => {
    const c = setup({ map: mapWithPelvis(), pose: supportAndFreeBendPose() });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    // Summary lines print LEG-SCALE past the floor (support) for leg_r0 and leg_r1, and not for free leg_l0/leg_l1.
    const supportLines = r.stdout.split('\n').filter((l) => l.includes('LEG-SCALE past the floor (support):'));
    expect(supportLines).toHaveLength(2);
    expect(supportLines[0]).toContain('chain "leg_r" bone "leg_r0" (supporting foot r) frames 9–15');
    expect(supportLines[0]).toContain('asked 0.6000–0.7172 under 0.8, used 0.6000–0.7172');
    expect(supportLines[1]).toContain('chain "leg_r" bone "leg_r1" (supporting foot r) frames 9–15');
    expect(supportLines.some((l) => l.includes('leg_l0') || l.includes('leg_l1'))).toBe(false);

    const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const b0 = byName(poses[0]!.bones);
    const ankleY = (b: Map<string, RawBone>): number => {
      const s1 = b.get('leg_r1')!;
      return s1.worldY + s1.c * 70;
    };
    const floorAnkleY = ankleY(b0);

    for (let i = 0; i < N; i++) {
      const b = byName(poses[i]!.bones);
      const wantSupport = askF(i);
      const wantFree = Math.max(0.8, askF(i));
      // Supporting right leg scales down to 0.60 (its own range) and its ankle stays on #85's floor.
      for (const seg of ['leg_r0', 'leg_r1']) {
        expect(Math.abs(Math.hypot(b.get(seg)!.a, b.get(seg)!.c) - wantSupport)).toBeLessThan(1e-4);
      }
      expect(Math.abs(ankleY(b) - floorAnkleY)).toBeLessThan(0.05);
      // Free left leg asking 0.60 stays clamped at 0.80.
      for (const seg of ['leg_l0', 'leg_l1']) {
        expect(Math.abs(Math.hypot(b.get(seg)!.a, b.get(seg)!.c) - wantFree)).toBeLessThan(1e-4);
      }
    }

    // Report JSON records support runs on leg_r0 and leg_r1, and not on leg_l0 or leg_l1.
    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      legScale: Array<{ chain: string; bone: string; support?: Array<{ side: string; frames: [number, number]; asked: { min: number; max: number }; used: { min: number; max: number } }> }>;
    };
    const r0 = rep.legScale.find((ls) => ls.bone === 'leg_r0')!;
    const r1 = rep.legScale.find((ls) => ls.bone === 'leg_r1')!;
    const l0 = rep.legScale.find((ls) => ls.bone === 'leg_l0')!;
    const l1 = rep.legScale.find((ls) => ls.bone === 'leg_l1')!;
    expect(r0.support).toBeDefined();
    expect(r0.support).toHaveLength(1);
    expect(r0.support![0]!.side).toBe('r');
    expect(r0.support![0]!.frames).toEqual([9, 15]);
    expect(r0.support![0]!.asked.min).toBeCloseTo(0.6, 3);
    expect(r0.support![0]!.used.min).toBeCloseTo(0.6, 3);
    expect(r1.support).toBeDefined();
    expect(l0.support).toBeUndefined();
    expect(l1.support).toBeUndefined();
  }, SLOW);

  test('when the lower bound is above asked on a supporting frame, scaleSupport clamps at the bound and lifts the hip by the remainder', () => {
    const legScale: LegScale[] = [
      {
        chain: 'leg_r',
        bone: 'leg_r0',
        joints: ['r_hip', 'r_knee'],
        straight: 80,
        ratio: { min: 0.6, median: 0.6, max: 0.6 },
        limits: [0.8, 1.05],
        low: [[0, 0]],
        high: [],
        scale: [0.8],
        asked: [0.6],
        picture: [0.6],
      },
      {
        chain: 'leg_r',
        bone: 'leg_r1',
        joints: ['r_knee', 'r_ankle'],
        straight: 70,
        ratio: { min: 0.6, median: 0.6, max: 0.6 },
        limits: [0.8, 1.05],
        low: [[0, 0]],
        high: [],
        scale: [0.8],
        asked: [0.6],
        picture: [0.6],
      },
    ];
    const scales = new Map<string, number[]>([
      ['leg_r0', [0.8]],
      ['leg_r1', [0.8]],
    ]);
    const feet: Feet = {
      legLength: { r: 150, l: 150 },
      support: ['r'],
      supports: [{ side: 'r', frames: [0, 0] }],
      jumps: [],
      steps: [],
      changes: [],
    };
    const rChain: Chain = { name: 'leg_r', bones: ['leg_r0', 'leg_r1'], joints: ['r_hip', 'r_knee', 'r_ankle'], aim: ['x', 'x'], reach: false, bend: 'free', range: {} };
    const lChain: Chain = { name: 'leg_l', bones: ['leg_l0', 'leg_l1'], joints: ['l_hip', 'l_knee', 'l_ankle'], aim: ['x', 'x'], reach: false, bend: 'free', range: {} };
    const hip: Pt[] = [[0, 100]];
    // Supporting leg asks 0.60, floor is 0.80, and an explicit lower bound of 0.70 clamps at max(0.60, min(0.80, 0.70)) = 0.70.
    // The remaining (0.70 - 0.60) = 0.10 of downward leg vector (0, -150) lifts the hip by +15u so the ankle still meets the floor.
    scaleSupport(
      legScale,
      scales,
      feet,
      { r: { chain: rChain, ankleBone: 'leg_r1' }, l: { chain: lChain, ankleBone: 'leg_l1' } },
      hip,
      () => [0, -0.6 * BONE_LEN],
      () => [0, -(scales.get('leg_r0')![0]! * 80 + scales.get('leg_r1')![0]! * 70)],
      { r: [0.7], l: [1.0] },
    );
    expect(scales.get('leg_r0')![0]).toBeCloseTo(0.7, 6);
    expect(scales.get('leg_r1')![0]).toBeCloseTo(0.7, 6);
    expect(hip[0]![1]).toBeCloseTo(115, 6);
    expect(legScale[0]!.support).toEqual([
      { side: 'r', frames: [0, 0], asked: { min: 0.6, max: 0.6 }, used: { min: 0.7, max: 0.7 }, clamped: { bound: 0.7, hipRise: 15 } },
    ]);
  });

  test('mutant (#133): clamping the supporting leg at 0.8 puts the ankle 0.2 * bone below #85\'s floor', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm133-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-plant.ts');
      const from = 'scaleSupport(legScale, scales, feet, L, hip, (i, s) => offsets[i]![s], (i, s) => tipOf(rest, poseLegs(i), L[s].ankleBone));';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, ''));
      const c = setup({ map: mapWithPelvis(), pose: supportAndFreeBendPose() });
      const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet'], join(d, 'cli.ts'));
      expect(r.status).toBe(0);
      const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const ankleY = (b: Map<string, RawBone>): number => {
        const s1 = b.get('leg_r1')!;
        return s1.worldY + s1.c * 70;
      };
      const floorAnkleY = ankleY(byName(poses[0]!.bones));
      const ankle12Y = ankleY(byName(poses[12]!.bones));
      const dropBelowFloor = floorAnkleY - ankle12Y;
      console.log(`  mutant "supporting leg clamped at 0.8": frame 12 ankle is ${dropBelowFloor.toFixed(2)}u below floor (0.2 * ${BONE_LEN} = ${(0.2 * BONE_LEN).toFixed(2)}u)`);
      expect(Math.abs(dropBelowFloor - 0.2 * BONE_LEN)).toBeLessThan(0.05);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#137: under --stance and --leg-scale, a straight stance leg whose shin was shortened below STANCE_BOUNDS[0] restores its shin before stretching to the floor', () => {
  const THIGH = -90;
  const SHIN = -90;
  const N = 24;
  const DT = 1 / 24;
  const BONE_LEN = 80 + 70;
  const STILL: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };

  /**
   * Right foot (`r`) supports on every frame at full length (90 + 60 = 150 px).
   * Left foot (`l`, free) stands beside it in a `state = 'both'` stance:
   * - frames 0–11: thigh 90 px, shin 60 px, total 150 px (both sides share straight thigh 90 px, shin 60 px);
   * - frames 12–23 (held ending span): l_ankle is 10 px (0.0667 leg lengths, within `--stance 0.07`) above r_ankle while l_knee stays at 90 px below l_hip, so the whole leg is 140 / 150 = 0.9333 >= 0.92 (not folded), the thigh is 90 / 90 = 1.00 >= 0.92, and the shin is 50 / 60 = 0.8333 < 0.92.
   */
  function endingShortShinPose(): Record<string, unknown> {
    return poseDoc(STILL, (i, j) => {
      const rHip = j.r_hip!.at as Pt;
      j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 90], score: 0.9 };
      j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 150], score: 0.9 };
      const lHip = j.l_hip!.at as Pt;
      const ankleLen = i < 12 ? 150 : 140;
      j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 90], score: 0.9 };
      j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + ankleLen], score: 0.9 };
    });
  }

  function mapWithPelvis(): Record<string, unknown> {
    return {
      ...baseMap(),
      chains: [
        { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
        ...baseChains(),
      ],
    };
  }

  test('restores the shortened shin on the ending span so both ankles land on #85\'s floor with no stance.over, while leaving earlier frames and the supporting leg unchanged', () => {
    const c = setup({ map: mapWithPelvis(), pose: endingShortShinPose() });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      feet: { floor: number };
      stance: { over: unknown[]; runs: Array<{ state: string; side: string; frames: [number, number] }> };
    };
    expect(rep.stance.runs.map((x) => [x.state, x.side, x.frames])).toEqual([['both', 'l', [0, 23]]]);
    expect(rep.stance.over).toEqual([]);

    const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const ankleOf = (b: Map<string, RawBone>, side: 'r' | 'l'): Pt => {
      const s1 = b.get(`leg_${side}1`)!;
      return [s1.worldX + s1.a * 70, s1.worldY + s1.c * 70];
    };
    const floorY = rep.feet.floor;

    for (let i = 0; i < N; i++) {
      const b = byName(poses[i]!.bones);
      const ar = ankleOf(b, 'r');
      const al = ankleOf(b, 'l');
      // Both the supporting right ankle and the stance left ankle sit on #85's floor on every frame.
      expect(Math.abs(ar[1] - floorY)).toBeLessThan(0.05);
      expect(Math.abs(al[1] - floorY)).toBeLessThan(0.05);
      if (i >= 12) {
        // On the ending span (12–23), both thigh and shin of the stance leg are un-squashed (~1.00) and knees are level.
        expect(Math.hypot(b.get('leg_l0')!.a, b.get('leg_l0')!.c)).toBeCloseTo(1, 3);
        expect(Math.hypot(b.get('leg_l1')!.a, b.get('leg_l1')!.c)).toBeCloseTo(1, 3);
        expect(Math.abs(b.get('leg_l1')!.worldY - b.get('leg_r1')!.worldY)).toBeLessThan(0.05);
      }
    }
  }, SLOW);

  test('mutant (#137): without unshortenStanceShin the ending span exceeds STANCE_BOUNDS[1], floats off #85\'s floor, and leaves frames 0–11 and leg_r byte-identical', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm137-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-plant.ts');
      const from = 'legScaleOn ? unshortenStanceShin(scales, L, posedFeet, lower) : posedFeet';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'posedFeet'));

      const cPkg = setup({ map: mapWithPelvis(), pose: endingShortShinPose() });
      const rPkg = retarget(cPkg, ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07']);
      expect(rPkg.status).toBe(0);
      const pkgMotion = motionOf(cPkg.out);

      const cMut = setup({ map: mapWithPelvis(), pose: endingShortShinPose() });
      const mReport = join(cMut.dir, 'report.json');
      const rMut = retarget(cMut, ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07', '--report', mReport], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutMotion = motionOf(cMut.out);

      // Bar 2: outside the ending span (frames 0–11), and on the supporting right leg across all frames, keys are byte-identical.
      for (let t = 0; t < pkgMotion.animations.dance!.tracks.length; t++) {
        const pt = pkgMotion.animations.dance!.tracks[t]!;
        const mt = mutMotion.animations.dance!.tracks[t]!;
        for (let i = 0; i < 12; i++) {
          expect(pt.keys[i]).toEqual(mt.keys[i]);
        }
        if ('bone' in pt && (pt.bone === 'leg_r0' || pt.bone === 'leg_r1' || pt.bone === 'hip')) {
          expect(pt.keys).toEqual(mt.keys);
        }
      }

      // Bar 3: on the mutant, frames 12–23 exceed 1.08 (stance.over non-empty) and the left ankle floats off #85's floor.
      const rep = JSON.parse(readFileSync(mReport, 'utf8')) as {
        feet: { floor: number };
        stance: { over: Array<{ side: string; frames: [number, number]; needed: number; left: number }> };
      };
      expect(rep.stance.over).toHaveLength(1);
      expect(rep.stance.over[0]!.side).toBe('l');
      expect(rep.stance.over[0]!.frames).toEqual([12, 23]);
      expect(rep.stance.over[0]!.needed).toBeGreaterThan(1.08);

      const poses = poseRawAnimation(loadBuild(cMut.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const b15 = byName(poses[15]!.bones);
      const s1 = b15.get('leg_l1')!;
      const ankle15Y = s1.worldY + s1.c * 70;
      const gap = ankle15Y - rep.feet.floor;
      console.log(`  mutant "without unshortenStanceShin": frame 15 needed k ${rep.stance.over[0]!.needed.toFixed(4)} > 1.08, left ankle ${gap.toFixed(2)}u (${(gap / BONE_LEN).toFixed(4)} leg lengths) above floor`);
      expect(gap).toBeGreaterThan(0.3);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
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
      const path = join(d, 'src', 'legs.ts');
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
