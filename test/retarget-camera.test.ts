import {
  afterEach,
  describe,
  expect,
  test,
  spawnSync,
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
  RAD,
  SLOW,
  type Pt,
  made,
  type RigOpts,
  baseChains,
  baseMap,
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
  worldAngle,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('figure growth over the dance (#159): rolling leg-scale straight length and bounded head-nod translate keep neck and legs within ±3% across camera zoom drift', () => {
  const N = 60;
  const DT = 1 / 24;
  const headRig: NonNullable<RigOpts['bones']> = (b) => [
    ...b,
    { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
    { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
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

  function zoomDriftPose(): Record<string, unknown> {
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
    return poseDoc(m, (i, j) => {
      // Camera zoom normalisation inflates the figure from 1.00x on frames 0..24 to 1.35x on frames 35..59,
      // while the shoulders drop relative to the eyes on the ending phrase.
      const z = i < 25 ? 1 : i < 35 ? 1 + (0.35 * (i - 25)) / 10 : 1.35;
      const cx = 100;
      const cy = 200;
      for (const k of Object.keys(j)) {
        const pt = j[k]!.at as Pt;
        j[k] = { ...j[k]!, at: [cx + (pt[0] - cx) * z, cy + (pt[1] - cy) * z] };
      }
      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 80 * z], score: 0.9 };
      j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 150 * z], score: 0.9 };
      j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 80 * z], score: 0.9 };
      j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 150 * z], score: 0.9 };
      if (i >= 40) {
        j.r_eye = { state: 'observed', at: [(j.r_eye!.at as Pt)[0], (j.r_eye!.at as Pt)[1] - 6], score: 0.9 };
        j.l_eye = { state: 'observed', at: [(j.l_eye!.at as Pt)[0], (j.l_eye!.at as Pt)[1] - 6], score: 0.9 };
      }
    });
  }

  test('keeps posed neck, thigh, shin, and whole-leg lengths at the ending within ±3% of frame 0 (and neck within ±2% on every frame)', () => {
    const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: zoomDriftPose() });
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const measureFrame = (idx: number) => {
      const b = byName(poses[idx]!.bones);
      const neck = Math.hypot(b.get('head')!.worldX - b.get('neck')!.worldX, b.get('head')!.worldY - b.get('neck')!.worldY);
      const rThigh = Math.hypot(b.get('leg_r1')!.worldX - b.get('leg_r0')!.worldX, b.get('leg_r1')!.worldY - b.get('leg_r0')!.worldY);
      const lThigh = Math.hypot(b.get('leg_l1')!.worldX - b.get('leg_l0')!.worldX, b.get('leg_l1')!.worldY - b.get('leg_l0')!.worldY);
      const r1 = b.get('leg_r1')!;
      const l1 = b.get('leg_l1')!;
      const rShin = Math.hypot(r1.a * 70, r1.c * 70);
      const lShin = Math.hypot(l1.a * 70, l1.c * 70);
      return { neck, rThigh, rShin, lThigh, lShin, rLeg: rThigh + rShin, lLeg: lThigh + lShin };
    };
    const f0 = measureFrame(0);
    const fEnd = measureFrame(55);
    for (const k of ['neck', 'rThigh', 'rShin', 'lThigh', 'lShin', 'rLeg', 'lLeg'] as const) {
      const ratio = fEnd[k] / f0[k];
      expect(ratio).toBeGreaterThanOrEqual(0.97);
      expect(ratio).toBeLessThanOrEqual(1.03);
    }
    for (let i = 0; i < N; i++) {
      const ratio = measureFrame(i).neck / f0.neck;
      expect(ratio).toBeGreaterThanOrEqual(0.98 - 1e-4);
      expect(ratio).toBeLessThanOrEqual(1.02 + 1e-4);
    }
  }, SLOW);

  test('mutant (#159): without rolling leg-scale normalisation and head-nod stretch bound, neck and legs grow > 20% at the ending', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm159-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-legs.ts');
      const before = readFileSync(path, 'utf8');
      const fromLeg = 'if (!inPlace && n > 25) {';
      const fromNod = 'const maxNod = !inPlace && neckRestLen > 1e-6 ? 0.02 * neckRestLen : Infinity;';
      expect(before.split(fromLeg)).toHaveLength(2);
      const nodPath = join(d, 'src', 'retarget-nod.ts');
      const nodBefore = readFileSync(nodPath, 'utf8');
      expect(nodBefore.split(fromNod)).toHaveLength(2);
      writeFileSync(path, before.replace(fromLeg, 'if (false) {'));
      writeFileSync(nodPath, nodBefore.replace(fromNod, 'const maxNod = Infinity;'));

      const cMut = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: zoomDriftPose() });
      const rMut = retarget(cMut, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const poses = poseRawAnimation(loadBuild(cMut.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
      const b0 = byName(poses[0]!.bones);
      const b55 = byName(poses[55]!.bones);
      const neck0 = Math.hypot(b0.get('head')!.worldX - b0.get('neck')!.worldX, b0.get('head')!.worldY - b0.get('neck')!.worldY);
      const neck55 = Math.hypot(b55.get('head')!.worldX - b55.get('neck')!.worldX, b55.get('head')!.worldY - b55.get('neck')!.worldY);
      const lThigh0 = Math.hypot(b0.get('leg_l1')!.worldX - b0.get('leg_l0')!.worldX, b0.get('leg_l1')!.worldY - b0.get('leg_l0')!.worldY);
      const lThigh55 = Math.hypot(b55.get('leg_l1')!.worldX - b55.get('leg_l0')!.worldX, b55.get('leg_l1')!.worldY - b55.get('leg_l0')!.worldY);
      expect(neck55 / neck0).toBeGreaterThan(1.2);
      expect(lThigh55 / lThigh0).toBeGreaterThan(1.2);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('continuous figure scale (#163) and --camera sidecar track (#161)', () => {
  const N = 80;
  const DT = 1 / 24;
  const headRig: NonNullable<RigOpts['bones']> = (b) => [
    ...b,
    { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
    { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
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

  function cameraEventPose(): Record<string, unknown> {
    // Slow rise 0..20 (1.00 -> 1.18), fast drop 20..35 (1.18 -> 1.03), slow rise 35..60 (1.03 -> 1.28), frozen hold 60..79 (1.28).
    const scaleAt = (i: number): number => {
      if (i <= 20) return 1 + (0.18 * i) / 20;
      if (i <= 35) return 1.18 - (0.15 * (i - 20)) / 15;
      if (i <= 60) return 1.03 + (0.25 * (i - 35)) / 25;
      return 1.28;
    };
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
    const doc = poseDoc(m, (i, j) => {
      const z = scaleAt(i);
      const cx = 100;
      const cy = 200;
      for (const k of Object.keys(j)) {
        const pt = j[k]!.at as Pt;
        j[k] = { ...j[k]!, at: [cx + (pt[0] - cx) * z, cy + (pt[1] - cy) * z] };
      }
      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 80 * z], score: 0.9 };
      j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 150 * z], score: 0.9 };
      j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 80 * z], score: 0.9 };
      j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 150 * z], score: 0.9 };
    });
    return {
      ...doc,
      cameraSource: 'hand',
      camera: Array.from({ length: N }, (_, i) => ({
        s: i < 20 ? 1 : i < 35 ? 0.92 : 0.78,
        tx: i * 0.5,
        ty: -i * 0.25,
        inliers: 100,
      })),
    };
  }

  test('continuous figure scale holds frozen spans within <= 0.5%, caps frame-to-frame steps at <= 1%, and --camera writes rig-pose-camera/1 while leaving motion.json 100% byte-identical', () => {
    const pose = cameraEventPose();
    const withoutCam = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
    const withCam = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
    const camFile = join(withCam.dir, 'camera.json');

    const flags = ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07'];
    const r0 = retarget(withoutCam, flags);
    const r1 = retarget(withCam, [...flags, '--camera', camFile]);
    expect(r0.status).toBe(0);
    expect(r1.status).toBe(0);

    // #161 Bar 1: motion.json is 100% byte-identical with and without --camera.
    const bytes0 = readFileSync(withoutCam.out, 'utf8');
    const bytes1 = readFileSync(withCam.out, 'utf8');
    expect(bytes1).toBe(bytes0);

    // #161 Bar 2 & #163 Bars 1-3: inspect camera.json and posed standing height.
    const cam = JSON.parse(readFileSync(camFile, 'utf8')) as {
      spec: string;
      frames: Array<{ frame: number; t: number; s: number; rawS: number; tx: number; ty: number; videoS: number }>;
      summary: { minS: number; maxS: number; maxStep: { step: number; frame: number; t: number }; endOverStart: number };
    };
    expect(cam.spec).toBe('rig-pose-camera/1');
    expect(cam.frames).toHaveLength(N);
    expect(cam.summary.maxStep.step).toBeLessThanOrEqual(0.01 + 1e-6);
    expect(cam.summary.endOverStart).toBeCloseTo(1.28, 2);

    // On the frozen ending span 60..79, figure scale s is held constant (variation <= 0.5%) and posed standing height varies <= 0.5%.
    const frozenS = cam.frames.slice(60, 80).map((f) => f.s);
    expect((Math.max(...frozenS) - Math.min(...frozenS)) / frozenS[0]!).toBeLessThanOrEqual(0.005);

    const poses = poseRawAnimation(loadBuild(withCam.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const standingHeight = (idx: number): number => {
      const b = byName(poses[idx]!.bones);
      const headY = b.get('head')!.worldY;
      const r1 = b.get('leg_r1')!;
      const l1 = b.get('leg_l1')!;
      const rAnkY = r1.worldY + r1.c * 70;
      const lAnkY = l1.worldY + l1.c * 70;
      return headY - Math.min(rAnkY, lAnkY);
    };
    const frozenH = Array.from({ length: 20 }, (_, k) => standingHeight(60 + k));
    expect((Math.max(...frozenH) - Math.min(...frozenH)) / frozenH[0]!).toBeLessThanOrEqual(0.005);
    expect(Math.abs(standingHeight(N - 1) / standingHeight(0) - 1)).toBeLessThanOrEqual(0.02);

    // ARG_PATH refusal when --camera points under a file (a missing directory is made since #239).
    writeFileSync(join(withCam.dir, 'not-a-dir'), '');
    const bad = retarget(withCam, [...flags, '--camera', join(withCam.dir, 'not-a-dir', 'camera.json')]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('ARG_PATH: --camera');
  }, SLOW);

  test('mutant (#163): without rate-limited projection (unsmoothed raw scale), a 15% single-frame spike violates the <= 1%/frame step bound', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm163-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs.ts');
      const from = 'export const FIGURE_SCALE_STEP = 0.01;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'export const FIGURE_SCALE_STEP = 0.5;'));

      // Pose with a sharp 8% step between frames 20 and 21.
      const m: Motion = { ...BASE, n: 40, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
      const pose = poseDoc(m, (i, j) => {
        const z = i < 20 ? 1 : 1.08 + 0.004 * (i - 20);
        const cx = 100;
        const cy = 200;
        for (const k of Object.keys(j)) {
          const pt = j[k]!.at as Pt;
          j[k] = { ...j[k]!, at: [cx + (pt[0] - cx) * z, cy + (pt[1] - cy) * z] };
        }
      });
      const cMut = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
      const camFile = join(cMut.dir, 'camera.json');
      const rMut = retarget(cMut, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--camera', camFile], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const cam = JSON.parse(readFileSync(camFile, 'utf8')) as { summary: { maxStep: { step: number } } };
      expect(cam.summary.maxStep.step).toBeGreaterThan(0.05);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('trunk smoothing under --reduce (#116): knot and handle smoothing keeps trunk local jitter <= 1.0 deg/f^2 under --leg-scale while leaving limbs within 0.05 and non-leg-scale runs byte-identical', () => {
  const N = 30;
  const DT = 1 / 30;
  const headRig: NonNullable<RigOpts['bones']> = (b) => [
    ...b,
    { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
    { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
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

  function noisyTrunkPose(): Record<string, unknown> {
    // Trunk and head carry high-frequency +/-0.75 deg jitter on top of a slow 2.5 deg sway.
    const trunkJitter = (i: number): number => 90 + 2.5 * Math.sin((2 * Math.PI * i) / 15) + (i % 2 === 0 ? 0.75 : -0.75);
    const headWave = (i: number): number => 2.5 * Math.sin((2 * Math.PI * i) / 15) + (i % 3 === 0 ? 0.75 : i % 3 === 1 ? -0.75 : 0.25);
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: trunkJitter };
    return poseDoc(m, (i, j) => {
      const neck = j.neck!.at as Pt;
      const hw = headWave(i) * RAD;
      const cx = neck[0];
      const cy = neck[1] - 20;
      const dx = 6 * Math.cos(hw);
      const dy = -6 * Math.sin(hw);
      j.r_eye = { state: 'observed', at: [cx - dx, cy - dy], score: 0.95 };
      j.l_eye = { state: 'observed', at: [cx + dx, cy + dy], score: 0.95 };
    });
  }

  function localRotateJitter(buildDir: string, boneName: string): number {
    const doc = loadBuild(buildDir);
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation').map((p) => byName(p.bones));
    const setupParent = new Map<string, string | null>();
    for (const b of doc.bones) setupParent.set(b.name, b.parent ?? null);
    const parent = setupParent.get(boneName) ?? null;
    const angles = poses.map((b) => {
      const w = worldAngle(b, boneName);
      if (!parent) return w;
      let d = w - worldAngle(b, parent);
      while (d > 180) d -= 360;
      while (d < -180) d += 360;
      return d;
    });
    let sum = 0;
    for (let i = 1; i < angles.length - 1; i++) {
      sum += Math.abs(angles[i + 1]! - 2 * angles[i]! + angles[i - 1]!);
    }
    return sum / (angles.length - 2);
  }

  test('smooths chest and head local jitter to <= 1.0 deg/f^2 under --leg-scale, holds limbs within 0.05, and leaves runs without --leg-scale byte-identical to mutant', () => {
    const pose = noisyTrunkPose();
    const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
    const repFile = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--reduce', '1', '--reduce-hip', '1', '--report', repFile]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const chestJit = localRotateJitter(c.build, 'chest');
    const headJit = localRotateJitter(c.build, 'head');
    const trunkMean = (chestJit + headJit) / 2;
    expect(trunkMean).toBeLessThanOrEqual(1.0);

    // Mutant without smoothTrunk leaves trunk mean jitter > 1.2 deg/f^2, while limbs stay within 0.05 and non-leg-scale runs are byte-identical.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm116-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'run.ts');
      const from = 'smoothTrunk(r.times, bones, tolerance, out, trunkBones);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, '// mutant: no smoothTrunk'));

      const cMut = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
      const mRepFile = join(cMut.dir, 'report.json');
      const rMut = retarget(cMut, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--reduce', '1', '--reduce-hip', '1', '--report', mRepFile], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutChestJit = localRotateJitter(cMut.build, 'chest');
      const mutHeadJit = localRotateJitter(cMut.build, 'head');
      const mutTrunkMean = (mutChestJit + mutHeadJit) / 2;
      expect(mutTrunkMean).toBeGreaterThan(1.2);
      expect(trunkMean).toBeLessThan(mutTrunkMean - 0.3);

      // Every limb bone's jitter and landing are unchanged within 0.05.
      const repOurs = JSON.parse(readFileSync(repFile, 'utf8')) as { landings: Array<{ bone: string; kind: string; worst: number }> };
      const repMut = JSON.parse(readFileSync(mRepFile, 'utf8')) as { landings: Array<{ bone: string; kind: string; worst: number }> };
      for (const limb of ['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1', 'leg_r0', 'leg_r1', 'leg_l0', 'leg_l1']) {
        expect(Math.abs(localRotateJitter(c.build, limb) - localRotateJitter(cMut.build, limb))).toBeLessThanOrEqual(0.05);
        const lOurs = repOurs.landings.find((b) => b.bone === limb && b.kind === 'angle')!.worst;
        const lMut = repMut.landings.find((b) => b.bone === limb && b.kind === 'angle')!.worst;
        expect(Math.abs(lOurs - lMut)).toBeLessThanOrEqual(0.05);
      }

      // Without --leg-scale (as on the dance under --reduce 1 alone), output is 100% byte-identical.
      const cNoLeg = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
      const cNoLegMut = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
      expect(retarget(cNoLeg, ['--bends', 'clamp', '--reduce', '1']).status).toBe(0);
      expect(retarget(cNoLegMut, ['--bends', 'clamp', '--reduce', '1'], join(d, 'cli.ts')).status).toBe(0);
      expect(readFileSync(cNoLeg.out, 'utf8')).toBe(readFileSync(cNoLegMut.out, 'utf8'));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('tools/pelvis.ts: --camera sidecar and residual zoom warning (#170)', () => {
  const N = 36;
  const DT = 1 / 24;
  const PELVIS_TOOL = join(ROOT, 'tools', 'pelvis.ts');
  const headRig: NonNullable<RigOpts['bones']> = (b) => [
    ...b,
    { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
    { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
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

  function runPelvis(args: string[]): { status: number; stdout: string; stderr: string } {
    const p = spawnSync(process.execPath, [PELVIS_TOOL, ...args], { cwd: ROOT, encoding: 'utf8' });
    return { status: p.status ?? 1, stdout: p.stdout ?? '', stderr: p.stderr ?? '' };
  }

  function zoomedPelvisPose(inPlace = false): Record<string, unknown> {
    // Window 0..17 has 16% camera zoom (1.00 -> 1.16); window 18..35 holds steady zoom (1.16 -> 1.18).
    // In both windows the dancer performs the same periodic crouch + lateral sway over a planted right foot.
    const zoomAt = (i: number): number => (i < 18 ? 1 + (0.16 * i) / 18 : 1.16 + (0.02 * (i - 18)) / 17);
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90 };
    const doc = poseDoc(m, (i, j) => {
      const z = inPlace ? 1 : zoomAt(i);
      const crouch = 1 - 0.08 * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i % 9)) / 9));
      const swayDeg = 6 * Math.sin((2 * Math.PI * (i % 18)) / 18);
      const swayRad = swayDeg * RAD;
      // Right ankle planted at (200, 500) in canonical space; camera zooms around top-left (0, 0).
      const rAnk: Pt = [200, 500];
      const legLen = 150 * crouch;
      const dx = -legLen * Math.sin(swayRad);
      const dy = -legLen * Math.cos(swayRad);
      const rHip: Pt = [rAnk[0] + dx, rAnk[1] + dy];
      const rKnee: Pt = [rAnk[0] + dx * (70 / 150), rAnk[1] + dy * (70 / 150)];
      const lHip: Pt = [rHip[0] + 30, rHip[1]];
      const lKnee: Pt = [rKnee[0] + 30, rKnee[1]];
      const lAnk: Pt = [rAnk[0] + 30, rAnk[1]];
      const mh: Pt = [(rHip[0] + lHip[0]) / 2, (rHip[1] + lHip[1]) / 2];
      const origR = j.r_hip!.at as Pt;
      const origL = j.l_hip!.at as Pt;
      const origMh: Pt = [(origR[0] + origL[0]) / 2, (origR[1] + origL[1]) / 2];
      const shiftX = mh[0] - origMh[0];
      const shiftY = mh[1] - origMh[1];
      for (const k of Object.keys(j)) {
        const pt = j[k]!.at as Pt;
        j[k] = { ...j[k]!, at: [(pt[0] + shiftX) * z, (pt[1] + shiftY) * z] };
      }
      j.r_hip = { state: 'observed', at: [rHip[0] * z, rHip[1] * z], score: 0.95 };
      j.l_hip = { state: 'observed', at: [lHip[0] * z, lHip[1] * z], score: 0.95 };
      j.r_knee = { state: 'observed', at: [rKnee[0] * z, rKnee[1] * z], score: 0.95 };
      j.l_knee = { state: 'observed', at: [lKnee[0] * z, lKnee[1] * z], score: 0.95 };
      j.r_ankle = { state: 'observed', at: [rAnk[0] * z, rAnk[1] * z], score: 0.95 };
      j.l_ankle = { state: 'observed', at: [lAnk[0] * z, lAnk[1] * z], score: 0.95 };
    });
    return inPlace ? { ...doc, travel: 'in-place' } : doc;
  }

  test('with --camera, zoomed windows pass and agree within 0.01; without --camera, warns and keeps raw ratios; refuses malformed camera and fails on mutant camera', () => {
    const pose = zoomedPelvisPose(false);
    const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
    const repFile = join(c.dir, 'report.json');
    const camFile = join(c.dir, 'camera.json');
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--report', repFile, '--camera', camFile]);
    expect(r.status).toBe(0);

    const outCam = join(c.dir, 'bands_cam.json');
    const pCam = runPelvis(['--build', c.build, '--pose', c.pose, '--map', c.map, '--report', repFile, '--camera', camFile, '--windows', '0-17,18-35', '--out', outCam]);
    expect(pCam.status).toBe(0);
    expect(pCam.stdout).not.toContain('warning:');
    expect(pCam.stdout).not.toContain('FAIL');

    const bandsCam = JSON.parse(readFileSync(outCam, 'utf8')) as {
      bands: Array<{
        window: [number, number];
        vertical: { ratio: number };
        lateral: { ratio: number };
        rebound: { median: number };
      }>;
    };
    const [b0, b1] = bandsCam.bands as [typeof bandsCam.bands[0], typeof bandsCam.bands[0]];
    expect(b0.vertical.ratio).toBeGreaterThanOrEqual(0.85);
    expect(b0.vertical.ratio).toBeLessThanOrEqual(1.15);
    expect(b0.lateral.ratio).toBeGreaterThanOrEqual(0.85);
    expect(b0.lateral.ratio).toBeLessThanOrEqual(1.15);
    expect(Math.abs(b0.vertical.ratio - b1.vertical.ratio)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(b0.lateral.ratio - b1.lateral.ratio)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(b0.rebound.median - b1.rebound.median)).toBeLessThanOrEqual(0.01);

    // Without --camera on the zoomed sequence: warning line appears, raw ratios still print.
    const outRaw = join(c.dir, 'bands_raw.json');
    const pRaw = runPelvis(['--build', c.build, '--pose', c.pose, '--map', c.map, '--report', repFile, '--windows', '0-17,18-35', '--out', outRaw]);
    expect(pRaw.status).toBe(0);
    const rawLines = pRaw.stdout.trim().split('\n');
    expect(rawLines[0]).toMatch(/^warning: sequence has residual camera zoom s /);
    expect(rawLines.slice(1).join('\n')).toContain('window 0–17:');
    expect(pRaw.stdout).toContain('FAIL');
    const bandsRaw = JSON.parse(readFileSync(outRaw, 'utf8')) as typeof bandsCam;
    expect(bandsRaw.bands[0]!.vertical.ratio).toBeGreaterThan(1.15);

    // Negative control 1: mutant camera with flat s=1 fails the vertical band on 0-17.
    const mutCamFile = join(c.dir, 'camera_mut.json');
    const camObj = JSON.parse(readFileSync(camFile, 'utf8')) as { spec: string; frames: Array<{ frame: number; t: number; s: number }> };
    writeFileSync(mutCamFile, JSON.stringify({ ...camObj, frames: camObj.frames.map((f) => ({ ...f, s: 1 })) }));
    const pMut = runPelvis(['--build', c.build, '--pose', c.pose, '--map', c.map, '--report', repFile, '--camera', mutCamFile, '--windows', '0-17,18-35']);
    expect(pMut.status).toBe(0);
    expect(pMut.stdout).toContain('FAIL');

    // Negative control 2: invalid --camera spec is refused with exit 2.
    const badCamFile = join(c.dir, 'camera_bad.json');
    writeFileSync(badCamFile, JSON.stringify({ spec: 'wrong/1', frames: [] }));
    const pBad = runPelvis(['--build', c.build, '--pose', c.pose, '--map', c.map, '--report', repFile, '--camera', badCamFile, '--windows', '0-17']);
    expect(pBad.status).toBe(2);
    expect(pBad.stderr).toContain('expected "rig-pose-camera/1"');

    // In-place sequence without --camera: no warning line printed.
    const inPlaceFile = join(c.dir, 'pose_inplace.json');
    writeFileSync(inPlaceFile, JSON.stringify({ ...JSON.parse(readFileSync(c.pose, 'utf8')), travel: 'in-place' }));
    const pInPlace = runPelvis(['--build', c.build, '--pose', inPlaceFile, '--map', c.map, '--report', repFile, '--windows', '0-17']);
    expect(pInPlace.status).toBe(0);
    expect(pInPlace.stdout).not.toContain('warning:');
  }, SLOW);
});

describe('posture-invariant figure scale and trunk scaley foreshortening (#172)', () => {
  const N = 45;
  const DT = 1 / 24;
  const headRig: NonNullable<RigOpts['bones']> = (b) => [
    ...b,
    { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
    { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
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

  function trunkBendPose(): Record<string, unknown> {
    // Fixed camera (true s = 1.0):
    // - frames 0..14: upright standing (trunkLen = 100)
    // - frames 15..29: head thrown back (trunkLen = 106.5, +6.5%)
    // - frames 30..44: forward bend toward camera (trunkLen = 82, -18%)
    const trunkRatioAt = (i: number): number => {
      if (i < 15) return 1.0;
      if (i < 30) return 1.065;
      return 0.82;
    };
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
    return poseDoc(m, (i, j) => {
      const ratio = trunkRatioAt(i);
      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      const mh: Pt = [(rHip[0] + lHip[0]) / 2, (rHip[1] + lHip[1]) / 2];
      const origNeck = j.neck!.at as Pt;
      const trunkLen0 = mh[1] - origNeck[1];
      const newNeckY = mh[1] - trunkLen0 * ratio;
      const dy = newNeckY - origNeck[1];
      for (const k of ['neck', 'r_shoulder', 'l_shoulder', 'r_elbow', 'l_elbow', 'r_wrist', 'l_wrist', 'nose', 'r_eye', 'l_eye', 'r_ear', 'l_ear']) {
        if (j[k]) {
          const pt = j[k]!.at as Pt;
          j[k] = { ...j[k]!, at: [pt[0], pt[1] + dy] };
        }
      }
      j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 80], score: 0.95 };
      j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 150], score: 0.95 };
      j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 80], score: 0.95 };
      j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 150], score: 0.95 };
    });
  }

  test('holds s(t) within [0.98, 1.02] on a fixed-camera trunk bend and carries trunk foreshortening/extension on chest:scaley within 3%', () => {
    const pose = trunkBendPose();
    const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
    const camFile = join(c.dir, 'camera.json');
    const repFile = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--camera', camFile, '--report', repFile]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const cam = JSON.parse(readFileSync(camFile, 'utf8')) as {
      summary: { minS: number; maxS: number };
      frames: Array<{ frame: number; s: number }>;
    };
    expect(cam.summary.minS).toBeGreaterThanOrEqual(0.98);
    expect(cam.summary.maxS).toBeLessThanOrEqual(1.02);

    const motion = JSON.parse(readFileSync(c.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const chestScaleY = motion.animations.dance.tracks.find((tr) => tr.bone === 'chest' && tr.property === 'scaley');
    expect(chestScaleY).toBeDefined();

    const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const rigTrunkLen = (idx: number): number => {
      const b = byName(poses[idx]!.bones);
      const ch = b.get('chest')!;
      const nk = b.get('neck')!;
      return Math.hypot(nk.worldX - ch.worldX, nk.worldY - ch.worldY);
    };
    const standLen = rigTrunkLen(0);
    // Frame 22 (head back, sequence ratio 1.065, clamped at 1.05): within 3% of 1.065.
    expect(Math.abs(rigTrunkLen(22) / standLen - 1.065) / 1.065).toBeLessThanOrEqual(0.03);
    // Frame 37 (forward bend, sequence ratio 0.82): within 3% of 0.82.
    expect(Math.abs(rigTrunkLen(37) / standLen - 0.82) / 0.82).toBeLessThanOrEqual(0.03);

    // Mutant: if rawFigureHeight reads nose-to-ankle instead of posture-invariant measures, forward bend drops s(t) below 0.95.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm172-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-camera.ts');
      const from = 'if (ar !== null && al !== null && hr !== null && hl !== null) {';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(
        path,
        before.replace(
          from,
          "if (ar !== null && al !== null) { const ns = heldPt('nose')!; return ar.map((r, i) => Math.max(r[1], al[i]![1]) - ns[i]![1]); } if (false) {",
        ),
      );
      const cMut = setup({ rig: { bones: headRig }, map: mapWithHead(), pose });
      const mutCamFile = join(cMut.dir, 'camera_mut.json');
      const rMut = retarget(cMut, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--camera', mutCamFile], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutCam = JSON.parse(readFileSync(mutCamFile, 'utf8')) as { summary: { minS: number } };
      expect(mutCam.summary.minS).toBeLessThan(0.95);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
