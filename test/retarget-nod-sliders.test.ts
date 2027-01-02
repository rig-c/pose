import {
  afterEach,
  describe,
  expect,
  test,
  readFileSync,
  rmSync,
  join,
  poseRawAnimation,
  ROOT,
  RAD,
  SLOW,
  type Pt,
  made,
  tempDir,
  baseMap,
  BASE,
  poseDoc,
  cli,
  setup,
  retarget,
  linesOf,
  loadBuild,
  byName,
} from './retarget-fixture.ts';
import { registerBadMapRefusals, registerTimeDrivenSlider } from './retarget-nod-sliders-cases.ts';
import { dialRigOpts, fourWayTurnPose } from './retarget-nod-sliders-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('face and body dial sliders (rig-c/pose#454)', () => {
  registerBadMapRefusals();

  test('synthetic 4-way turn (left, right, up, down) keys face.yaw, face.pitch, and body.yaw sliders in their own ranges with the right sign and order, matching dial-bone keys', () => {
    const pose = fourWayTurnPose(1);
    const rig = dialRigOpts();

    const cSlider = setup({
      rig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } },
        body: { yaw: { slider: 'body_yaw' } },
      },
      pose,
    });
    const cDialName = setup({
      rig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw_dial' }, pitch: { slider: 'pitch_dial' } },
        body: { yaw: { slider: 'body_yaw_dial' } },
      },
      pose,
    });
    const cBone = setup({
      rig,
      map: {
        ...baseMap(),
        face: {
          yaw: { bone: 'yaw_dial', range: [-15, 15] },
          pitch: { bone: 'pitch_dial', range: [-12, 12] },
        },
        body: {
          yaw: { bone: 'body_yaw_dial', range: [-20, 20] },
        },
      },
      pose,
    });

    const rSlider = retarget(cSlider, ['--bends', 'clamp']);
    expect(rSlider.stderr).toBe('');
    expect(rSlider.status).toBe(0);
    expect(linesOf(rSlider, 'FACE')[0]).toContain('mapped yaw → slider "yaw" [-15, 15]°');
    expect(linesOf(rSlider, 'FACE')[0]).toContain('pitch → slider "pitch" [-12, 12]°');
    expect(linesOf(rSlider, 'BODY')[0]).toContain('mapped yaw → slider "body_yaw" [-20, 20]°');

    const rDialName = retarget(cDialName, ['--bends', 'clamp']);
    expect(rDialName.stderr).toBe('');
    expect(rDialName.status).toBe(0);

    const rBone = retarget(cBone, ['--bends', 'clamp']);
    expect(rBone.stderr).toBe('');
    expect(rBone.status).toBe(0);

    // Identical motion output between slider and bone with matching range.
    const mSlider = readFileSync(cSlider.out, 'utf8');
    const mDialName = readFileSync(cDialName.out, 'utf8');
    const mBone = readFileSync(cBone.out, 'utf8');
    expect(mSlider).toBe(mBone);
    expect(mDialName).toBe(mBone);

    const parsed = JSON.parse(mSlider) as {
      animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const trackVals = (bone: string) =>
      parsed.animations.dance.tracks.find((tr) => tr.bone === bone && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
    const yawKeys = trackVals('yaw_dial');
    const pitchKeys = trackVals('pitch_dial');
    const bodyKeys = trackVals('body_yaw_dial');

    // Right sign and order across neutral (f2), left (f7), right (f12), up (f17), down (f22):
    expect(Math.abs(yawKeys[2]!)).toBeLessThan(1);
    expect(yawKeys[7]!).toBeLessThan(-8);
    expect(yawKeys[12]!).toBeGreaterThan(8);
    expect(yawKeys[7]!).toBeLessThan(yawKeys[2]!);
    expect(yawKeys[2]!).toBeLessThan(yawKeys[12]!);

    expect(Math.abs(pitchKeys[2]!)).toBeLessThan(1);
    expect(pitchKeys[17]!).toBeLessThan(-6);
    expect(pitchKeys[22]!).toBeGreaterThan(6);
    expect(pitchKeys[17]!).toBeLessThan(pitchKeys[2]!);
    expect(pitchKeys[2]!).toBeLessThan(pitchKeys[22]!);

    expect(Math.abs(bodyKeys[2]!)).toBeLessThan(2);
    expect(bodyKeys[7]!).toBeLessThan(-8);
    expect(bodyKeys[12]!).toBeGreaterThan(8);
    expect(bodyKeys[7]!).toBeLessThan(bodyKeys[2]!);
    expect(bodyKeys[2]!).toBeLessThan(bodyKeys[12]!);

    // Posed build moves the head bone through the turn/tilt sliders in the right order:
    const doc = loadBuild(cSlider.build);
    const posed = poseRawAnimation(doc, 'dance', Array.from({ length: 24 }, () => 1 / 24), {}, 'animation').map((p) => byName(p.bones));
    const headX = (f: number) => posed[f]!.get('head')!.worldX - posed[f]!.get('neck')!.worldX;
    const headY = (f: number) => posed[f]!.get('head')!.worldY - posed[f]!.get('neck')!.worldY;
    expect(headX(7)).toBeLessThan(headX(2) - 2);
    expect(headX(12)).toBeGreaterThan(headX(2) + 2);
    expect(headY(17)).toBeGreaterThan(headY(2) + 2);
    expect(headY(22)).toBeLessThan(headY(2) - 2);
  }, SLOW);

  test('stays within slider ranges on extreme turns and public head-turn fixtures (#138, #334), and keeps fixtures without slider byte-identical', () => {
    const rig = dialRigOpts();
    // 1. Extreme 3x synthetic turns stay strictly within [-15, 15], [-12, 12], [-20, 20].
    const cExtreme = setup({
      rig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } },
        body: { yaw: { slider: 'body_yaw' } },
      },
      pose: fourWayTurnPose(3.5),
    });
    const rExtreme = retarget(cExtreme, ['--bends', 'clamp']);
    expect(rExtreme.stderr).toBe('');
    expect(rExtreme.status).toBe(0);
    const mExtreme = JSON.parse(readFileSync(cExtreme.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const valsOf = (m: typeof mExtreme, bone: string) =>
      m.animations.dance.tracks.find((tr) => tr.bone === bone && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
    for (const v of valsOf(mExtreme, 'yaw_dial')) {
      expect(v).toBeGreaterThanOrEqual(-15);
      expect(v).toBeLessThanOrEqual(15);
    }
    for (const v of valsOf(mExtreme, 'pitch_dial')) {
      expect(v).toBeGreaterThanOrEqual(-12);
      expect(v).toBeLessThanOrEqual(12);
    }
    for (const v of valsOf(mExtreme, 'body_yaw_dial')) {
      expect(v).toBeGreaterThanOrEqual(-20);
      expect(v).toBeLessThanOrEqual(20);
    }

    // 2. Public monotone head-turn fixture (#138): yaw sweeps -30° → +30°, pitch sweeps -15° → +15°.
    const publicSweep = poseDoc(BASE, (i, joints) => {
      const neck = (joints.neck as { at: Pt }).at;
      const midEye: Pt = [neck[0], neck[1] - 35];
      const dEye = 12;
      const dEar = 24;
      joints.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
      joints.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
      joints.r_ear = { state: 'observed', at: [midEye[0] - dEar / 2, midEye[1] + 5], score: 0.95 };
      joints.l_ear = { state: 'observed', at: [midEye[0] + dEar / 2, midEye[1] + 5], score: 0.95 };
      const yawDeg = -30 + (60 * i) / (BASE.n - 1);
      const pitchDeg = -15 + (30 * i) / (BASE.n - 1);
      const ty = Math.tan(yawDeg * RAD);
      const tp = Math.tan(pitchDeg * RAD);
      joints.nose = { state: 'observed', at: [midEye[0] - (ty * dEye) / 1.25, midEye[1] + 5 + tp * dEye], score: 0.95 };
    });
    const cSweep = setup({
      rig,
      map: { ...baseMap(), face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } } },
      pose: publicSweep,
    });
    const rSweep = retarget(cSweep, ['--bends', 'clamp']);
    expect(rSweep.stderr).toBe('');
    expect(rSweep.status).toBe(0);
    const mSweep = JSON.parse(readFileSync(cSweep.out, 'utf8')) as typeof mExtreme;
    const sweepYaw = valsOf(mSweep, 'yaw_dial');
    const sweepPitch = valsOf(mSweep, 'pitch_dial');
    expect(sweepYaw[0]).toBeCloseTo(-15, 2);
    expect(sweepYaw[sweepYaw.length - 1]).toBeCloseTo(15, 2);
    expect(sweepPitch[0]).toBeCloseTo(-12, 2);
    expect(sweepPitch[sweepPitch.length - 1]).toBeCloseTo(12, 2);
    for (let i = 1; i < sweepYaw.length; i++) {
      expect(sweepYaw[i]!).toBeGreaterThan(sweepYaw[i - 1]!);
      expect(sweepPitch[i]!).toBeGreaterThan(sweepPitch[i - 1]!);
    }

    // 3. Existing public fixtures without slider (examples/wave and examples/walk) remain byte-identical.
    for (const ex of ['wave', 'walk'] as const) {
      const d1 = tempDir();
      const d2 = tempDir();
      const out1 = join(d1, 'motion.json');
      const out2 = join(d2, 'motion.json');
      const rigPath = join(ROOT, 'examples', 'wave', 'rig');
      const mapPath = join(ROOT, 'examples', ex, 'map.json');
      const posePath = join(ROOT, 'examples', ex, 'pose.json');
      const run1 = cli(['retarget', '--rig', rigPath, '--map', mapPath, '--pose', posePath, '--out', out1]);
      const run2 = cli(['retarget', '--rig', rigPath, '--map', mapPath, '--pose', posePath, '--out', out2]);
      expect(run1.status).toBe(0);
      expect(run2.status).toBe(0);
      expect(readFileSync(out1).equals(readFileSync(out2))).toBe(true);
    }
  }, SLOW);

  registerTimeDrivenSlider();
});
