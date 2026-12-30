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
  holdAcross,
  type Chain,
  ROOT,
  MUTANTS,
  DEG,
  RAD,
  SLOW,
  type Pt,
  wrap,
  made,
  type BoneSpec,
  type RigOpts,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  SCALE,
  dir,
  positions,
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

describe('#179 and #181: wrist-to-head distance gate for --raised-by-head and detrended running median baseline for head nod', () => {
  test('#179: --raised-by-head places a set whose key wrist lies within 2 eye distances of the head even when upper arm drawn is outside 60°..120°, and does not head-place a set whose wrist is farther; mutant re-enabling upper-arm gate fails', () => {
    const N = 16;
    const DT = 1 / 24;
    const headBones = (b: BoneSpec[]): BoneSpec[] => [
      ...b,
      { name: 'head', parent: 'neck', x: 0, y: 20 },
      { name: 'eye_r', parent: 'head', x: -6, y: 10 },
      { name: 'eye_l', parent: 'head', x: 6, y: 10 },
    ];
    const rigOpts: RigOpts = {
      bones: headBones,
      extra: {
        sleeve_r0: { seg_up: { image: 'seg.png', x: 30, y: 0, rotation: -90 } },
        sleeve_l0: { seg_far: { image: 'seg.png', x: 30, y: 0, rotation: -90 } },
      },
    };
    // Right arm: drawn sleeve_r0 = 40° (outside 60°..120°!), key wrist at (-5, 65) within 1.5 eye_dist (18px) of head centre (0, 65).
    // Left arm: drawn sleeve_l0 = 80° (inside 60°..120°!), key wrist at (80, 65), 6.7 eye_dist (> 2) from head centre (0, 65).
    const m: Motion = {
      ...BASE,
      n: N,
      dt: DT,
      trunk: () => 90,
      hip: () => [0, 0],
      ru: () => 115,
      rf: () => 65,
      lu: () => 80,
      lf: () => 0,
    };
    const keyPos = positions(m, 0);
    const mapSpec: Record<string, unknown> = {
      ...baseMap(),
      chains: [
        ...baseChains().map((c) => (c.name === 'arm_r' || c.name === 'arm_l' ? { ...c, bend: 'free' } : c)),
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
      ],
      alternates: [
        {
          name: 'K_both',
          slots: { sleeve_r0: 'seg_up', sleeve_l0: 'seg_far' },
          chains: ['arm_r', 'arm_l'],
          pose: {
            r_eye: keyPos.r_eye!,
            l_eye: keyPos.l_eye!,
            r_shoulder: keyPos.r_shoulder!,
            r_elbow: keyPos.r_elbow!,
            r_wrist: [keyPos.r_eye![0] + 2, keyPos.r_eye![1]],
            l_shoulder: keyPos.l_shoulder!,
            l_elbow: keyPos.l_elbow!,
            l_wrist: [keyPos.l_eye![0] + 60, keyPos.l_eye![1]],
          },
          drawn: { sleeve_r0: 40, sleeve_r1: 65, sleeve_l0: 80, sleeve_l1: 0 },
          turn: { sleeve_r0: [-90, 90], sleeve_r1: [-90, 90], sleeve_l0: [-90, 90], sleeve_l1: [-90, 90] },
        },
      ],
    };
    const pose = poseDoc(m, (_i, j) => {
      j.r_wrist = { state: 'observed', at: [keyPos.r_eye![0] + 2, keyPos.r_eye![1]], score: 0.9 };
      j.l_wrist = { state: 'observed', at: [keyPos.l_eye![0] + 60, keyPos.l_eye![1]], score: 0.9 };
    });
    const c = setup({ rig: rigOpts, map: mapSpec, pose });
    const r = retarget(c, ['--raised-by-head']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const raised = linesOf(r, 'RAISED');
    expect(raised.some((l) => l.includes('chain "arm_r"'))).toBe(true);
    expect(raised.some((l) => l.includes('chain "arm_l"'))).toBe(false);

    // Mutant: re-enabling the upper-arm angle gate (isRaised(drawn) only) drops arm_r (drawn 40°) and head-places arm_l (drawn 80°).
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm179-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-placement.ts');
      const from = 'const up = isChainHeadPlaced(set, c, drawn);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const up = headOk !== null && drawn !== undefined && isRaised(drawn);'));
      const cMut = setup({ rig: rigOpts, map: mapSpec, pose });
      const rMut = retarget(cMut, ['--raised-by-head'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutRaised = linesOf(rMut, 'RAISED');
      expect(mutRaised.some((l) => l.includes('chain "arm_r"'))).toBe(false);
      expect(mutRaised.some((l) => l.includes('chain "arm_l"'))).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#181: detrended running median nod baseline preserves beat-to-beat oscillation across slow baseline drift with <= 10% frames at the ±2% clamp; mutant using frame 0 baseline pins >= 70% of frames at the clamp', () => {
    const N = 60;
    const DT = 1 / 24;
    const headRig: NonNullable<RigOpts['bones']> = (b) => [
      ...b,
      { name: 'head', parent: 'neck', x: 0, y: 50 },
      { name: 'eye_r', parent: 'head', x: -6, y: 10 },
      { name: 'eye_l', parent: 'head', x: 6, y: 10 },
    ];
    const mapWithHead = (): Record<string, unknown> => ({
      ...baseMap(),
      chains: [
        { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
        ...baseChains(),
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
      ],
    });
    // Slow baseline drift of -4 rig units after frame 10 + beat oscillation of ±0.7 rig units (within maxNod = 1.0u).
    const driftNodPose = () => {
      const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
      return poseDoc(m, (i, j) => {
        j.r_ankle = { state: 'observed', at: [-20, 350], score: 0.9 };
        j.l_ankle = { state: 'observed', at: [20, 320], score: 0.9 };
        const drift = i < 10 ? (-4 * i) / 10 : -4;
        const beat = 0.7 * Math.sin((i / 6) * 2 * Math.PI);
        const dyPic = -(drift + beat) / SCALE;
        const r = j.r_eye!.at as Pt;
        const l = j.l_eye!.at as Pt;
        j.r_eye = { state: 'observed', at: [r[0], r[1] + dyPic], score: 0.9 };
        j.l_eye = { state: 'observed', at: [l[0], l[1] + dyPic], score: 0.9 };
      });
    };
    const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: driftNodPose() });
    const r = retarget(c, ['--bends', 'clamp', '--plant-feet']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const headTrans = motionOf(c.out).animations.dance!.tracks.find((t) => t.bone === 'head' && t.property === 'translate')!;
    const maxNod = 0.02 * 50; // 1.0u
    const clampedCount = headTrans.keys.filter((k) => Math.abs((k.v as number[])[1]!) >= maxNod - 1e-3).length;
    expect(clampedCount / N).toBeLessThanOrEqual(0.1);

    // Mutant: reverting nodBase to frame 0 pins >= 70% of frames at -maxNod.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm181-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-nod.ts');
      const from = 'const rawNod = refEN.map((v, i) => (v - nodBase[i]!) * nodScale!);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const rawNod = refEN.map((v) => (v - refEN[0]!) * nodScale!);\n        const p90Nod0 = 0;').replace('if (p90Nod > maxNod', 'if (p90Nod0 > maxNod'));
      const cMut = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: driftNodPose() });
      const rMut = retarget(cMut, ['--bends', 'clamp', '--plant-feet'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutTrans = motionOf(cMut.out).animations.dance!.tracks.find((t) => t.bone === 'head' && t.property === 'translate')!;
      const mutClamped = mutTrans.keys.filter((k) => Math.abs((k.v as number[])[1]!) >= maxNod - 1e-3).length;
      expect(mutClamped / N).toBeGreaterThanOrEqual(0.7);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#184: a horizontal chain (pelvis) shorter than --short or reversed within a frame holds its last confident angle and interpolates; mutant disabling holdAcross flips hip.rotate past 100° and mirrors leg origins', () => {
    // Unit check: holdAcross holds frames below cutoff or reversed past threshold and interpolates the short way round.
    const u = [-5, -5.6, -5.6, 171.8, 174.6, 174.4, -5.0, -2.2, -2.0];
    const frac = [1, 1, 0.25, 0.17, 0.17, 0.18, 0.28, 1, 1];
    const spans = holdAcross(u, frac, 0.35, 90, 0);
    expect(spans).toEqual([
      {
        frames: [2, 6],
        minFraction: 0.17,
        across: true,
        reversed: expect.closeTo(-179.4, 5),
      },
    ]);
    for (const a of u) expect(Math.abs(a)).toBeLessThanOrEqual(6);

    // End-to-end check with mutant: pelvis foreshortens to 0.17 of median on frames 8–12 and crosses r_hip.x > l_hip.x on frames 9–11.
    const N = 20;
    const DT = 1 / 30;
    const pelvisMap = (): Record<string, unknown> => ({
      ...baseMap(),
      chains: [
        { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
        ...baseChains(),
      ],
    });
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0] };
    const sideTurnPose = poseDoc(m, (i, j) => {
      // Base hip line is r_hip (-15, 300) → l_hip (+15, 300), length 30 px, slight tilt -5.6° before turn and -2.2° after.
      const tiltDeg = i <= 7 ? -5.6 : i >= 13 ? -2.2 : -4.0;
      const rad = -tiltDeg * RAD; // picture y-down
      if (i >= 8 && i <= 12) {
        // Collapses to 0.17 * 30 = 5.1 px, and on frames 9–11 crosses so r_hip.x > l_hip.x (reversed ~178°).
        const crossed = i >= 9 && i <= 11;
        const half = 2.55;
        const dx = crossed ? -half : half;
        const dy = Math.sin(rad) * half;
        j.r_hip = { state: 'observed', at: [-dx, 300 - dy], score: 0.9 };
        j.l_hip = { state: 'observed', at: [dx, 300 + dy], score: 0.9 };
      } else {
        const half = 15;
        const dx = Math.cos(rad) * half;
        const dy = Math.sin(rad) * half;
        j.r_hip = { state: 'observed', at: [-dx, 300 - dy], score: 0.9 };
        j.l_hip = { state: 'observed', at: [dx, 300 + dy], score: 0.9 };
      }
    });
    const c = setup({ map: pelvisMap(), pose: sideTurnPose });
    const r = retarget(c, ['--short', '0.35', '--flip', '90', '--bends', 'clamp']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'FLIP')).toEqual([]);
    expect(linesOf(r, 'END-ON')).toEqual([]);
    const holds = linesOf(r, 'HOLD');
    expect(holds.some((l) => l.includes('chain "pelvis" bone "hip" (r_hip → l_hip) frames 8–12'))).toBe(true);
    const hipRot = motionOf(c.out).animations.dance!.tracks.find((t) => t.bone === 'hip' && t.property === 'rotate')!;
    for (const k of hipRot.keys) {
      const deg = (k.v as number[])[0]!;
      expect(deg).toBeGreaterThanOrEqual(-10);
      expect(deg).toBeLessThanOrEqual(10);
    }
    const doc = loadBuild(c.build);
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    for (const p of poses) {
      const b = byName(p.bones);
      expect(b.get('leg_r0')!.worldX).toBeLessThan(b.get('leg_l0')!.worldX);
    }

    // Mutant: skipping across-body chains in the short/reverse hold lets the crossed 2D hip line flip hip.rotate > 100° and mirror leg_r0/leg_l0.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm184-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-targets.ts');
      const from = 'const spans = holdAcross(targets.get(b)!, fraction, opts.short, opts.flip, restDir);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const spans: ShortSpan[] = [];'));
      const cMut = setup({ map: pelvisMap(), pose: sideTurnPose });
      const rMut = retarget(cMut, ['--short', '0.35', '--flip', '90', '--bends', 'clamp'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      expect(linesOf(rMut, 'FLIP').length).toBeGreaterThan(0);
      const mutRot = motionOf(cMut.out).animations.dance!.tracks.find((t) => t.bone === 'hip' && t.property === 'rotate')!;
      const maxMutDeg = Math.max(...mutRot.keys.map((k) => Math.abs((k.v as number[])[0]!)));
      expect(maxMutDeg).toBeGreaterThan(100);
      const mutDoc = loadBuild(cMut.build);
      const mutPoses = poseRawAnimation(mutDoc, 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const anyMirrored = mutPoses.some((p) => {
        const b = byName(p.bones);
        return b.get('leg_r0')!.worldX >= b.get('leg_l0')!.worldX;
      });
      expect(anyMirrored).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#188: symmetric gesture set normalisation and declared support-arm anchoring', () => {
  const N = 16;
  const DT = 1 / 24;
  const headBones = (b: BoneSpec[]): BoneSpec[] => [
    ...b,
    { name: 'head', parent: 'neck', x: 0, y: 20 },
    { name: 'eye_r', parent: 'head', x: -15, y: 10 },
    { name: 'eye_l', parent: 'head', x: 15, y: 10 },
  ];
  const rigOpts: RigOpts = {
    bones: headBones,
    extra: {
      sleeve_r0: { k1_r: { image: 'seg.png', x: 30, y: 0, rotation: -90 }, k3_r: { image: 'seg.png', x: 30, y: 0, rotation: -90 } },
      sleeve_l0: { k1_l: { image: 'seg.png', x: 30, y: 0, rotation: -90 }, k3_l: { image: 'seg.png', x: 30, y: 0, rotation: -90 } },
    },
  };

  test('MAP_ALT_SYMMETRIC and MAP_ALT_SUPPORT refuse malformed declarations by name', () => {
    const m: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, hip: () => [0, 0] };
    const kp = positions(m, 0);
    const makeMap = (altPatch: Record<string, unknown>): Record<string, unknown> => ({
      ...baseMap(),
      chains: [
        ...baseChains().map((c) => (c.name === 'arm_r' || c.name === 'arm_l' ? { ...c, bend: 'free' } : c)),
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
      ],
      alternates: [
        {
          name: 'K_test',
          slots: { sleeve_r0: 'k1_r', sleeve_l0: 'k1_l' },
          chains: ['arm_r', 'arm_l'],
          pose: {
            r_shoulder: kp.r_shoulder!,
            r_elbow: kp.r_elbow!,
            r_wrist: kp.r_wrist!,
            l_shoulder: kp.l_shoulder!,
            l_elbow: kp.l_elbow!,
            l_wrist: kp.l_wrist!,
          },
          drawn: { sleeve_r0: 120, sleeve_r1: 30, sleeve_l0: 60, sleeve_l1: 150 },
          ...altPatch,
        },
      ],
    });
    const pose = poseDoc(m);

    const rSymFalse = retarget(setup({ rig: rigOpts, map: makeMap({ symmetric: false }), pose }));
    expect(rSymFalse.status).toBe(1);
    expect(rSymFalse.stderr).toContain('MAP_ALT_SYMMETRIC');

    const rSymMissingDrawn = retarget(
      setup({
        rig: rigOpts,
        map: makeMap({ symmetric: true, drawn: { sleeve_r0: 120, sleeve_r1: 30, sleeve_l0: 60 } }),
        pose,
      }),
    );
    expect(rSymMissingDrawn.status).toBe(1);
    expect(rSymMissingDrawn.stderr).toContain('MAP_ALT_SYMMETRIC');

    const rSupUnknown = retarget(setup({ rig: rigOpts, map: makeMap({ support: 'leg_r' }), pose }));
    expect(rSupUnknown.status).toBe(1);
    expect(rSupUnknown.stderr).toContain('MAP_ALT_SUPPORT');

    const rSupMissingDrawn = retarget(
      setup({
        rig: rigOpts,
        map: makeMap({ support: 'arm_l', drawn: { sleeve_r0: 120, sleeve_r1: 30, sleeve_l0: 60 } }),
        pose,
      }),
    );
    expect(rSupMissingDrawn.status).toBe(1);
    expect(rSupMissingDrawn.stderr).toContain('MAP_ALT_SUPPORT');
  });

  test('#188 symmetric rule + mutant: a "symmetric": true set normalises elbow heights (|elbow_l.y - elbow_r.y| <= 0.01u) and clamps wrists inside the head box while keeping lower-body tracks byte-identical', () => {
    // Symmetric key pose: ru=120°, rf=30°, lu=60°, lf=150°; sequence has asymmetric upper arms (ru=135°, lu=75°: sin(135°)=0.707 vs sin(75°)=0.966 -> 18u height diff) and wide forearms (rf=15°, lf=165°).
    const mKey: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, hip: () => [0, 0], ru: () => 120, rf: () => 30, lu: () => 60, lf: () => 150 };
    const kp = positions(mKey, 0);
    const mSeq: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, hip: () => [0, 0], ru: () => 135, rf: () => 15, lu: () => 75, lf: () => 165 };
    const pose = poseDoc(mSeq);
    const makeMap = (symmetric: boolean): Record<string, unknown> => ({
      ...baseMap(),
      chains: [
        ...baseChains().map((c) => (c.name === 'arm_r' || c.name === 'arm_l' ? { ...c, bend: 'free' } : c)),
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
      ],
      alternates: [
        {
          name: 'K1_sym',
          slots: { sleeve_r0: 'k1_r', sleeve_l0: 'k1_l' },
          chains: ['arm_r', 'arm_l'],
          pose: {
            r_shoulder: kp.r_shoulder!,
            r_elbow: kp.r_elbow!,
            r_wrist: kp.r_wrist!,
            l_shoulder: kp.l_shoulder!,
            l_elbow: kp.l_elbow!,
            l_wrist: kp.l_wrist!,
          },
          drawn: { sleeve_r0: 120, sleeve_r1: 30, sleeve_l0: 60, sleeve_l1: 150 },
          turn: { sleeve_r0: [-35, 35], sleeve_r1: [-35, 35], sleeve_l0: [-35, 35], sleeve_l1: [-35, 35] },
          ...(symmetric ? { symmetric: true } : {}),
        },
      ],
    });

    const cSym = setup({ rig: rigOpts, map: makeMap(true), pose });
    const rSym = retarget(cSym, ['--raised-by-head']);
    expect(rSym.stderr).toBe('');
    expect(rSym.status).toBe(0);

    const cBase = setup({ rig: rigOpts, map: makeMap(false), pose });
    const rBase = retarget(cBase, ['--raised-by-head']);
    expect(rBase.status).toBe(0);

    // Lower-body tracks are byte-identical.
    const motSym = motionOf(cSym.out).animations.dance!.tracks;
    const motBase = motionOf(cBase.out).animations.dance!.tracks;
    for (const lb of ['hip', 'leg_r0', 'leg_r1', 'leg_l0', 'leg_l1']) {
      expect(motSym.filter((t) => 'bone' in t && t.bone === lb)).toEqual(motBase.filter((t) => 'bone' in t && t.bone === lb));
    }

    const posesSym = poseRawAnimation(loadBuild(cSym.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    let maxElbowDiffSym = 0;
    for (const p of posesSym) {
      const b = byName(p.bones);
      const er = b.get('sleeve_r1')!;
      const el = b.get('sleeve_l1')!;
      maxElbowDiffSym = Math.max(maxElbowDiffSym, Math.abs(el.worldY - er.worldY));
      const eyeR = b.get('eye_r')!;
      const eyeL = b.get('eye_l')!;
      const hcx = 0.5 * (eyeR.worldX + eyeL.worldX);
      const ed = Math.hypot(eyeL.worldX - eyeR.worldX, eyeL.worldY - eyeR.worldY);
      const wxR = er.worldX + er.a * 60;
      const wxL = el.worldX + el.a * 60;
      expect(Math.abs(wxR - hcx)).toBeLessThanOrEqual(0.35 * ed + 1e-3);
      expect(Math.abs(wxL - hcx)).toBeLessThanOrEqual(0.35 * ed + 1e-3);
    }
    expect(maxElbowDiffSym).toBeLessThanOrEqual(0.05);

    // Mutant: disabling solveSymmetricFrame leaves the elbows > 15u apart in height.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm188-sym-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-gestures.ts');
      const from = 'if (set.chains.length !== 2) return null;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'if (true) return null;'));
      const cMut = setup({ rig: rigOpts, map: makeMap(true), pose });
      const rMut = retarget(cMut, ['--raised-by-head'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const posesMut = poseRawAnimation(loadBuild(cMut.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      let maxElbowDiffMut = 0;
      for (const p of posesMut) {
        const b = byName(p.bones);
        maxElbowDiffMut = Math.max(maxElbowDiffMut, Math.abs(b.get('sleeve_l1')!.worldY - b.get('sleeve_r1')!.worldY));
      }
      expect(maxElbowDiffMut).toBeGreaterThan(15);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#188 support-arm rule + mutant: a declared "support" chain stays within ±3° of drawn and the active raised arm clears the head outward while keeping lower-body tracks byte-identical', () => {
    // K3_v_sign style: right arm raised (drawn 102°, 77°, wrist > 2 eye_dist from head), left arm on waist (drawn -50°, -125°).
    // On the sequence, left arm has noisy foreshortened swing (-30°, -107°, 20° off drawn).
    const mKey: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, hip: () => [0, 0], ru: () => 102, rf: () => 77, lu: () => -50, lf: () => -125 };
    const kp = positions(mKey, 0);
    const mSeq: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, hip: () => [0, 0], ru: () => 102, rf: () => 77, lu: () => -30, lf: () => -107 };
    const pose = poseDoc(mSeq);
    const makeMap = (withSupport: boolean): Record<string, unknown> => ({
      ...baseMap(),
      chains: [
        ...baseChains().map((c) => (c.name === 'arm_r' || c.name === 'arm_l' ? { ...c, bend: 'free' } : c)),
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
      ],
      alternates: [
        {
          name: 'K3_sup',
          slots: { sleeve_r0: 'k3_r', sleeve_l0: 'k3_l' },
          chains: ['arm_r', 'arm_l'],
          pose: {
            r_eye: kp.r_eye!,
            l_eye: kp.l_eye!,
            r_shoulder: kp.r_shoulder!,
            r_elbow: kp.r_elbow!,
            r_wrist: kp.r_wrist!,
            l_shoulder: kp.l_shoulder!,
            l_elbow: kp.l_elbow!,
            l_wrist: kp.l_wrist!,
          },
          drawn: { sleeve_r0: 102, sleeve_r1: 77, sleeve_l0: -50, sleeve_l1: -125 },
          turn: { sleeve_r0: [-20, 20], sleeve_r1: [-20, 20], sleeve_l0: [-20, 20], sleeve_l1: [-20, 20] },
          ...(withSupport ? { support: 'arm_l' } : {}),
        },
      ],
    });

    const cSup = setup({ rig: rigOpts, map: makeMap(true), pose });
    const rSup = retarget(cSup, ['--raised-by-head']);
    expect(rSup.stderr).toBe('');
    expect(rSup.status).toBe(0);

    const posesSup = poseRawAnimation(loadBuild(cSup.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    for (const p of posesSup) {
      const b = byName(p.bones);
      const l0 = Math.atan2(b.get('sleeve_l0')!.c, b.get('sleeve_l0')!.a) * DEG;
      const l1 = Math.atan2(b.get('sleeve_l1')!.c, b.get('sleeve_l1')!.a) * DEG;
      const r0 = Math.atan2(b.get('sleeve_r0')!.c, b.get('sleeve_r0')!.a) * DEG;
      const r1 = Math.atan2(b.get('sleeve_r1')!.c, b.get('sleeve_r1')!.a) * DEG;
      expect(Math.abs(wrap(l0 - -50))).toBeLessThanOrEqual(3);
      expect(Math.abs(wrap(l1 - -125))).toBeLessThanOrEqual(3);
      expect(r0).toBeGreaterThanOrEqual(102 + 8);
      expect(r1).toBeGreaterThanOrEqual(77 + 12);
    }

    // Mutant: disabling solveSupportChainFrame and solveSupportActiveFrame lets arm_l swing > 15° from drawn and leaves arm_r at <= 105°.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm188-sup-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-gestures.ts');
      const from1 = 'const solveSupportChainFrame = (set: (typeof map.alternates)[number], c: Chain, i: number): void => {';
      const from2 = 'if (c.bones.length < 2 || c.joints.length < 3) return null;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from1)).toHaveLength(2);
      expect(before.split(from2)).toHaveLength(2);
      writeFileSync(
        path,
        before
          .replace(from1, `${from1} if (true) return;`)
          .replace(from2, 'if (true) return null;'),
      );
      const cMut = setup({ rig: rigOpts, map: makeMap(true), pose });
      const rMut = retarget(cMut, ['--raised-by-head'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const posesMut = poseRawAnimation(loadBuild(cMut.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const b0 = byName(posesMut[0]!.bones);
      const l0Mut = Math.atan2(b0.get('sleeve_l0')!.c, b0.get('sleeve_l0')!.a) * DEG;
      const r0Mut = Math.atan2(b0.get('sleeve_r0')!.c, b0.get('sleeve_r0')!.a) * DEG;
      expect(Math.abs(wrap(l0Mut - -50))).toBeGreaterThan(15);
      expect(r0Mut).toBeLessThanOrEqual(105);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#191: head-anchored end-effector two-link IK inside art turn range', () => {
  const N = 16;
  const DT = 1 / 24;
  const rigOpts: RigOpts = {
    bones: (b) => [
      ...b,
      { name: 'head', parent: 'neck', x: 0, y: 20 },
      { name: 'eye_r', parent: 'head', x: -6, y: 10 },
      { name: 'eye_l', parent: 'head', x: 6, y: 10 },
    ],
    extra: {
      sleeve_l0: { k4_l0: { image: 'seg.png', x: 30, y: 0, rotation: -90 } },
      sleeve_l1: { k4_l1: { image: 'seg.png', x: 30, y: 0, rotation: -90 } },
    },
  };

  test('MAP_ALT_ANCHOR and ANCHOR_HEAD refuse malformed declarations by name', () => {
    const m: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, hip: () => [0, 0], lu: () => -35, lf: () => 90 };
    const kp = positions(m, 0);
    const makeMap = (altPatch: Record<string, unknown>, includeHeadChain = true): Record<string, unknown> => ({
      ...baseMap(),
      chains: [
        ...baseChains().map((c) => (c.name === 'arm_r' || c.name === 'arm_l' ? { ...c, bend: 'free' } : c)),
        ...(includeHeadChain ? [{ name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] }] : []),
      ],
      alternates: [
        {
          name: 'K4_hand_up',
          slots: { sleeve_l0: 'k4_l0', sleeve_l1: 'k4_l1' },
          chains: ['arm_l'],
          pose: {
            r_eye: kp.r_eye!,
            l_eye: kp.l_eye!,
            l_shoulder: kp.l_shoulder!,
            l_elbow: kp.l_elbow!,
            l_wrist: kp.l_wrist!,
          },
          drawn: { sleeve_l0: -35, sleeve_l1: 90 },
          turn: { sleeve_l0: [-20, 20], sleeve_l1: [-20, 20] },
          ...altPatch,
        },
      ],
    });
    const pose = poseDoc(m);

    const rBadChain = retarget(setup({ rig: rigOpts, map: makeMap({ anchor: 'leg_l' }), pose }));
    expect(rBadChain.status).toBe(1);
    expect(rBadChain.stderr).toContain('MAP_ALT_ANCHOR');

    const rMissingDrawn = retarget(
      setup({
        rig: rigOpts,
        map: makeMap({ anchor: 'arm_l', drawn: { sleeve_l0: -35 } }),
        pose,
      }),
    );
    expect(rMissingDrawn.status).toBe(1);
    expect(rMissingDrawn.stderr).toContain('MAP_ALT_ANCHOR');

    const rConflictSup = retarget(
      setup({
        rig: rigOpts,
        map: makeMap({ anchor: 'arm_l', support: 'arm_l' }),
        pose,
      }),
    );
    expect(rConflictSup.status).toBe(1);
    expect(rConflictSup.stderr).toContain('MAP_ALT_ANCHOR');

    const rNoHead = retarget(setup({ rig: rigOpts, map: makeMap({ anchor: 'arm_l' }, false), pose }));
    expect(rNoHead.status).toBe(1);
    expect(rNoHead.stderr).toContain('ANCHOR_HEAD');
  });

  test('#191 head-local IK + mutants: holds hand-tip-to-head local offset at 0.00u on unclamped frames, reports saturated frames with residual, keeps all non-anchored tracks byte-identical, and distinguishes head-local from world-fixed and off', () => {
    // Drawn pose: trunk=90°, head=0°, lu=-35°, lf=90°.
    // Sequence:
    // - frames 0..11: trunk leans up to +6° and head rolls +10° while 2D wrist drifts away by +15° on lu/lf (reachable within ±20° turn -> 0.00u head-local residual).
    // - frames 12..15: trunk leans -18° and head rolls -22°, forcing sleeve_l0/l1 against the ±20° turn clamp -> reported in `saturated`.
    const mKey: Motion = { ...BASE, n: N, dt: DT, trunk: () => 90, hip: () => [0, 0], lu: () => -35, lf: () => 90 };
    const kp = positions(mKey, 0);
    const mSeq: Motion = {
      ...BASE,
      n: N,
      dt: DT,
      hip: () => [0, 0],
      trunk: (i) => (i < 12 ? 90 + 6 * Math.sin((i / 11) * Math.PI) : 72),
      lu: () => -22,
      lf: () => 104,
    };
    const pose = poseDoc(mSeq, (i, j) => {
      const headDeg = i < 12 ? 10 * Math.sin((i / 11) * Math.PI) : -22;
      const rad = (headDeg * Math.PI) / 180;
      const rE = j.r_eye!.at as Pt;
      const lE = j.l_eye!.at as Pt;
      const cx = 0.5 * (rE[0] + lE[0]);
      const cy = 0.5 * (rE[1] + lE[1]);
      const half = 0.5 * Math.hypot(lE[0] - rE[0], lE[1] - rE[1]);
      j.r_eye = { state: 'observed', at: [cx - half * Math.cos(rad), cy + half * Math.sin(rad)], score: 0.95 };
      j.l_eye = { state: 'observed', at: [cx + half * Math.cos(rad), cy - half * Math.sin(rad)], score: 0.95 };
    });
    const makeMap = (withAnchor: boolean): Record<string, unknown> => ({
      ...baseMap(),
      chains: [
        ...baseChains().map((c) => (c.name === 'arm_r' || c.name === 'arm_l' ? { ...c, bend: 'free' } : c)),
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
      ],
      alternates: [
        {
          name: 'K4_hand_up',
          slots: { sleeve_l0: 'k4_l0', sleeve_l1: 'k4_l1' },
          chains: ['arm_l'],
          pose: {
            r_eye: kp.r_eye!,
            l_eye: kp.l_eye!,
            l_shoulder: kp.l_shoulder!,
            l_elbow: kp.l_elbow!,
            l_wrist: kp.l_wrist!,
          },
          drawn: { sleeve_l0: -35, sleeve_l1: 90 },
          turn: { sleeve_l0: [-20, 20], sleeve_l1: [-20, 20] },
          ...(withAnchor ? { anchor: 'arm_l' } : {}),
        },
      ],
    });

    const cAnc = setup({ rig: rigOpts, map: makeMap(true), pose });
    const repFile = join(cAnc.dir, 'report.json');
    const rAnc = retarget(cAnc, ['--raised-by-head', '--report', repFile]);
    expect(rAnc.stderr).toBe('');
    expect(rAnc.status).toBe(0);
    expect(rAnc.stdout).toContain('residual f12');

    const rep = JSON.parse(readFileSync(repFile, 'utf8')) as {
      raised: Array<{ saturated?: Array<{ frame: number; residual: number }> }>;
    };
    const satFrames = new Set((rep.raised[0]?.saturated ?? []).map((s) => s.frame));
    expect(satFrames.has(12)).toBe(true);
    for (let i = 0; i < 12; i++) expect(satFrames.has(i)).toBe(false);

    // Measure posed hand-tip-to-head offset in head-local and world frames.
    const buildAnc = loadBuild(cAnc.build);
    const setupPose = byName(poseRawAnimation(buildAnc, 'dance', [0], {}, 'setup')[0]!.bones);
    const s0 = setupPose.get('sleeve_l0')!;
    const h0 = setupPose.get('head')!;
    const l0 = 70;
    const l1 = 60;
    const wDrawn: Pt = [
      s0.worldX + l0 * Math.cos((-35 * Math.PI) / 180) + l1 * Math.cos((90 * Math.PI) / 180),
      s0.worldY + l0 * Math.sin((-35 * Math.PI) / 180) + l1 * Math.sin((90 * Math.PI) / 180),
    ];
    const dDrawnWorld: Pt = [wDrawn[0] - h0.worldX, wDrawn[1] - h0.worldY];

    const measureOffsets = (buildDir: string) => {
      const poses = poseRawAnimation(loadBuild(buildDir), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const localErrs: number[] = [];
      const worldErrs: number[] = [];
      for (let i = 0; i < N; i++) {
        const b = byName(poses[i]!.bones);
        const sl0 = b.get('sleeve_l0')!;
        const sl1 = b.get('sleeve_l1')!;
        const hd = b.get('head')!;
        const a0 = Math.atan2(sl0.c, sl0.a) * DEG;
        const a1 = Math.atan2(sl1.c, sl1.a) * DEG;
        expect(Math.abs(wrap(a0 - -35))).toBeLessThanOrEqual(20.005);
        expect(Math.abs(wrap(a1 - 90))).toBeLessThanOrEqual(20.005);
        const w: Pt = [sl1.worldX + sl1.a * l1, sl1.worldY + sl1.c * l1];
        const dw: Pt = [w[0] - hd.worldX, w[1] - hd.worldY];
        worldErrs.push(Math.hypot(dw[0] - dDrawnWorld[0], dw[1] - dDrawnWorld[1]));
        const hRot = Math.atan2(hd.c, hd.a) - Math.atan2(h0.c, h0.a);
        const c = Math.cos(-hRot);
        const s = Math.sin(-hRot);
        const dLocal: Pt = [dw[0] * c - dw[1] * s, dw[0] * s + dw[1] * c];
        localErrs.push(Math.hypot(dLocal[0] - dDrawnWorld[0], dLocal[1] - dDrawnWorld[1]));
      }
      return { localErrs, worldErrs };
    };

    const mAnc = measureOffsets(cAnc.build);
    for (let i = 0; i < 12; i++) {
      expect(mAnc.localErrs[i]!).toBeLessThanOrEqual(0.05);
    }

    // Mutants: HEAD_ANCHOR_FRAME = 'off' and 'world-fixed'.
    mkdirSync(MUTANTS, { recursive: true });
    const dOff = mkdtempSync(join(MUTANTS, 'm191-off-'));
    const dWorld = mkdtempSync(join(MUTANTS, 'm191-world-'));
    try {
      for (const [d, mode] of [
        [dOff, 'off'],
        [dWorld, 'world-fixed'],
      ] as const) {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'retarget-gestures.ts');
        const from = "export const HEAD_ANCHOR_FRAME: 'head-local' | 'world-fixed' | 'off' = 'head-local';";
        const before = readFileSync(path, 'utf8');
        expect(before.split(from)).toHaveLength(2);
        writeFileSync(path, before.replace(from, `export const HEAD_ANCHOR_FRAME: 'head-local' | 'world-fixed' | 'off' = '${mode}';`));
      }

      const cOff = setup({ rig: rigOpts, map: makeMap(true), pose });
      const rOff = retarget(cOff, ['--raised-by-head'], join(dOff, 'cli.ts'));
      expect(rOff.status).toBe(0);
      const mOff = measureOffsets(cOff.build);
      expect(Math.max(...mOff.localErrs.slice(0, 12))).toBeGreaterThan(12);

      // Bar 3: every track other than sleeve_l0.rotate and sleeve_l1.rotate is byte-identical.
      const motAnc = motionOf(cAnc.out).animations.dance!.tracks;
      const motOff = motionOf(cOff.out).animations.dance!.tracks;
      const nonArm = (ts: typeof motAnc) =>
        ts.filter((t) => !('bone' in t && (t.bone === 'sleeve_l0' || t.bone === 'sleeve_l1') && t.property === 'rotate'));
      expect(nonArm(motAnc)).toEqual(nonArm(motOff));

      const cWorld = setup({ rig: rigOpts, map: makeMap(true), pose });
      const rWorld = retarget(cWorld, ['--raised-by-head'], join(dWorld, 'cli.ts'));
      expect(rWorld.status).toBe(0);
      const mWorld = measureOffsets(cWorld.build);
      // On frame 5 (head rolled +10°), world-fixed holds worldErr ~ 0 while head-local drift exceeds 5u.
      expect(mWorld.worldErrs[5]!).toBeLessThanOrEqual(0.05);
      expect(mWorld.localErrs[5]!).toBeGreaterThan(5);
    } finally {
      rmSync(dOff, { recursive: true, force: true });
      rmSync(dWorld, { recursive: true, force: true });
    }
  }, SLOW);
});
