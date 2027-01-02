import {
  cpSync,
  expect,
  join,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  test,
  writeFileSync,
  MUTANTS,
  ROOT,
  SLOW,
  baseMap,
  retarget,
  setup,
  type RigOpts,
} from './retarget-fixture.ts';
import { dialRigOpts, fourWayTurnPose } from './retarget-nod-sliders-fixture.ts';

export function registerBadMapRefusals(): void {
  test('refuses by name when a map names both bone and slider, a malformed slider, a slider the rig lacks, or a duplicate slider', () => {
    const badMaps: Array<{ map: Record<string, unknown>; code: string; text: string }> = [
      {
        map: { ...baseMap(), face: { yaw: { bone: 'yaw_dial', slider: 'yaw', range: [-15, 15] } } },
        code: 'MAP_FACE_BONE',
        text: '"face.yaw"',
      },
      {
        map: { ...baseMap(), face: { pitch: { bone: 'pitch_dial', slider: 'pitch', range: [-12, 12] } } },
        code: 'MAP_FACE_BONE',
        text: '"face.pitch"',
      },
      {
        map: { ...baseMap(), body: { yaw: { bone: 'body_yaw_dial', slider: 'body_yaw', range: [-20, 20] } } },
        code: 'MAP_BODY_BONE',
        text: '"body.yaw"',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: '' } } },
        code: 'MAP_FACE_BONE',
        text: '"face.yaw"',
      },
      {
        map: { ...baseMap(), body: { yaw: { slider: '' } } },
        code: 'MAP_BODY_BONE',
        text: '"body.yaw"',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: 'no_such_slider' } } },
        code: 'MAP_SLIDER_EXISTS',
        text: 'slider "no_such_slider" is not in the rig',
      },
      {
        map: { ...baseMap(), body: { yaw: { slider: 'missing_body_slider' } } },
        code: 'MAP_SLIDER_EXISTS',
        text: 'slider "missing_body_slider" is not in the rig',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: 'yaw' }, pitch: { slider: 'yaw' } } },
        code: 'MAP_BONE_ONCE',
        text: 'yaw_dial',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: 'yaw' } }, body: { yaw: { bone: 'yaw_dial', range: [-15, 15] } } },
        code: 'MAP_BONE_ONCE',
        text: 'yaw_dial',
      },
    ];
    for (const { map, code, text } of badMaps) {
      const c = setup({ rig: dialRigOpts(), map });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(code);
      expect(r.stderr).toContain(text);
    }
  }, SLOW);
}

export function registerTimeDrivenSlider(): void {
  test('time-driven slider (bone: null) keys { slider, property: "time" } in [0, duration] with the right sign and order, and mutant flipping slider range fails sign/order', () => {
    const pose = fourWayTurnPose(1);
    const baseRig = dialRigOpts();
    const timeRig: RigOpts = {
      ...baseRig,
      constraints: [
        { name: 'yaw_time', type: 'slider', animation: 'turn', additive: true, mix: 1 },
        { name: 'pitch_time', type: 'slider', animation: 'tilt', additive: true, mix: 1 },
      ],
    };
    const cTime = setup({
      rig: timeRig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw_time' }, pitch: { slider: 'pitch_time' } },
      },
      pose,
    });
    const rTime = retarget(cTime, ['--bends', 'clamp']);
    expect(rTime.stderr).toBe('');
    expect(rTime.status).toBe(0);
    const mTime = JSON.parse(readFileSync(cTime.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ slider?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const yawTime = mTime.animations.dance.tracks.find((tr) => tr.slider === 'yaw_time' && tr.property === 'time')!.keys.map((k) => k.v[0]!);
    const pitchTime = mTime.animations.dance.tracks.find((tr) => tr.slider === 'pitch_time' && tr.property === 'time')!.keys.map((k) => k.v[0]!);
    for (const v of yawTime) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1.875);
    }
    for (const v of pitchTime) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1.5);
    }
    expect(yawTime[7]!).toBeLessThan(0.9375 - 0.3);
    expect(Math.abs(yawTime[2]! - 0.9375)).toBeLessThan(0.1);
    expect(yawTime[12]!).toBeGreaterThan(0.9375 + 0.3);
    expect(pitchTime[17]!).toBeLessThan(0.75 - 0.25);
    expect(Math.abs(pitchTime[2]! - 0.75)).toBeLessThan(0.1);
    expect(pitchTime[22]!).toBeGreaterThan(0.75 + 0.25);

    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm454-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'face.ts');
      const from = 'const degs = raw.map((x) => (x < 0 ? -mapKneeSide(-x, limNeg, peakNeg) : mapKneeSide(x, limPos, peakPos)));';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const degs = raw.map((x) => -(x < 0 ? -mapKneeSide(-x, limNeg, peakNeg) : mapKneeSide(x, limPos, peakPos)));'));

      const cMut = setup({
        rig: dialRigOpts(),
        map: {
          ...baseMap(),
          face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } },
        },
        pose,
      });
      const rMut = retarget(cMut, ['--bends', 'clamp'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mMut = JSON.parse(readFileSync(cMut.out, 'utf8')) as {
        animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
      };
      const mutYaw = mMut.animations.dance.tracks.find((tr) => tr.bone === 'yaw_dial' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
      expect(mutYaw[7]!).toBeGreaterThan(0);
      expect(mutYaw[12]!).toBeLessThan(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
}
