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
  firstFrames,
  keysOnFrameTimes,
  type MotionDoc,
  ROOT,
  CLI,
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
  add,
  poseDoc,
  cli,
  setup,
  retarget,
  linesOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#334: the face and body yaw sets\' attachment keys sit half a frame before the frame they show on', () => {
  // A head turn at 24 fps: the face yaw at 50° (T1 enters at ≥ 45°) on frames 13–21, 26–47, 55–59 and 70–78, 0° elsewhere;
  // the body turned 75° (T8) on frames 31–41. --switch-min 0.1 s (3 frames) keeps every span and gap.
  const N = 96;
  const FPS = 24;
  const FACE: Array<[number, number]> = [[13, 21], [26, 47], [55, 59], [70, 78]];
  const BODY: Array<[number, number]> = [[31, 41]];
  const inAny = (spans: Array<[number, number]>, i: number) => spans.some(([a, b]) => i >= a && i <= b);
  const m: Motion = { ...BASE, n: N, dt: 1 / FPS, hip: () => [0, 0], trunk: () => 90, ru: () => 120, rf: () => 128, lu: () => 60, lf: () => 50, rt: () => -90, rs: () => -95, lt: () => -90, ls: () => -90 };
  const pose = poseDoc(m, (i, j) => {
    const neck = (j.neck as { at: Pt }).at;
    const midEye: Pt = [neck[0], neck[1] - 35];
    j.r_eye = { state: 'observed', at: [midEye[0] - 6, midEye[1]], score: 0.95 };
    j.l_eye = { state: 'observed', at: [midEye[0] + 6, midEye[1]], score: 0.95 };
    j.r_ear = { state: 'observed', at: [midEye[0] - 12, midEye[1] + 5], score: 0.95 };
    j.l_ear = { state: 'observed', at: [midEye[0] + 12, midEye[1] + 5], score: 0.95 };
    const ty = Math.tan((inAny(FACE, i) ? 50 : 0) * RAD);
    j.nose = { state: 'observed', at: [midEye[0] - (ty * 12) / 1.25, midEye[1] + 5], score: 0.95 };
    const c = Math.cos((inAny(BODY, i) ? 75 : 0) * RAD);
    for (const [r, l] of [['r_shoulder', 'l_shoulder'], ['r_hip', 'l_hip']] as const) {
      const a = j[r]!.at as Pt;
      const b = j[l]!.at as Pt;
      const mx = (a[0] + b[0]) / 2;
      const half = ((b[0] - a[0]) / 2) * c;
      j[r] = { ...j[r]!, at: [mx - half, a[1]] };
      j[l] = { ...j[l]!, at: [mx + half, b[1]] };
    }
  });
  const rigOpts: RigOpts = {
    bones: (bs) => [...bs, { name: 'yaw_dial', parent: 'root' }],
    extraSlots: [
      { name: 'head_slot', bone: 'neck', attachment: 'head_base' },
      { name: 'body_slot', bone: 'chest', attachment: 'body_base' },
    ],
    extra: {
      head_slot: { head_base: { image: 'seg.png', x: 0, y: 0 }, T1_head: { image: 'seg.png', x: 0, y: 0 } },
      body_slot: { body_base: { image: 'seg.png', x: 0, y: 0 }, T8_body: { image: 'seg.png', x: 0, y: 0 } },
    },
    sets: { spec: 'rig-parts-sets/1', sets: { T1: { slots: { head_slot: 'T1_head' }, hides: [] }, T8: { slots: { body_slot: 'T8_body' }, hides: [] } } },
  };
  const map = { ...baseMap(), face: { yaw: { bone: 'yaw_dial', range: [-15, 15], sets: [{ set: 'T1', above: 45 }] } }, body: { sets: [{ set: 'T8', above: 45 }] } };
  type Out = { motion: MotionDoc & { animations: { dance: { tracks: Array<{ slot?: string; property: string; keys: Array<{ t: number; v: string | null }> }> } } }; frameTimes: number[]; face: Array<[number, number]>; body: Array<[number, number]> };
  const run = (cliPath = CLI): Out => {
    const c = setup({ rig: rigOpts, map, pose });
    const rep = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--switch-min', '0.1', '--report', rep], cliPath);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const report = JSON.parse(readFileSync(rep, 'utf8')) as { frameTimes: number[]; face: { sets: Array<{ spans: Array<[number, number]> }> }; body: { sets: Array<{ spans: Array<[number, number]> }> } };
    return { motion: JSON.parse(readFileSync(c.out, 'utf8')) as Out['motion'], frameTimes: report.frameTimes, face: report.face.sets[0]!.spans, body: report.body.sets[0]!.spans };
  };
  /** Per swap, `slot frame f: shows on g` where the render's reading shows the key on another frame than its span says. */
  const late = (o: Out): string[] => {
    const rows: string[] = [];
    for (const [slot, spans] of [['head_slot', o.face], ['body_slot', o.body]] as const) {
      const want = spans.flatMap(([lo, hi]) => (hi + 1 < N ? [lo, hi + 1] : [lo]));
      const keys = o.motion.animations.dance.tracks.find((tr) => tr.slot === slot && tr.property === 'attachment')!.keys;
      expect(keys).toHaveLength(want.length);
      firstFrames(keys, N, FPS).forEach((g, k) => {
        if (g !== want[k]) rows.push(`${slot} frame ${want[k]} (t=${keys[k]!.t}): shows on ${g}`);
      });
    }
    return rows;
  };

  test('every yaw swap first shows on the frame its span starts or ends on, read as the render reads it; no discrete key is on a frame time', () => {
    const o = run();
    expect(o.face).toEqual(FACE);
    expect(o.body).toEqual(BODY);
    expect(keysOnFrameTimes(o.motion, o.frameTimes)).toEqual([]);
    expect(late(o)).toEqual([]);
  }, SLOW);

  test('mutant: the yaw keys written on their frames\' exact times sit on frame times, and 7 of the 10 swaps show a frame late', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm334-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-yaw.ts');
      const from = 'keys.push({ t: keyAtFrame(keyTimes, i), v });';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'keys.push({ t: keyTimes[i]!, v });'));
      const o = run(join(d, 'cli.ts'));
      expect(keysOnFrameTimes(o.motion, o.frameTimes)).toHaveLength(10);
      expect(late(o)).toEqual([
        'head_slot frame 13 (t=0.541667): shows on 14',
        'head_slot frame 22 (t=0.916667): shows on 23',
        'head_slot frame 55 (t=2.291667): shows on 56',
        'head_slot frame 60 (t=2.5): shows on 61',
        'head_slot frame 70 (t=2.916667): shows on 71',
        'head_slot frame 79 (t=3.291667): shows on 80',
        'body_slot frame 31 (t=1.291667): shows on 32',
      ]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#279: the runs --switch-min suppressed are reported, per set, with their frames and lengths', () => {
  /** 30 fps: two sets whose key skeletons the right arm meets for 4 frames each (0.133 s), under the default 0.25 s. */
  const FPS30 = 30;
  const KEY_UP: [number, number] = [150, 170];
  const KEY_OUT: [number, number] = [60, 80];
  const UP_ON: [number, number] = [8, 11];
  const OUT_ON: [number, number] = [24, 27];
  const inRun = (i: number, r: [number, number]) => i >= r[0] && i <= r[1];
  const motion: Motion = {
    ...BASE,
    n: 40,
    dt: 1 / FPS30,
    trunk: () => 90,
    hip: () => [0, 0],
    ru: (i) => (inRun(i, UP_ON) ? KEY_UP[0] : inRun(i, OUT_ON) ? KEY_OUT[0] : 30),
    rf: (i) => (inRun(i, UP_ON) ? KEY_UP[1] : inRun(i, OUT_ON) ? KEY_OUT[1] : 50),
  };
  const keySkeleton = ([ru, rf]: [number, number]): Record<string, Pt> => {
    const sh: Pt = [1000, 1000];
    const el = add(sh, dir(ru, 300));
    return { r_shoulder: sh, r_elbow: el, r_wrist: add(el, dir(rf, 250)) };
  };
  const RIG: RigOpts = { extra: { sleeve_r0: { seg_up: { image: 'seg.png', x: 30, y: 0, rotation: -90 }, seg_out: { image: 'seg.png', x: 30, y: 0, rotation: 0 } } } };
  const map = (): Record<string, unknown> => ({
    ...baseMap(),
    alternates: [
      { name: 'up', slots: { sleeve_r0: 'seg_up' }, chains: ['arm_r'], pose: keySkeleton(KEY_UP) },
      { name: 'out', slots: { sleeve_r0: 'seg_out' }, chains: ['arm_r'], pose: keySkeleton(KEY_OUT) },
    ],
  });
  interface RunsRow { set: string; nearest: Array<Record<string, unknown>>; suppressed: Array<Record<string, unknown>> }
  const reportOf = (path: string): { options: { switchMin: number }; switches: Array<{ set: string; frames: number[] }>; switchRuns: RunsRow[] } => JSON.parse(readFileSync(path, 'utf8'));
  // The report's times are the motion's key times (rounded to 1e-6 s at the writer).
  const run4 = (r: [number, number]) => ({ frames: r, count: 4, seconds: 0.133 });

  test('at the default 0.25 s: neither set shows, and SWITCH-MIN and switchRuns name both sets\' 4-frame runs (0.133 s)', () => {
    const c = setup({ rig: RIG, map: map(), pose: poseDoc(motion) });
    try {
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH')).toEqual(['SWITCH none — no set within 25° of the pose for 0.25s']);
      expect(linesOf(r, 'SWITCH-MIN')).toEqual([
        'SWITCH-MIN set "up": 1 run(s) shorter than --switch-min 0.25s not shown: frames 8–11 (4 frames, 0.133s); nearest on 1 run(s), the longest frames 8–11 (4 frames, 0.133s)',
        'SWITCH-MIN set "out": 1 run(s) shorter than --switch-min 0.25s not shown: frames 24–27 (4 frames, 0.133s); nearest on 1 run(s), the longest frames 24–27 (4 frames, 0.133s)',
      ]);
      const rep = reportOf(report);
      expect(rep.options.switchMin).toBe(0.25);
      expect(rep.switches).toEqual([]);
      expect(rep.switchRuns.map((s) => s.set)).toEqual(['up', 'out']);
      expect(rep.switchRuns[0]!.nearest).toEqual([{ ...run4(UP_ON), times: [0.266667, 0.366667], spanSeconds: 0.133 }]);
      expect(rep.switchRuns[0]!.suppressed).toEqual([{ ...run4(UP_ON), times: [0.266667, 0.366667], spanSeconds: 0.133 }]);
      expect(rep.switchRuns[1]!.nearest).toEqual([{ ...run4(OUT_ON), times: [0.8, 0.9], spanSeconds: 0.133 }]);
      expect(rep.switchRuns[1]!.suppressed).toEqual([{ ...run4(OUT_ON), times: [0.8, 0.9], spanSeconds: 0.133 }]);
    } finally {
      rmSync(c.dir, { recursive: true, force: true });
    }
  }, SLOW);

  test('control: at --switch-min 0.1 both sets show on those frames, nothing is suppressed and no SWITCH-MIN line prints', () => {
    const c = setup({ rig: RIG, map: map(), pose: poseDoc(motion) });
    try {
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report, '--switch-min', '0.1']);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH').map((l) => l.split(';').slice(0, 3).join(';'))).toEqual([
        'SWITCH set "up" — shows "sleeve_r0" = "seg_up"; chains arm_r; frames 8–11 (t=0.267s until 0.400s) — distance max 0.0°, median 0.0°',
        'SWITCH set "out" — shows "sleeve_r0" = "seg_out"; chains arm_r; frames 24–27 (t=0.800s until 0.933s) — distance max 0.0°, median 0.0°',
      ]);
      expect(linesOf(r, 'SWITCH-MIN')).toEqual([]);
      const rep = reportOf(report);
      expect(rep.options.switchMin).toBe(0.1);
      expect(rep.switches.map((s) => [s.set, s.frames])).toEqual([['up', UP_ON], ['out', OUT_ON]]);
      expect(rep.switchRuns.map((s) => [s.set, s.nearest.map((x) => x.frames), s.suppressed])).toEqual([['up', [UP_ON], []], ['out', [OUT_ON], []]]);
    } finally {
      rmSync(c.dir, { recursive: true, force: true });
    }
  }, SLOW);
});
