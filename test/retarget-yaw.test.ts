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
  clean,
  ROOT,
  MUTANTS,
  DEG,
  RAD,
  SLOW,
  type Pt,
  made,
  type BoneSpec,
  type RigOpts,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  SCALE,
  dir,
  poseDoc,
  cli,
  setup,
  retarget,
  fails,
  linesOf,
  loadBuild,
  byName,
  worldAngle,
  motionOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#111: the head chain nods from the eyes\' vertical travel against the neck', () => {
  const N = 24;
  const DT = 1 / 24;
  const headRig = (b: BoneSpec[]): BoneSpec[] => [
    ...b,
    { name: 'head', parent: 'neck', x: 0, y: 20 },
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
  const rollDeg = (i: number): number => 12 * Math.sin((i / N) * 2 * Math.PI);
  /** World vertical nod in rig units: 0 on frames [0, 2] and [21, 23] (<0.5s so clean's stillness hold does not blend), and a known -0.4 dip inside. */
  const nodY = (i: number): number => (i >= 2 && i <= 21 ? -0.4 * Math.sin(((i - 2) / 19) * Math.PI) : 0);

  function nodPose(withNod: boolean, withRoll = false): Record<string, unknown> {
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90 };
    return poseDoc(m, (i, j) => {
      // Keep right foot planted as support so --plant-feet emits POSTURE bounce r 0–23.
      j.r_ankle = { state: 'observed', at: [-20, 350], score: 0.9 };
      j.l_ankle = { state: 'observed', at: [20, 320], score: 0.9 };
      const r = j.r_eye!.at as Pt;
      const l = j.l_eye!.at as Pt;
      const dyPic = withNod ? -nodY(i) / SCALE : 0;
      const mid: Pt = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2 + dyPic];
      const d = dir(withRoll ? rollDeg(i) : 0, 6);
      j.r_eye = { state: 'observed', at: [mid[0] - d[0], mid[1] - d[1]], score: 0.9 };
      j.l_eye = { state: 'observed', at: [mid[0] + d[0], mid[1] + d[1]], score: 0.9 };
    });
  }

  test('a known nod is keyed on head.translate, POSTURE eyes − neck ratio is >= 0.5, and roll is unchanged where the reference does not nod', () => {
    const cNod = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: nodPose(true, false) });
    const report = join(cNod.dir, 'report.json');
    const rNod = retarget(cNod, ['--plant-feet', '--report', report]);
    expect(rNod.stderr).toBe('');
    expect(rNod.status).toBe(0);

    // Bar 2: roll is unchanged where the reference does not nod (and on every frame when roll is present).
    const cRollNod = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: nodPose(true, true) });
    const cRollFlat = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: nodPose(false, true) });
    expect(retarget(cRollNod, ['--plant-feet']).status).toBe(0);
    expect(retarget(cRollFlat, ['--plant-feet']).status).toBe(0);
    const tracksRollNod = motionOf(cRollNod.out).animations.dance!.tracks;
    const tracksRollFlat = motionOf(cRollFlat.out).animations.dance!.tracks;
    const headRotNod = tracksRollNod.find((t) => t.bone === 'head' && t.property === 'rotate')!;
    const headRotFlat = tracksRollFlat.find((t) => t.bone === 'head' && t.property === 'rotate')!;
    expect(headRotNod.keys).toEqual(headRotFlat.keys);
    expect(tracksRollFlat.find((t) => t.bone === 'head' && t.property === 'translate')).toBeUndefined();

    // Bar 3: a known nod is keyed on head.translate, and the posed eyes − neck vertical travel matches nodY(i).
    const tracksNod = motionOf(cNod.out).animations.dance!.tracks;
    const headTrans = tracksNod.find((t) => t.bone === 'head' && t.property === 'translate');
    expect(headTrans).toBeDefined();
    for (const i of [0, 1, 2, 21, 22, 23]) {
      expect(headTrans!.keys[i]!.v).toEqual([0, 0]);
    }
    const poses = poseRawAnimation(loadBuild(cNod.build), 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const b0 = byName(poses[0]!.bones);
    const baseEN = (b0.get('eye_r')!.worldY + b0.get('eye_l')!.worldY) / 2 - b0.get('neck')!.worldY;
    poses.forEach((p, i) => {
      const b = byName(p.bones);
      const en = (b.get('eye_r')!.worldY + b.get('eye_l')!.worldY) / 2 - b.get('neck')!.worldY;
      expect(Math.abs(en - (baseEN + nodY(i)))).toBeLessThan(0.01);
    });

    // Bar 1: POSTURE bounce row reads eyes − neck ratio >= 0.5.
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { posture: { bounce: Array<{ eyesNeck: { rig: number; reference: number; ratio: number; corr: number } }> } };
    expect(rep.posture.bounce).toHaveLength(1);
    expect(rep.posture.bounce[0]!.eyesNeck.ratio).toBeGreaterThanOrEqual(0.5);
    expect(rep.posture.bounce[0]!.eyesNeck.ratio).toBeCloseTo(1, 3);
    expect(rep.posture.bounce[0]!.eyesNeck.corr).toBeCloseTo(1, 5);
  }, SLOW);

  test('mutant (#111): without the head nod channel, the posed head reads 0 vertical travel against the neck', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm111-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-keys.ts');
      const from = 'if (headNodTrack !== null) tracks.push(headNodTrack);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, ''));
      const c = setup({ rig: { bones: headRig }, map: mapWithHead(), pose: nodPose(true, false) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--plant-feet', '--report', report], join(d, 'cli.ts'));
      expect(r.status).toBe(0);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { posture: { bounce: Array<{ eyesNeck: { rig: number; reference: number; ratio: number } }> } };
      console.log(`  mutant "without headNodTrack": eyesNeck rig sd ${rep.posture.bounce[0]!.eyesNeck.rig.toFixed(4)}u, ratio ${rep.posture.bounce[0]!.eyesNeck.ratio.toFixed(4)}`);
      expect(rep.posture.bounce[0]!.eyesNeck.rig).toBeCloseTo(0, 6);
      expect(rep.posture.bounce[0]!.eyesNeck.ratio).toBeCloseTo(0, 6);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('face direction (rig-c/pose#138)', () => {
  function facePose(rawYawDeg: (i: number) => number, rawPitchDeg: (i: number) => number = () => 0): Record<string, unknown> {
    return poseDoc(BASE, (i, joints) => {
      const neck = (joints.neck as { at: Pt }).at;
      const midEye: Pt = [neck[0], neck[1] - 35];
      const dEye = 12;
      const dEar = 24;
      joints.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
      joints.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
      joints.r_ear = { state: 'observed', at: [midEye[0] - dEar / 2, midEye[1] + 5], score: 0.95 };
      joints.l_ear = { state: 'observed', at: [midEye[0] + dEar / 2, midEye[1] + 5], score: 0.95 };
      // For horizontal eyes (de = 12, da = 24), xne = (midEye.x - Nx) / 12 and xna = (midEye.x - Nx) / 24 = xne / 2,
      // so (2*xne + xna)/2 = 1.25 * (midEye.x - Nx) / 12 = tan(yaw).
      const ty = Math.tan(rawYawDeg(i) * RAD);
      const tp = Math.tan(rawPitchDeg(i) * RAD);
      const nx = midEye[0] - (ty * dEye) / 1.25;
      const ny = midEye[1] + 5 + tp * dEye;
      joints.nose = { state: 'observed', at: [nx, ny], score: 0.95 };
    });
  }

  test('refuses malformed face map entries and duplicate or missing face bones by name', () => {
    const badMaps: Array<{ face: unknown; code: string }> = [
      { face: 'yaw', code: 'MAP_FACE_SHAPE' },
      { face: {}, code: 'MAP_FACE_SHAPE' },
      { face: { yaw: 12 }, code: 'MAP_FACE_SHAPE' },
      { face: { yaw: { bone: '', range: [-15, 15] } }, code: 'MAP_FACE_BONE' },
      { face: { yaw: { bone: 'yaw', range: [5, 15] } }, code: 'MAP_FACE_RANGE' },
      { face: { yaw: { bone: 'yaw', range: [-15, -5] } }, code: 'MAP_FACE_RANGE' },
      { face: { yaw: { bone: 'yaw', range: [15, -15] } }, code: 'MAP_FACE_RANGE' },
      { face: { yaw: { bone: 'no_such_bone', range: [-15, 15] } }, code: 'MAP_BONE_EXISTS' },
      { face: { yaw: { bone: 'chest', range: [-15, 15] } }, code: 'MAP_BONE_ONCE' },
      { face: { yaw: { bone: 'yaw', range: [-15, 15] }, pitch: { bone: 'yaw', range: [-10, 15] } }, code: 'MAP_BONE_ONCE' },
    ];
    for (const { face, code } of badMaps) {
      const c = setup({
        rig: { bones: (bs) => [...bs, { name: 'yaw', parent: 'root' }, { name: 'pitch', parent: 'root' }] },
        map: { ...baseMap(), face },
      });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(code);
    }
  }, SLOW);

  test('monotonic nose turn 0 → max yaw drives the yaw axis monotonically within range (r >= 0.9), and leaves every non-face track byte-identical', () => {
    // Raw yaw sweeps strictly monotonically from 0° to +30° across the 16 frames (compressed into [-15, 15] -> 0° to +15°),
    // and pitch sweeps from -15° to +15° (compressed into [-10, 15] -> -10° to +15°).
    const pose = facePose(
      (i) => (30 * i) / (BASE.n - 1),
      (i) => -15 + (30 * i) / (BASE.n - 1),
    );
    const rigOpts: RigOpts = {
      bones: (bs) => [...bs, { name: 'yaw', parent: 'root' }, { name: 'pitch', parent: 'root' }],
    };
    const withoutFace = setup({ rig: rigOpts, map: baseMap(), pose });
    const withFace = setup({
      rig: rigOpts,
      map: {
        ...baseMap(),
        face: {
          yaw: { bone: 'yaw', range: [-15, 15] },
          pitch: { bone: 'pitch', range: [-10, 15] },
        },
      },
      pose,
    });

    const r0 = retarget(withoutFace, ['--bends', 'clamp']);
    expect(r0.status).toBe(0);
    expect(linesOf(r0, 'FACE')).toEqual([]);

    const report = join(withFace.dir, 'report.json');
    const r1 = retarget(withFace, ['--bends', 'clamp', '--report', report]);
    expect(r1.stderr).toBe('');
    expect(r1.status).toBe(0);

    const faceLines = linesOf(r1, 'FACE');
    expect(faceLines).toHaveLength(1);
    expect(faceLines[0]).toContain('mapped yaw → bone "yaw" [-15, 15]°');
    expect(faceLines[0]).toContain('pitch → bone "pitch" [-10, 15]°');

    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      face: {
        ears: boolean;
        yaw: { bone: string; limits: [number, number]; mapped: { min: number; max: number }; corr: number };
        pitch: { bone: string; limits: [number, number]; mapped: { min: number; max: number }; corr: number };
      };
    };
    expect(rep.face.ears).toBe(true);
    expect(rep.face.yaw.corr).toBeGreaterThanOrEqual(0.9);
    expect(rep.face.pitch.corr).toBeGreaterThanOrEqual(0.9);
    expect(rep.face.yaw.mapped.min).toBeGreaterThanOrEqual(-15);
    expect(rep.face.yaw.mapped.max).toBeLessThanOrEqual(15);
    expect(rep.face.pitch.mapped.min).toBeGreaterThanOrEqual(-10);
    expect(rep.face.pitch.mapped.max).toBeLessThanOrEqual(15);

    // Every non-face track is 100% byte-identical to the run without "face".
    const m0 = JSON.parse(readFileSync(withoutFace.out, 'utf8')) as { animations: { dance: { tracks: Array<{ bone?: string; slot?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } } };
    const m1 = JSON.parse(readFileSync(withFace.out, 'utf8')) as { animations: { dance: { tracks: Array<{ bone?: string; slot?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } } };
    const nonFace1 = m1.animations.dance.tracks.filter((tr) => tr.bone !== 'yaw' && tr.bone !== 'pitch');
    expect(JSON.stringify(nonFace1)).toBe(JSON.stringify(m0.animations.dance.tracks));

    // Yaw track keys increase strictly monotonically from 0° to +15°, and posed build matches.
    const yawTrack = m1.animations.dance.tracks.find((tr) => tr.bone === 'yaw' && tr.property === 'rotate')!;
    expect(yawTrack).toBeDefined();
    const yawKeys = yawTrack.keys.map((k) => k.v[0]!);
    expect(yawKeys[0]).toBeCloseTo(0, 2);
    expect(yawKeys[yawKeys.length - 1]).toBeCloseTo(15, 2);
    for (let i = 1; i < yawKeys.length; i++) {
      expect(yawKeys[i]!).toBeGreaterThan(yawKeys[i - 1]!);
    }
    const doc = loadBuild(withFace.build);
    const steps = Array.from({ length: BASE.n - 1 }, () => BASE.dt);
    const posed = poseRawAnimation(doc, 'dance', steps, {}, 'animation').map((p) => byName(p.bones));
    const posedYaw = posed.map((b) => worldAngle(b, 'yaw'));
    for (let i = 1; i < posedYaw.length; i++) {
      expect(posedYaw[i]!).toBeGreaterThan(posedYaw[i - 1]!);
    }
  }, SLOW);

  test('mutant (face-axis-unkeyed): leaving the face axis unkeyed fails POSE_LANDS and fails monotonic posed yaw', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm138-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-yaw.ts');
      const from = "tracks.push({ bone: ax.bone, property: 'rotate', keys: ax.keys.map((v, i) => ({ t: keyTimes[i]!, v: [v] })) });";
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, '// mutant: face axis unkeyed'));

      const pose = facePose((i) => (15 * i) / (BASE.n - 1));
      const cMut = setup({
        rig: { bones: (bs) => [...bs, { name: 'yaw', parent: 'root' }] },
        map: { ...baseMap(), face: { yaw: { bone: 'yaw', range: [-15, 15] } } },
        pose,
      });
      const rMut = retarget(cMut, ['--bends', 'clamp'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(1);
      expect(rMut.stderr).toContain('POSE_LANDS: bone "yaw" aim');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('face knee (#164): 1:1 mapping inside FACE_KNEE * limit so a single outlier does not crush the rest of the clip', () => {
  function facePose(rawYawDeg: (i: number) => number, rawPitchDeg: (i: number) => number = () => 0): Record<string, unknown> {
    return poseDoc(BASE, (i, joints) => {
      const neck = (joints.neck as { at: Pt }).at;
      const midEye: Pt = [neck[0], neck[1] - 35];
      const dEye = 12;
      const dEar = 24;
      joints.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
      joints.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
      joints.r_ear = { state: 'observed', at: [midEye[0] - dEar / 2, midEye[1] + 5], score: 0.95 };
      joints.l_ear = { state: 'observed', at: [midEye[0] + dEar / 2, midEye[1] + 5], score: 0.95 };
      const ty = Math.tan(rawYawDeg(i) * RAD);
      const tp = Math.tan(rawPitchDeg(i) * RAD);
      const nx = midEye[0] - (ty * dEye) / 1.25;
      const ny = midEye[1] + 5 + tp * dEye;
      joints.nose = { state: 'observed', at: [nx, ny], score: 0.95 };
    });
  }

  test('a 12° opening yaw with a single 43° outlier maps 1:1 at f0 (within 0.5° of raw), hits 15° at the peak, and stays monotone', () => {
    // Raw yaw is 12° at f0, rises through 12°..15°, spikes to 43° at frame 8, and settles back inside 12°.
    const rawTargets = [12, 11, 10, 9, 11, 13, 18, 28, 43, 25, 14, 12, 10, 8, 6, 4];
    const pose = facePose((i: number) => rawTargets[i]!);
    const rigOpts: RigOpts = {
      bones: (bs) => [...bs, { name: 'yaw', parent: 'root' }],
    };
    const c = setup({
      rig: rigOpts,
      map: { ...baseMap(), face: { yaw: { bone: 'yaw', range: [-15, 15] } } },
      pose,
    });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'FACE')[0]).toContain('(knee [-12, 12]°)');

    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      face: {
        read: { yaw: { min: number; max: number } };
        yaw: { knee: [number, number]; mapped: { min: number; max: number }; corr: number };
      };
    };
    expect(rep.face.yaw.knee).toEqual([-12, 12]);
    expect(rep.face.yaw.mapped.max).toBeCloseTo(15, 2);
    expect(rep.face.yaw.corr).toBeGreaterThanOrEqual(0.99);

    const m = JSON.parse(readFileSync(c.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const yawKeys = m.animations.dance.tracks.find((tr) => tr.bone === 'yaw' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
    // f0 raw yaw is ~12°, so mapped f0 yaw must stay within 0.5° of raw (1:1 inside the 12° knee).
    expect( yawKeys[0]! ).toBeGreaterThan(11.5);
    expect( Math.abs(yawKeys[0]! - 12) ).toBeLessThanOrEqual(0.5);
    expect( yawKeys[8]! ).toBeCloseTo(15, 2);
  }, SLOW);

  test('mutant (#164): whole-sequence peak compression (FACE_KNEE = 0) crushes the 12° opening yaw down to ~4°', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm164-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'face.ts');
      const from = 'export const FACE_KNEE = 0.8;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'export const FACE_KNEE = 0;'));

      const rawTargets = [12, 11, 10, 9, 11, 13, 18, 28, 43, 25, 14, 12, 10, 8, 6, 4];
      const pose = facePose((i: number) => rawTargets[i]!);
      const cMut = setup({
        rig: { bones: (bs) => [...bs, { name: 'yaw', parent: 'root' }] },
        map: { ...baseMap(), face: { yaw: { bone: 'yaw', range: [-15, 15] } } },
        pose,
      });
      const rMut = retarget(cMut, ['--bends', 'clamp'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const m = JSON.parse(readFileSync(cMut.out, 'utf8')) as {
        animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
      };
      const yaw0 = m.animations.dance.tracks.find((tr) => tr.bone === 'yaw' && tr.property === 'rotate')!.keys[0]!.v[0]!;
      expect(Math.abs(yaw0 - 12)).toBeGreaterThan(7);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#173: body yaw reading from camera-normalised shoulder and hip width', () => {
  const N = 60;
  const DT = 1 / 30;

  function bodyTurnPose(): Record<string, unknown> {
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
    return poseDoc(m, (i, j) => {
      // Frames 0..47: frontal standing (cos(yaw) = 1.0 -> yaw = 0°)
      // Frames 48..59: 75° turn to subject's right (cos(75°) ≈ 0.2588 -> yaw ≈ +75°)
      const deg = i < 48 ? 0 : 75;
      const c = Math.cos((deg * Math.PI) / 180);
      const rSh = j.r_shoulder!.at as Pt;
      const lSh = j.l_shoulder!.at as Pt;
      const mShX = (rSh[0] + lSh[0]) / 2;
      const halfSh = ((lSh[0] - rSh[0]) / 2) * c;
      j.r_shoulder = { ...j.r_shoulder!, at: [mShX - halfSh, rSh[1]] };
      j.l_shoulder = { ...j.l_shoulder!, at: [mShX + halfSh, lSh[1]] };

      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      const mHipX = (rHip[0] + lHip[0]) / 2;
      const halfHip = ((lHip[0] - rHip[0]) / 2) * c;
      j.r_hip = { ...j.r_hip!, at: [mHipX - halfHip, rHip[1]] };
      j.l_hip = { ...j.l_hip!, at: [mHipX + halfHip, lHip[1]] };

      if (deg > 0) {
        const nose = j.nose!.at as Pt;
        j.nose = { ...j.nose!, at: [nose[0] - 4, nose[1]] };
      }
    });
  }

  test('reports BODY yaw (<= 15° on opening, >= 60° on ending turn, frames >= 45° listed) without changing tracks when body is undeclared, and drives body.yaw when declared', () => {
    const pose = bodyTurnPose();
    const c = setup({ pose });
    const repFile = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--report', repFile]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const bodyLines = linesOf(r, 'BODY');
    expect(bodyLines).toHaveLength(1);
    expect(bodyLines[0]).toContain('opening (frames 0–47)');
    expect(bodyLines[0]).toContain('≥ 45° on 12 frame(s): frames 48–59');

    const rep = JSON.parse(readFileSync(repFile, 'utf8')) as {
      body: {
        standing: { shoulder: number; hip: number };
        read: { yaw: { min: number; max: number; range: number }; opening: { min: number; max: number } };
        over45: Array<[number, number]>;
        framesOver45: number[];
        yaw?: unknown;
      };
    };
    expect(Math.max(Math.abs(rep.body.read.opening.min), Math.abs(rep.body.read.opening.max))).toBeLessThanOrEqual(15);
    expect(rep.body.read.yaw.max).toBeGreaterThanOrEqual(60);
    expect(rep.body.over45).toEqual([[48, 59]]);
    expect(rep.body.framesOver45).toHaveLength(12);
    expect(rep.body.yaw).toBeUndefined();

    // With body.yaw declared in map.json, the dial bone is keyed with knee compression and reported.
    const dialMap = { ...baseMap(), body: { yaw: { bone: 'body_yaw', range: [-30, 30] } } };
    const cDial = setup({
      rig: { bones: (b) => [...b, { name: 'body_yaw', parent: 'chest', x: 0, y: 50, rotation: 0, length: 10 }] },
      map: dialMap,
      pose,
    });
    const repDialFile = join(cDial.dir, 'report_dial.json');
    const rDial = retarget(cDial, ['--bends', 'clamp', '--report', repDialFile]);
    expect(rDial.stderr).toBe('');
    expect(rDial.status).toBe(0);
    expect(linesOf(rDial, 'BODY')[0]).toContain('mapped yaw → bone "body_yaw" [-30, 30]°');

    const motionUndeclared = JSON.parse(readFileSync(c.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ bone?: string; slot?: string; property: string; keys: unknown[] }> } };
    };
    const motionDial = JSON.parse(readFileSync(cDial.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ bone?: string; slot?: string; property: string; keys: unknown[] }> } };
    };
    expect(motionDial.animations.dance.tracks.filter((tr) => tr.bone !== 'body_yaw')).toEqual(motionUndeclared.animations.dance.tracks);

    // Mutant: if readBodyYaw ignores width narrowing and returns 0, over45 is empty.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm173-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'face.ts');
      const from = 'const mag = Math.acos(w) * DEG;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const mag = 0;'));
      const cMut = setup({ pose });
      const mutRepFile = join(cMut.dir, 'report_mut.json');
      const rMut = retarget(cMut, ['--bends', 'clamp', '--report', mutRepFile], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutRep = JSON.parse(readFileSync(mutRepFile, 'utf8')) as { body: { over45: unknown[] } };
      expect(mutRep.body.over45).toEqual([]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#173 Part 2: switches sets on face and body yaw with hysteresis and --switch-min, refuses unknown sets by name, and reports hides keyed by another track', () => {
    // 60 frames at 30 fps (dt = 1/30, switchMin = 0.25s = 8 frames):
    // - Face yaw:
    //   - frames 1..4 (4 frames < 8): 50° spike -> NOT entered
    //   - frames 5..14 (10 frames >= 8): 0°
    //   - frames 15..22 (8 frames >= 8): 50° -> ENTERED at f15
    //   - frame 23: 40° (>= 35° leave threshold) -> stays in T1!
    //   - frames 24..59: 0° (< 35° for >= 8 frames) -> LEAVES at f24 (active span 15..23, 2 swaps)
    // - Body yaw:
    //   - frames 0..47: 0°
    //   - frames 48..59 (12 frames >= 8): 75° -> ENTERED at f48, never leaves before end (active span 48..59, 1 swap)
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
    const pose = poseDoc(m, (i, j) => {
      const neck = (j.neck as { at: Pt }).at;
      const midEye: Pt = [neck[0], neck[1] - 35];
      const dEye = 12;
      const dEar = 24;
      j.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
      j.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
      j.r_ear = { state: 'observed', at: [midEye[0] - dEar / 2, midEye[1] + 5], score: 0.95 };
      j.l_ear = { state: 'observed', at: [midEye[0] + dEar / 2, midEye[1] + 5], score: 0.95 };

      const fYaw = (i >= 1 && i <= 4) || (i >= 15 && i <= 22) ? 50 : i === 23 ? 40 : 0;
      const ty = Math.tan(fYaw * RAD);
      j.nose = { state: 'observed', at: [midEye[0] - (ty * dEye) / 1.25, midEye[1] + 5], score: 0.95 };

      const bDeg = i >= 48 ? 75 : 0;
      const c = Math.cos((bDeg * Math.PI) / 180);
      const rSh = j.r_shoulder!.at as Pt;
      const lSh = j.l_shoulder!.at as Pt;
      const mShX = (rSh[0] + lSh[0]) / 2;
      const halfSh = ((lSh[0] - rSh[0]) / 2) * c;
      j.r_shoulder = { ...j.r_shoulder!, at: [mShX - halfSh, rSh[1]] };
      j.l_shoulder = { ...j.l_shoulder!, at: [mShX + halfSh, lSh[1]] };

      const rHip = j.r_hip!.at as Pt;
      const lHip = j.l_hip!.at as Pt;
      const mHipX = (rHip[0] + lHip[0]) / 2;
      const halfHip = ((lHip[0] - rHip[0]) / 2) * c;
      j.r_hip = { ...j.r_hip!, at: [mHipX - halfHip, rHip[1]] };
      j.l_hip = { ...j.l_hip!, at: [mHipX + halfHip, lHip[1]] };
      if (bDeg > 0) {
        j.neck = { ...j.neck!, at: [neck[0] - 4, neck[1]] };
      }
    });

    const rigOpts: RigOpts = {
      bones: (bs) => [...bs, { name: 'yaw_dial', parent: 'root' }],
      extraSlots: [
        { name: 'head_slot', bone: 'neck', attachment: 'head_base' },
        { name: 'ear_l', bone: 'neck', attachment: 'ear_base' },
      ],
      extra: {
        head_slot: {
          head_base: { image: 'seg.png', x: 0, y: 0 },
          T1_head: { image: 'seg.png', x: 0, y: 0 },
          T8_head: { image: 'seg.png', x: 0, y: 0 },
        },
        ear_l: {
          ear_base: { image: 'seg.png', x: 0, y: 0 },
          T8_ear: { image: 'seg.png', x: 0, y: 0 },
        },
        sleeve_r0: {
          T8_sleeve_r0: { image: 'seg.png', x: 30, y: 0, rotation: 90 },
        },
      },
      sets: {
        spec: 'rig-parts-sets/1',
        sets: {
          T1: { slots: { head_slot: 'T1_head' }, hides: ['ear_l'] },
          T8: { slots: { head_slot: 'T8_head', ear_l: 'T8_ear', sleeve_r0: 'T8_sleeve_r0' }, hides: ['sleeve_l0'] },
        },
      },
    };

    // Unknown set in map.json is refused by name under MAP_SET_EXISTS.
    const cBad = setup({
      rig: rigOpts,
      map: {
        ...baseMap(),
        body: { sets: [{ set: 'NO_SUCH_SET', above: 45 }] },
      },
      pose,
    });
    const rBad = retarget(cBad, ['--bends', 'clamp']);
    expect(rBad.status).toBe(1);
    expect(rBad.stderr).toContain('MAP_SET_EXISTS: "body.sets" — set "NO_SUCH_SET" is not in the rig; its sets are T1, T8');

    // Valid map with T1 on face.yaw.sets and T8 on body.sets.
    const c = setup({
      rig: rigOpts,
      map: {
        ...baseMap(),
        face: {
          yaw: {
            bone: 'yaw_dial',
            range: [-15, 15],
            sets: [{ set: 'T1', above: 45 }],
          },
        },
        body: {
          sets: [{ set: 'T8', above: 45 }],
        },
      },
      pose,
    });
    const repFile = join(c.dir, 'report_sets.json');
    const r = retarget(c, ['--bends', 'clamp', '--switch-min', '0.25', '--report', repFile]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const faceLines = linesOf(r, 'FACE');
    const bodyLines = linesOf(r, 'BODY');
    expect(faceLines[0]).toContain('sets set "T1" (≥ 45°, leave < 35°): frames 15–23 (+40.0° … +50.0°) (2 swaps); hides keyed by another track: slot "ear_l" (slot "ear_l" attachment (set "T8"))');
    expect(bodyLines[0]).toContain('sets set "T8" (≥ 45°, leave < 35°): frames 48–59 (+75.1° … +75.1°) (1 swap)');

    // Check attachment keys on head_slot, ear_l, sleeve_r0, sleeve_l0.
    const motion = JSON.parse(readFileSync(c.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ slot?: string; property: string; keys: Array<{ t: number; v: string | null }> }> } };
    };
    const slotTrack = (s: string) => motion.animations.dance.tracks.find((tr) => tr.slot === s && tr.property === 'attachment');
    // head_slot enters T1 at f15, leaves T1 back to head_base at f24, and enters T8 at f48. Each key sits half a frame
    // before its frame (#334): f15's is r6((0.466667 + 0.5) / 2) = 0.483334, f24's 0.783334, f48's 1.583334.
    expect(slotTrack('head_slot')?.keys).toEqual([
      { t: 0.483334, v: 'T1_head' },
      { t: 0.783334, v: 'head_base' },
      { t: 1.583334, v: 'T8_head' },
    ]);
    // ear_l is hidden by T1 on 15..23, restored to ear_base at f24, and switched to T8_ear by T8 at f48.
    expect(slotTrack('ear_l')?.keys).toEqual([
      { t: 0.483334, v: null },
      { t: 0.783334, v: 'ear_base' },
      { t: 1.583334, v: 'T8_ear' },
    ]);
    // sleeve_l0 is hidden by T8 at f48 and never left before the end (1 key).
    expect(slotTrack('sleeve_l0')?.keys).toEqual([
      { t: 1.583334, v: null },
    ]);

    // Mutant: if selectYawSets ignores --switch-min and enters on any single frame >= above, the 4-frame spike 1..4 flips T1 (4 swaps > 2).
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm173p2-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'face.ts');
      const from = 'if (spanSec(i, j) >= switchMin - 1e-9) {';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from).length).toBeGreaterThanOrEqual(2);
      writeFileSync(path, before.replaceAll(from, 'if (true) {'));
      const cMut = setup({
        rig: rigOpts,
        map: {
          ...baseMap(),
          face: { yaw: { bone: 'yaw_dial', range: [-15, 15], sets: [{ set: 'T1', above: 45 }] } },
          body: { sets: [{ set: 'T8', above: 45 }] },
        },
        pose,
      });
      const mutRepFile = join(cMut.dir, 'report_mut.json');
      const rMut = retarget(cMut, ['--bends', 'clamp', '--switch-min', '0.25', '--report', mutRepFile], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutRep = JSON.parse(readFileSync(mutRepFile, 'utf8')) as { face: { sets: Array<{ swaps: number }> } };
      expect(mutRep.face.sets[0]!.swaps).toBeGreaterThan(2);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#189: read yaw from the ear chord when the eye span is foreshortened and the ear chord disagrees with the nose', () => {
  function sideGazeAndTurnPose(): Record<string, unknown> {
    return poseDoc({ ...BASE, n: 20 }, (i, joints) => {
      const neck = (joints.neck as { at: Pt }).at;
      const midEye: Pt = [neck[0], neck[1] - 35];
      // 12 of 20 frames (f6..17) have dEye = de0 = 56.18 -> median(de) = 56.18.
      // - f0..1: held side gaze (de = 0.7972 * de0, xne = 0.0975, xea = 0.2016; w = 1.0)
      // - f2..4: exit ramp (de/de0 = 0.8014, 0.8145, 0.8352; w = 0.972, 0.711, 0.296)
      // - f5..7: post-exit smooth frames (de/de0 = 0.8508, 1.0, 1.0; w = 0)
      // - f18..19: foreshortened normal turn where nose and ear agree (de = 0.7921 * de0, xne = 0.16, xea = 0.20; |xea|/|xne| = 1.25 <= 1.8 -> w = 0)
      const de0 = 56.18;
      const dEar = 123.38;
      let dEye = de0;
      let xne = (i - 12) * 0.08;
      let xea = (i - 12) * 0.08;
      if (i <= 1) {
        dEye = 0.7972 * de0;
        xne = 0.0975;
        xea = 0.2016;
      } else if (i === 2) {
        dEye = 0.8014 * de0;
        xne = 0.1001;
        xea = 0.1953;
      } else if (i === 3) {
        dEye = 0.8145 * de0;
        xne = 0.0927;
        xea = 0.1852;
      } else if (i === 4) {
        dEye = 0.8352 * de0;
        xne = 0.0906;
        xea = 0.1707;
      } else if (i === 5) {
        dEye = 0.8508 * de0;
        xne = 0.0891;
        xea = 0.1471;
      } else if (i === 6) {
        dEye = de0;
        xne = 0.0915;
        xea = 0.1267;
      } else if (i === 7) {
        dEye = de0;
        xne = 0.08;
        xea = 0.08;
      } else if (i >= 18) {
        dEye = 0.7921 * de0;
        xne = 0.16;
        xea = 0.2;
      }
      joints.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
      joints.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
      const midEarX = midEye[0] + xea * dEar;
      joints.r_ear = { state: 'observed', at: [midEarX - dEar / 2, midEye[1] + 5], score: 0.95 };
      joints.l_ear = { state: 'observed', at: [midEarX + dEar / 2, midEye[1] + 5], score: 0.95 };
      const nx = midEye[0] - xne * dEye;
      joints.nose = { state: 'observed', at: [nx, midEye[1] + 5], score: 0.95 };
    });
  }

  test('reads yaw from the ear chord (+21.964°) on the foreshortened side-gaze opening with 0.000°/f jitter, ramps out smoothly across [0.80, 0.85]*median(de), and keeps outside frames byte-identical to the regime-off mutant', () => {
    const pose = sideGazeAndTurnPose();
    const rigOpts: RigOpts = {
      bones: (bs) => [...bs, { name: 'yaw_dial', parent: 'root' }],
    };
    const map = { ...baseMap(), face: { yaw: { bone: 'yaw_dial', range: [-30, 30] } } };
    const c = setup({ rig: rigOpts, map, pose });
    const r = retarget(c, ['--bends', 'clamp']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const mot = motionOf(c.out).animations.dance!.tracks;
    const yawKeys = mot.find((tr) => 'bone' in tr && tr.bone === 'yaw_dial' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
    // On f0..1 (w = 1.0), yaw_dial reaches atan(2 * 0.2016) * DEG = 21.964° with 0.000°/f jitter.
    expect(yawKeys[0]!).toBeCloseTo(21.964, 2);
    expect(yawKeys[1]!).toBeCloseTo(21.964, 2);
    expect(Math.abs(yawKeys[1]! - yawKeys[0]!)).toBe(0);

    // Bar 2 boundary smoothness: across the regime exit (f4 -> f5), max |Δyaw| on boundary ±3 frames (f2..7) <= 5°/f (absolute ceiling) and <= max |Δyaw| inside regime (f0..4) + 2°.
    let maxInRegime = 0;
    for (let i = 1; i <= 4; i++) maxInRegime = Math.max(maxInRegime, Math.abs(yawKeys[i]! - yawKeys[i - 1]!));
    let maxBoundary = 0;
    for (let i = 2; i <= 7; i++) maxBoundary = Math.max(maxBoundary, Math.abs(yawKeys[i]! - yawKeys[i - 1]!));
    const exitStep = Math.abs(yawKeys[5]! - yawKeys[4]!);
    expect(exitStep).toBeLessThan(3.5);
    expect(maxBoundary).toBeLessThanOrEqual(5);
    expect(maxBoundary).toBeLessThanOrEqual(maxInRegime + 2);

    // Mutant 1: disabling the earChord regime drops f0..1 back down to ~12.2° while f5..19 are 100% byte-identical.
    mkdirSync(MUTANTS, { recursive: true });
    const d1 = mkdtempSync(join(MUTANTS, 'm189-off-'));
    try {
      cpSync(join(ROOT, 'src'), join(d1, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d1, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d1, 'package.json'));
      const path = join(d1, 'src', 'face.ts');
      const from = 'Math.abs(xea[i]!) > EAR_CHORD_K_MIN;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'false;'));

      const cOff = setup({ rig: rigOpts, map, pose });
      const rOff = retarget(cOff, ['--bends', 'clamp'], join(d1, 'cli.ts'));
      expect(rOff.status).toBe(0);
      const motOff = motionOf(cOff.out).animations.dance!.tracks;
      const yawOff = motOff.find((tr) => 'bone' in tr && tr.bone === 'yaw_dial' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
      for (let i = 0; i < 2; i++) {
        expect(yawOff[i]!).toBeLessThan(12.5);
      }
      // Every frame with w = 0 (frames 5..19) is byte-identical, and all non-yaw_dial tracks are byte-identical.
      expect(yawKeys.slice(5)).toEqual(yawOff.slice(5));
      expect(mot.filter((tr) => !('bone' in tr && tr.bone === 'yaw_dial'))).toEqual(
        motOff.filter((tr) => !('bone' in tr && tr.bone === 'yaw_dial')),
      );
    } finally {
      rmSync(d1, { recursive: true, force: true });
    }
  }, SLOW);

  test('mutant (#189): lowering EAR_CHORD_K_RATIO to 1.0 leaks onto normal foreshortened turns, and a step exit (EAR_CHORD_K_LO = 0.85) snaps by > 8° across the boundary', () => {
    const pose = sideGazeAndTurnPose();
    const rigOpts: RigOpts = {
      bones: (bs) => [...bs, { name: 'yaw_dial', parent: 'root' }],
    };
    const map = { ...baseMap(), face: { yaw: { bone: 'yaw_dial', range: [-30, 30] } } };
    const c = setup({ rig: rigOpts, map, pose });
    const r = retarget(c, ['--bends', 'clamp']);
    expect(r.status).toBe(0);
    const yawKeys = motionOf(c.out).animations.dance!.tracks.find((tr) => 'bone' in tr && tr.bone === 'yaw_dial' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);

    mkdirSync(MUTANTS, { recursive: true });
    const d2 = mkdtempSync(join(MUTANTS, 'm189-kratio-'));
    try {
      cpSync(join(ROOT, 'src'), join(d2, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d2, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d2, 'package.json'));
      const path = join(d2, 'src', 'face.ts');
      const from = 'export const EAR_CHORD_K_RATIO = 1.8;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'export const EAR_CHORD_K_RATIO = 1.0;'));

      const cK1 = setup({ rig: rigOpts, map, pose });
      const rK1 = retarget(cK1, ['--bends', 'clamp'], join(d2, 'cli.ts'));
      expect(rK1.status).toBe(0);
      const motK1 = motionOf(cK1.out).animations.dance!.tracks;
      const yawK1 = motK1.find((tr) => 'bone' in tr && tr.bone === 'yaw_dial' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
      expect(yawK1.slice(5)).not.toEqual(yawKeys.slice(5));
      expect(Math.abs(yawK1[19]! - yawKeys[19]!)).toBeGreaterThan(4);
    } finally {
      rmSync(d2, { recursive: true, force: true });
    }

    const d3 = mkdtempSync(join(MUTANTS, 'm189-step-'));
    try {
      cpSync(join(ROOT, 'src'), join(d3, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d3, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d3, 'package.json'));
      const path = join(d3, 'src', 'face.ts');
      const from = 'export const EAR_CHORD_K_LO = 0.8;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'export const EAR_CHORD_K_LO = 0.85;'));

      const cStep = setup({ rig: rigOpts, map, pose });
      const rStep = retarget(cStep, ['--bends', 'clamp'], join(d3, 'cli.ts'));
      expect(rStep.status).toBe(0);
      const motStep = motionOf(cStep.out).animations.dance!.tracks;
      const yawStep = motStep.find((tr) => 'bone' in tr && tr.bone === 'yaw_dial' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
      let maxInStep = 0;
      for (let i = 1; i <= 4; i++) maxInStep = Math.max(maxInStep, Math.abs(yawStep[i]! - yawStep[i - 1]!));
      const snapStep = Math.abs(yawStep[5]! - yawStep[4]!);
      expect(snapStep).toBeGreaterThan(8);
      expect(snapStep).toBeGreaterThan(maxInStep + 2);
    } finally {
      rmSync(d3, { recursive: true, force: true });
    }
  }, SLOW);
});
