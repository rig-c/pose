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
  ROOT,
  MUTANTS,
  RAD,
  SLOW,
  type Pt,
  made,
  type RigOpts,
  baseMap,
  type Motion,
  BASE,
  dir,
  poseDoc,
  setup,
  retarget,
  linesOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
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
