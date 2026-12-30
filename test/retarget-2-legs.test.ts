import {
  afterEach,
  describe,
  expect,
  test,
  spawnSync,
  createHash,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  tmpdir,
  join,
  poseRawAnimation,
  poseRawSetup,
  holdShort,
  isAcross,
  mergeRuns,
  spreadFlips,
  clean,
  loopTrack,
  type RigcTrack,
  readPoseSequence,
  writePoseSequence,
  keysOnFrameTimes,
  type MotionDoc,
  ROOT,
  CLI,
  RIGC,
  MUTANTS,
  DEG,
  RAD,
  ANGLE_TOL,
  ORIGIN_TOL,
  SLOW,
  type Pt,
  wrap,
  legacyReportRows,
  made,
  tempDir,
  type BoneSpec,
  type RigOpts,
  writeRig,
  type ChainSpec,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  POSE_TRUNK,
  SCALE,
  BONE_ANGLE,
  angleOf,
  dir,
  add,
  positions,
  type JointsDoc,
  poseDoc,
  cleanedDoc,
  type Ran,
  cli,
  type Case,
  setup,
  retarget,
  fails,
  linesOf,
  stanceRuns,
  documentedReport,
  loadBuild,
  byName,
  worldAngle,
  misses,
  motionOf,
  cardTest,
  MUTATIONS,
  cocoDoc,
  type ReadSeq,
  SMOOTH,
  REDUCE_MUTANT,
  worstErrors,
  keysOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#47: --leg-scale and --plant-feet', () => {
  /** Both legs parallel, thigh at −95° and shin at −97° (Spine degrees), 80 and 70 px straight. */
  const THIGH = -95;
  const SHIN = -97;
  const N = 24;
  const DT = 1 / 24;
  /** The knees bend toward the camera: thigh and shin at f of their length in the picture, f 1 → 0.85 → 1. */
  const bendF = (i: number): number => (i < 6 || i > 18 ? 1 : 1 - 0.15 * Math.sin(((i - 6) / 12) * Math.PI));
  const STILL: Motion = { ...BASE, n: N, dt: DT, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };
  /** The leg vector hip → ankle in the picture at full length (y down). */
  const V = add(dir(THIGH, 80), dir(SHIN, 70));

  /**
   * A pose whose legs are scaled by `f(i)` with both ankles held where they are
   * at f = 1, plus `lift(i, side)` px up on each ankle (the knee stays); the
   * rest of the body travels with the hip.
   */
  function legsPose(f: (i: number) => number, lift: (i: number, side: 'r' | 'l') => number = () => 0, rise: (i: number) => number = () => 0): Record<string, unknown> {
    return poseDoc(STILL, (i, j) => {
      const drop: Pt = [(1 - f(i)) * V[0], (1 - f(i)) * V[1] - rise(i)];
      for (const [name, at] of Object.entries(j)) {
        const a = at.at as Pt;
        if (name.endsWith('_ankle') || name.endsWith('_knee')) continue;
        j[name] = { ...at, at: [a[0] + drop[0], a[1] + drop[1]] };
      }
      for (const s of ['r', 'l'] as const) {
        const hip = j[`${s}_hip`]!.at as Pt;
        const knee = add(hip, dir(THIGH, 80 * f(i)));
        const ankle = add(knee, dir(SHIN, 70 * f(i)));
        j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
        j[`${s}_ankle`] = { state: 'observed', at: [ankle[0], ankle[1] - lift(i, s)], score: 0.9 };
      }
    });
  }

  interface Posed {
    hip: Pt[];
    ankle: { r: Pt[]; l: Pt[] };
    len: { [bone: string]: number[] };
  }
  /** The gated build posed by rig-c, read independently: the hip's origin, each shin's tip, each leg bone's world x-axis length over setup. */
  function posedLegs(build: string): Posed {
    const doc = loadBuild(build);
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
    const out: Posed = { hip: [], ankle: { r: [], l: [] }, len: { leg_r0: [], leg_r1: [], leg_l0: [], leg_l1: [] } };
    for (const p of poses) {
      const b = byName(p.bones);
      out.hip.push([b.get('hip')!.worldX, b.get('hip')!.worldY]);
      for (const s of ['r', 'l'] as const) {
        const shin = b.get(`leg_${s}1`)!;
        out.ankle[s].push([shin.worldX + shin.a * 70, shin.worldY + shin.c * 70]);
      }
      for (const n of Object.keys(out.len)) out.len[n]!.push(Math.hypot(b.get(n)!.a, b.get(n)!.c));
    }
    return out;
  }
  const spread = (ps: Pt[]): number => Math.max(...ps.map((p) => Math.hypot(p[0] - ps[0]![0], p[1] - ps[0]![1])));
  /** A rig leg, hip → ankle at full length, world units. */
  const LEG = 150;

  test('knees bending toward the camera: the legs shorten, the feet stay within 0.02 leg lengths, and the hip drops by the scaled amount', () => {
    const c = setup({ pose: legsPose(bendF) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'LEG-SCALE')).toHaveLength(4);
    expect(linesOf(r, 'LEG-SCALE')[0]).toContain('chain "leg_r" bone "leg_r0" (r_hip → r_knee): straight length 80.0px');
    expect(linesOf(r, 'LEG-SCALE')[0]).toContain('none under 0.8; none over 1.05');
    // Every scale and both ankles land, by the package's own check.
    const lands = linesOf(r, 'LAND');
    expect(lands.filter((l) => l.includes(' scale — '))).toHaveLength(4);
    expect(lands.filter((l) => l.includes(' ankle — '))).toHaveLength(2);
    const p = posedLegs(c.build);
    // Independently: each segment's world length is f of setup's …
    for (let i = 0; i < N; i++) for (const n of Object.keys(p.len)) expect(Math.abs(p.len[n]![i]! - bendF(i))).toBeLessThan(1e-4);
    // … the feet do not move …
    expect(spread(p.ankle.r)).toBeLessThan(0.02 * LEG);
    expect(spread(p.ankle.l)).toBeLessThan(0.02 * LEG);
    expect(spread(p.ankle.r)).toBeLessThan(0.05);
    // … and the hip drops by (1 − f) of the rig's leg, along it (80 and 70 units at −95° and −97°).
    const W: Pt = [80 * Math.cos(THIGH * RAD) + 70 * Math.cos(SHIN * RAD), 80 * Math.sin(THIGH * RAD) + 70 * Math.sin(SHIN * RAD)];
    for (let i = 0; i < N; i++) {
      const want: Pt = [p.hip[0]![0] + (1 - bendF(i)) * W[0], p.hip[0]![1] + (1 - bendF(i)) * W[1]];
      expect(Math.hypot(p.hip[i]![0] - want[0], p.hip[i]![1] - want[1])).toBeLessThan(0.05);
    }
    expect(p.hip[0]![1] - Math.min(...p.hip.map((h) => h[1]))).toBeGreaterThan(0.14 * LEG);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { options: { legScale: unknown; plantFeet: boolean }; feet: { planted: boolean; supports: unknown[]; jumps: unknown[] }; legScale: Array<{ bone: string; low: unknown[] }> };
    expect(rep.options.legScale).toEqual([0.8, 1.05]);
    expect(rep.options.plantFeet).toBe(true);
    expect(rep.feet.planted).toBe(true);
    expect(rep.feet.jumps).toEqual([]);
    expect(rep.legScale.map((l) => l.bone)).toEqual(['leg_r0', 'leg_r1', 'leg_l0', 'leg_l1']);
    // #83: docs/REFERENCE.md's `--report` paragraph is the documented interface. Its `feet` keys are read from
    // the reference itself and must equal the written ones, so a field added or dropped without the
    // reference fails here; `gate` is documented as a string and written as one.
    const readme = readFileSync(join(import.meta.dir, '..', 'docs', 'REFERENCE.md'), 'utf8');
    const para = readme.split('\n').find((l) => l.startsWith('`--report <file>` writes all of it as JSON (`rig-pose-report/1`)'))!;
    const feetDoc = /`feet` \(([^;)]*)/.exec(para)![1]!;
    const documented = [...feetDoc.matchAll(/`([A-Za-z]+)`/g)].map((m) => m[1]!).sort();
    expect(Object.keys(rep.feet).sort()).toEqual(documented);
    // The report's top level: the paragraph's names outside its parentheses, and the demand lists below it.
    // A list the reference marks as present only with `place` (#93) is absent here: this map declares none.
    // Its presence on a run that does is held by the "by-hip" block below.
    const doc = documentedReport();
    expect(doc.conditional).toEqual(['byHip']);
    expect(Object.keys(rep).sort()).toEqual(doc.all.filter((k) => !doc.conditional.includes(k)));
    expect('byHip' in rep).toBe(false);
    expect(para).toContain("`gate` (rig-c's gate summary, a string)");
    expect(typeof (rep as unknown as { gate: unknown }).gate).toBe('string');
  }, SLOW);

  test('control: without the two flags the same pose keys no scale, and the hip follows the pose\'s travel with the feet sliding', () => {
    const c = setup({ pose: legsPose(bendF) });
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'LEG-SCALE')).toEqual([]);
    expect(motionOf(c.out).animations.dance!.tracks.map((t) => t.property)).not.toContain('scalex');
    const p = posedLegs(c.build);
    // The figure's legs are 1.5× the pose's (the scale is set by the trunk), and rigid: the ankles drop with the hip.
    expect(spread(p.ankle.r)).toBeGreaterThan(0.1 * LEG);
  }, SLOW);

  test('the scale is clamped at the declared limits, and the frames clamped are listed', () => {
    const c = setup({ pose: legsPose(bendF) });
    const r = retarget(c, ['--leg-scale', '0.9,1.05']);
    expect(r.status).toBe(0);
    const clamped = Array.from({ length: N }, (_, i) => i).filter((i) => bendF(i) < 0.9);
    const line = linesOf(r, 'LEG-SCALE')[0]!;
    expect(line).toContain(`${clamped.length} frame(s) under 0.9, clamped (frames ${clamped[0]}–${clamped[clamped.length - 1]})`);
    const p = posedLegs(c.build);
    for (const i of clamped) expect(Math.abs(p.len.leg_r0![i]! - 0.9)).toBeLessThan(1e-4);
  }, SLOW);

  test('mutant: the shin keyed by the unit-scale formula under a scaled thigh misses, and POSE_LANDS names it', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-plant.ts');
      const from = 'const solvedKey = (b: string, i: number) => legPoses?.[i]!.solved.get(b);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const solvedKey = (_b: string, _i: number): { rotate: number; scale: number } | undefined => undefined;'));
      // Knees bent in the picture (the shin 20° off the thigh), so the thigh's scale turns the shin.
      const bent: Motion = { ...STILL, rs: () => THIGH - 20 };
      const c = setup({ pose: poseDoc(bent, (i, j) => {
        for (const s of ['r', 'l'] as const) {
          const hip = j[`${s}_hip`]!.at as Pt;
          const knee = add(hip, dir(THIGH, 80 * bendF(i)));
          j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
          j[`${s}_ankle`] = { state: 'observed', at: add(knee, dir(s === 'r' ? THIGH - 20 : SHIN, 70 * bendF(i))), score: 0.9 };
        }
      }) });
      const r = retarget(c, ['--leg-scale', '0.8,1.05'], join(d, 'cli.ts'));
      expect(r.status).toBe(1);
      expect(fails(r).some((l) => l.startsWith('FAIL  POSE_LANDS: bone "leg_r1" aim'))).toBe(true);
      expect(fails(r).some((l) => l.startsWith('FAIL  POSE_LANDS: bone "leg_r1" scale'))).toBe(true);
      // Control: the package itself lands the same pose.
      const ok = retarget(c, ['--leg-scale', '0.8,1.05']);
      expect(ok.stderr).toBe('');
      expect(ok.status).toBe(0);
      expect(linesOf(ok, 'SHEAR').find((l) => l.startsWith('SHEAR  bone "leg_r1"'))).toMatch(/art sheared up to [1-9]/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('a jump (both ankles up) releases the plant: the hip follows the pose\'s travel, and re-plants on landing', () => {
    /** Frames 10–13: the whole figure 20 px up (0.13 of its 150 px legs). */
    const rise = (i: number): number => (i >= 10 && i <= 13 ? 20 : 0);
    const c = setup({ pose: legsPose(() => 1, () => 0, rise) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): 10–13');
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { jumps: unknown; changes: Array<{ frame: number; from: string | null; to: string }> } };
    expect(rep.feet.jumps).toEqual([[10, 13]]);
    // Landing on frame 14 moves both ankles 20 px (a step's speed), so the plant is taken on 15, the first still frame.
    expect(rep.feet.changes.map((x) => x.frame)).toEqual([0, 15]);
    const p = posedLegs(c.build);
    // In the air the hip rises by the pose's 20 px × the figure scale 1.5; on the ground, before and after, the feet hold.
    expect(p.hip[11]![1] - p.hip[9]![1]).toBeCloseTo(30, 2);
    expect(spread(p.ankle.r.slice(0, 10))).toBeLessThan(0.01);
    expect(spread(p.ankle.r.slice(14))).toBeLessThan(0.01);
    expect(p.ankle.r[11]![1] - p.ankle.r[9]![1]).toBeCloseTo(30, 2);
    // Control: the same lift on one frame is under the 2 frames a jump lasts.
    const blip = setup({ pose: legsPose(() => 1, () => 0, (i) => (i === 10 ? 20 : 0)) });
    const rb = retarget(blip, ['--plant-feet']);
    expect(rb.status).toBe(0);
    expect(linesOf(rb, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): none');
  }, SLOW);

  test('#101: a raised heel during a hand-over is not a jump, a real flight is, and a mutant without the cue calls the heel a jump', () => {
    /**
     * Hand-over on frames 10–12 (150 px legs; 0.05 leg lengths = 7.5 px):
     * - Front foot `r` swings on 6–12 (20, 20, 20, 20, 18, 15, 11 px up) and lands on 13 (0 px).
     * - `mid_hip` rises 9 px (0.06 leg lengths) on 10–12.
     * - Back foot `l`:
     *   - raised heel: lifts to 12 px (0.08 leg lengths) on 10–12, holds 12 px on 13–14 when `r` lands (|dy| = 0 < 0.01), then swings on 15–17 (24 px) and lands on 18;
     *   - real flight: rises through `r`'s landing (12, 18, 24, 30, 36, 24 px on 10–15, |dy| = 0.04 leg lengths/frame on 13–14) before landing on 16.
     */
    const handOver = (flight: boolean) => {
      const rUp = (i: number): number => (i >= 6 && i <= 9 ? 20 : i === 10 ? 18 : i === 11 ? 15 : i === 12 ? 11 : 0);
      const lUp = (i: number): number =>
        flight
          ? i === 10 ? 12 : i === 11 ? 18 : i === 12 ? 24 : i === 13 ? 30 : i === 14 ? 36 : i === 15 ? 24 : 0
          : i >= 10 && i <= 14 ? 12 : i >= 15 && i <= 17 ? 24 : 0;
      const mUp = (i: number): number => (i >= 10 && i <= 12 ? 9 : 0);
      return legsPose(() => 1, (i, s) => (s === 'r' ? rUp(i) : lUp(i)) - mUp(i), mUp);
    };
    const heel = setup({ pose: handOver(false) });
    const heelRep = join(heel.dir, 'report.json');
    const rh = retarget(heel, ['--plant-feet', '--report', heelRep]);
    expect(rh.stderr).toBe('');
    expect(rh.status).toBe(0);
    expect(linesOf(rh, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): none');
    expect((JSON.parse(readFileSync(heelRep, 'utf8')) as { feet: { jumps: unknown } }).feet.jumps).toEqual([]);

    const flight = setup({ pose: handOver(true) });
    const flightRep = join(flight.dir, 'report.json');
    const rf = retarget(flight, ['--plant-feet', '--report', flightRep]);
    expect(rf.stderr).toBe('');
    expect(rf.status).toBe(0);
    expect(linesOf(rf, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): 10–12');
    expect((JSON.parse(readFileSync(flightRep, 'utf8')) as { feet: { jumps: unknown } }).feet.jumps).toEqual([[10, 12]]);

    // Planted mutant without the front-foot landing cue: calls the raised heel on 10–12 a jump.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs.ts');
      const from = 'const jumps = runs(lifted).filter(([a, b]) => b - a + 1 >= JUMP_FRAMES && !raisedHeel(a, b));';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const jumps = runs(lifted).filter(([a, b]) => b - a + 1 >= JUMP_FRAMES);'));
      const mRep = join(heel.dir, 'mutant-report.json');
      const rm = retarget(heel, ['--plant-feet', '--report', mRep], join(d, 'cli.ts'));
      expect(rm.status).toBe(0);
      expect((JSON.parse(readFileSync(mRep, 'utf8')) as { feet: { jumps: unknown } }).feet.jumps).toEqual([[10, 12]]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#103: a jump whose scaled travel from take-off would land under the floor is carried to land on it with no flight frame below the floor; mutant without the correction dips', () => {
    /**
     * Take-off on frame 7 with legs compressed to 0.85 (hip 22.5 units lower on the floor),
     * flight on frames 8–11 with legs extended to 1.0 (rise 25, 28, 22, 10 px > 7.5 px threshold),
     * landing on frame 12 at full leg length (in-place so frame 12 plants directly).
     * Without #103, raw travel from frame 7 puts frame 11's foot > 10 units below the floor and frame 12's raw landing 22.5 units below it.
     */
    const f = (i: number): number => (i === 7 ? 0.85 : 1);
    const rise = (i: number): number => (i === 7 ? 0.15 * V[1] : i === 8 ? 25 : i === 9 ? 28 : i === 10 ? 22 : i === 11 ? 8 : 0);
    const doc = { ...legsPose(f, () => 0, rise), travel: 'in-place' };
    const c = setup({ pose: doc });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { jumps: Array<[number, number]>; floor: number; blend: { over: unknown[] } } };
    expect(rep.feet.jumps).toEqual([[8, 11]]);
    expect(rep.feet.blend.over).toEqual([]);
    const p = posedLegs(c.build);
    const floorY = rep.feet.floor;
    // Every flight frame 8–11 keeps both feet at or above the floor, and landing frame 12 sits on the floor.
    for (let i = 8; i <= 11; i++) {
      const minFoot = Math.min(p.ankle.r[i]![1], p.ankle.l[i]![1]);
      expect(minFoot - floorY).toBeGreaterThanOrEqual(-0.05);
    }
    expect(Math.abs(Math.min(p.ankle.r[12]![1], p.ankle.l[12]![1]) - floorY)).toBeLessThan(0.05);

    // Planted mutant without the #103 jump carry/clamp: frame 11's foot dips below the floor, and travel outside 8–12 is unchanged.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm103-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs.ts');
      const from = 'const isJump = floorY !== null && feet.jumps.some(([ja, jb]) => ja <= end && jb >= startFrame);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const isJump = false;'));
      const m = setup({ pose: doc });
      const mRep = join(m.dir, 'report.json');
      const rm = retarget(m, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', mRep], join(d, 'cli.ts'));
      expect(rm.status).toBe(0);
      const mp = posedLegs(m.build);
      const dip11 = Math.min(mp.ankle.r[11]![1], mp.ankle.l[11]![1]) - floorY;
      console.log(`  mutant "without #103 jump carry": frame 11 foot is ${dip11.toFixed(2)} units relative to floor`);
      expect(dip11).toBeLessThan(-10);
      // Outside the jump and its 3-frame landing blend (0..7 and 15..23), the hip's travel is unchanged.
      const kOurs = motionOf(c.out).animations.dance!.tracks.find((t) => t.bone === 'hip' && t.property === 'translate')!.keys;
      const kMut = motionOf(m.out).animations.dance!.tracks.find((t) => t.bone === 'hip' && t.property === 'translate')!.keys;
      for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 15, 16, 17, 18, 19, 20, 21, 22, 23]) {
        expect(kOurs[i]).toEqual(kMut[i]);
        expect(Math.abs(p.hip[i]![1] - mp.hip[i]![1])).toBeLessThan(1e-3);
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#147: the flight carry fades over the landing blend instead of dropping at land+1; mutant cutting carry at land drops the hip on land+1', () => {
    /**
     * Take-off on frame 7 with legs compressed to 0.85, flight on frames 8–11,
     * landing on frame 12 and standing still on frames 12–15 at full leg length.
     * The flight's carry (+45 units) stays on the travel derivation across the
     * 3-frame landing blend (12, 13, 14) so the posed hip y stays continuous across
     * 12 -> 13 -> 14 -> 15 instead of dropping on frame 13 (land+1).
     */
    const f = (i: number): number => (i === 7 ? 0.85 : 1);
    const rise = (i: number): number => (i === 7 ? 0.15 * V[1] : i === 8 ? 25 : i === 9 ? 28 : i === 10 ? 22 : i === 11 ? 8 : 0);
    const doc = { ...legsPose(f, () => 0, rise), travel: 'in-place' };
    const c = setup({ pose: doc });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const p = posedLegs(c.build);
    for (const i of [13, 14, 15]) {
      expect(Math.abs(p.hip[i]![1] - p.hip[i - 1]![1])).toBeLessThan(1e-2);
    }

    // Mutant that cuts carry at i <= mode.land drops the hip on land+1 (frame 13) by > 10 units while standing still.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm147-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs.ts');
      const from = 'Math.min(i, mode.land)';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, '(i <= mode.land ? i : mode.from)'));
      const m = setup({ pose: doc });
      const rm = retarget(m, ['--leg-scale', '0.8,1.05', '--plant-feet'], join(d, 'cli.ts'));
      expect(rm.status).toBe(0);
      const mp = posedLegs(m.build);
      const drop13 = mp.hip[13]![1] - mp.hip[12]![1];
      console.log(`  mutant "cut carry at land (#147)": frame 12->13 hip step is ${drop13.toFixed(2)} units`);
      expect(drop13).toBeLessThan(-10);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#142: a support span ends at its ankle\'s push-off when both ankles are above their rolling floor and mid_hip is rising; mutant waiting for mid_hip drags the lifted foot down', () => {
    /**
     * Running cycle with crouch bottom on frames 2 and 12 and push-off on frames 3 and 13:
     * - Grounded support on 0–2 (`r`) and 10–12 (`l`), with legs at full length (150 px) on 0–1 / 10–11 and crouched (`f = 0.92`, ankle on floor, hip lowered by `0.08 * V[1] + 6` px via `rise = -6`) on 2 / 12.
     * - Push-off on frames 3 and 13: `f = 0.84` and `rise = 0.10 * V[1]` (~15 px), so both ankles are `15 px` (`0.10 > 0.05` leg lengths) above the floor while `mid_hip` is rising from frame 2's crouch bottom (`drop[1]` goes from `0.08 * V[1] + 6 = 18 px` on frame 2 to `0.06 * V[1] = 9 px` on frame 3, still below the `> 0.05` jump threshold).
     * - Flight on frames 4–9 and 14–19 (`f = 1`, `rise = 25 px`).
     */
    const f = (i: number): number => {
      if (i === 2 || i === 12 || i === 22) return 0.92;
      if (i === 3 || i === 13) return 0.84;
      return 1;
    };
    const rise = (i: number): number => {
      if (i === 2 || i === 12 || i === 22) return 0.08 * V[1] - 5;
      if (i === 3 || i === 13) return 0.16 * V[1] - 2;
      if ((i >= 4 && i <= 9) || (i >= 14 && i <= 19)) return 25;
      return 0;
    };
    const lift = (i: number): number => (i === 2 || i === 12 || i === 22 ? -(0.08 * V[1] - 5) : 0);
    const doc = { ...legsPose(f, lift, rise), travel: 'in-place' };
    const c = setup({ pose: doc });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      feet: {
        jumps: Array<[number, number]>;
        supports: Array<{ side: string; frames: [number, number] }>;
        floor: number;
      };
    };
    expect(rep.feet.jumps).toEqual([
      [3, 9],
      [13, 19],
    ]);
    expect(rep.feet.supports.map((s) => s.frames)).toEqual([
      [0, 2],
      [10, 12],
      [20, 23],
    ]);

    const p = posedLegs(c.build);
    const floorY = rep.feet.floor;
    expect(p.ankle.r[3]![1] - floorY).toBeGreaterThan(5);
    expect(p.ankle.l[13]![1] - floorY).toBeGreaterThan(5);

    // Mutant waiting for mid_hip to cross JUMP_RISE keeps push-off frames 3 and 13 grounded, dragging the lifted ankle to the floor and pulling the hip down.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm142-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs.ts');
      const from = 'for (const j of jumps) while (j[0] > 1 && up[0]![j[0] - 1] && up[1]![j[0] - 1] && midY[j[0] - 1]! < midY[j[0] - 2]!) j[0]--;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, ''));

      const cMut = setup({ pose: doc });
      const mRep = join(cMut.dir, 'report.json');
      const rMut = retarget(cMut, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', mRep], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const repMut = JSON.parse(readFileSync(mRep, 'utf8')) as {
        feet: { jumps: Array<[number, number]> };
      };
      expect(repMut.feet.jumps).toEqual([
        [4, 9],
        [14, 19],
      ]);
      const pMut = posedLegs(cMut.build);
      const dip = p.hip[3]![1] - pMut.hip[3]![1];
      console.log(`  mutant "mid_hip start (#142)": frame 3 hipY=${pMut.hip[3]![1].toFixed(2)}u vs ours=${p.hip[3]![1].toFixed(2)}u, dragged down by ${dip.toFixed(2)}u`);
      expect(dip).toBeGreaterThan(10);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('standing while the ankles drift up the picture with depth (the hip does not lift) is not a jump', () => {
    /** Both ankles 20 px up by the last frame (0.13 leg lengths over a floor-wide rule's 0.05), 0.9 px a frame; the hip stays. */
    const depth = (i: number): number => (20 * i) / (N - 1);
    const c = setup({ pose: legsPose(() => 1, (i) => depth(i)) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    // The ankles alone are above any floor taken over the sequence by more than 0.05 leg lengths on the late frames …
    expect(depth(N - 1)).toBeGreaterThan(0.05 * 150 * 2);
    // … but the body does not lift, so no jump, and no step: one support throughout.
    expect(linesOf(r, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): none');
    expect(linesOf(r, 'FEET')).toContain('FEET   supports: r 0–23');
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { jumps: unknown; steps: unknown } };
    expect(rep.feet.jumps).toEqual([]);
    expect(rep.feet.steps).toEqual([]);
  }, SLOW);

  test('a step: the supporting ankle moving > 0.03 leg lengths a frame is released, the other foot (6 px up) does not take support (#113), and it re-plants once still', () => {
    /** The right ankle (supporting: the left is 6 px up) slides 10 px left a frame on frames 8–10 (0.067 leg lengths a frame; its knee bends the way it bends at rest), then stays. */
    const slide = (i: number): number => -10 * Math.min(3, Math.max(0, i - 7));
    const stepPose = (both: boolean) => {
      const doc = legsPose(() => 1, (_, s) => (s === 'l' ? 6 : 0));
      const frames = doc.frames as Array<{ people: Array<{ joints: JointsDoc }> }>;
      frames.forEach((f, i) => {
        const j = f.people[0]!.joints;
        for (const s of both ? ['r', 'l'] : ['r']) {
          const a = j[`${s}_ankle`]!.at as Pt;
          j[`${s}_ankle`] = { ...j[`${s}_ankle`], at: [a[0] + slide(i), a[1]] };
        }
      });
      return doc;
    };
    const c = setup({ pose: stepPose(false) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    // #113: the old assertion here (`r 8–11 → l supports`, `l 8–13`) was the bug — a 6 px-higher ankle took support.
    // Still on frames 11 and 12 (< 0.01): re-planted at 12, and the lower foot, it takes support there. #113: the left
    // ankle is 6 px (0.04 leg lengths) higher, so it does not take support on the step — before #113 it did (l 8–13);
    // the hip follows the pose's travel until the right foot is still.
    expect(linesOf(r, 'FEET')).toContain('FEET   steps (the supporting ankle > 0.03 leg lengths a frame; re-planted after 2 frames < 0.01): r 8–11 → the pose\'s travel, re-planted at 12');
    expect(linesOf(r, 'FEET')).toContain('FEET   supports: r 0–7, r 12–23');
    expect(linesOf(r, 'FEET')).toContain('FEET   support read from the lower ankle (a foot ≥ 0.02 leg lengths higher than the other does not take support, rig-c/pose#113): 4 frame(s) read differently from before — frames 8–11 l → none (the only foot free to take support was the higher one)');
    const p = posedLegs(c.build);
    expect(spread(p.ankle.r.slice(0, 8))).toBeLessThan(0.01);
    // Re-planted where it stepped to: held from the end of the blend on, well left of where it was (the rigid 70-unit
    // shin turned toward the 30 px the ankle slid; measured 15.9 units), not dragged back to its old anchor.
    expect(spread(p.ankle.r.slice(17))).toBeLessThan(0.01);
    expect(p.ankle.r[0]![0] - p.ankle.r[17]![0]).toBeGreaterThan(10);
    // Both feet stepping at once: nothing is planted, so the hip follows the pose's travel.
    const both = setup({ pose: stepPose(true) });
    const rb = retarget(both, ['--plant-feet']);
    expect(rb.status).toBe(0);
    expect(linesOf(rb, 'FEET').find((l) => l.startsWith('FEET   steps'))).toContain('r 8–11 → the pose\'s travel, re-planted at 12');
  }, SLOW);

  test('#92: travel "in-place" — the sliding foot is followed, not released; the loop is closed and reported; control: without it, today\'s step', () => {
    /** The right ankle (supporting: the left is 6 px up) slides 10 px left a frame on frames 8–10, then stays: a step's speed. */
    const slide = (i: number): number => -10 * Math.min(3, Math.max(0, i - 7));
    const doc = legsPose(() => 1, (_, s) => (s === 'l' ? 6 : 0));
    (doc.frames as Array<{ people: Array<{ joints: JointsDoc }> }>).forEach((f, i) => {
      const j = f.people[0]!.joints;
      const a = j.r_ankle!.at as Pt;
      j.r_ankle = { ...j.r_ankle, at: [a[0] + slide(i), a[1]] };
    });
    const c = setup({ pose: { ...doc, travel: 'in-place' } });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const feet = linesOf(r, 'FEET');
    expect(feet).toContain('FEET   supports: r 0–23');
    expect(feet.find((l) => l.startsWith('FEET   steps'))).toBeUndefined();
    expect(feet.find((l) => l.startsWith('FEET   in place (the sequence\'s travel "in-place"): each supporting foot follows its own ankle\'s picture x, scaled'))).toBeDefined();
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { steps: unknown; closure: { drift: number; frames: number } | null } };
    expect(rep.feet.steps).toEqual([]);
    expect(rep.feet.closure!.frames).toBe(N);
    const p = posedLegs(c.build);
    // Closed, as rig-c poses the build: the last frame's hip x is the first's.
    expect(Math.abs(p.hip[N - 1]![0] - p.hip[0]![0])).toBeLessThan(0.01);
    // The right ankle follows its track: 30 px left in the picture, 45 units on the rig (scale 1.5), less the closure's share.
    const moved = p.ankle.r[N - 1]![0] - p.ankle.r[0]![0];
    expect(Math.abs(moved - (-45 - rep.feet.closure!.drift))).toBeLessThan(0.01);
    // #113: the old assertion here (`r 8–11 → l supports`) was the bug — a 6 px-higher ankle took support.
    // Control: the same joints without the declaration read today's step (the left, 6 px up, not taking support: #113) and print no closure.
    const today = setup({ pose: doc });
    const rt = retarget(today, ['--plant-feet', '--report', report]);
    expect(rt.status).toBe(0);
    expect(linesOf(rt, 'FEET')).toContain('FEET   steps (the supporting ankle > 0.03 leg lengths a frame; re-planted after 2 frames < 0.01): r 8–11 → the pose\'s travel, re-planted at 12');
    expect((JSON.parse(readFileSync(report, 'utf8')) as { feet: { closure: unknown } }).feet.closure).toBeNull();
  }, SLOW);

  test('a change of support: the other ankle lower for 0.1 s takes over from landing, the hip blends in y over 3 frames, and each foot holds while it supports', () => {
    /** The left foot 6 px up (0.04 leg lengths) until frame 7, then the right one — 3 px a frame (0.02 leg lengths: not a step). */
    const lift = (i: number, s: 'r' | 'l'): number => {
      const l = i < 8 ? 6 : i === 8 ? 3 : 0;
      return s === 'l' ? l : 6 - l;
    };
    const c = setup({ pose: legsPose(() => 1, lift) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    // Lower (by 6 px) from frame 9; 0.1 s is reached on frame 11 (frames 9–11 last 0.125 s, 9–10 0.083 s), so it takes support from frame 9 (#102).
    expect(linesOf(r, 'FEET')).toContain('FEET   supports: r 0–8, l 9–23');
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { changes: unknown; steps: unknown } };
    expect(legacyReportRows(rep.feet.changes, ['t'])).toEqual([{ frame: 0, from: null, to: 'r' }, { frame: 9, from: 'r', to: 'l' }]);
    expect(rep.feet.steps).toEqual([]);
    const p = posedLegs(c.build);
    expect(spread(p.ankle.r.slice(0, 9))).toBeLessThan(0.01);
    expect(spread(p.ankle.l.slice(9))).toBeLessThan(0.01);
    // Control: lower on one frame only (9), short of 0.1 s, changes nothing.
    const once = (i: number): number => (i < 8 || i > 10 ? 6 : i === 9 ? 0 : 3);
    const short = setup({ pose: legsPose(() => 1, (i, s) => (s === 'l' ? once(i) : 6 - once(i))) });
    const rs = retarget(short, ['--plant-feet']);
    expect(rs.status).toBe(0);
    expect(linesOf(rs, 'FEET')).toContain('FEET   supports: r 0–23');
  }, SLOW);

  test('PIVOT: the hip\'s origin against its thigh roots\' midpoint, in units and hip widths', () => {
    const c = setup();
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'PIVOT')[0]).toStartWith('PIVOT  bone "hip"\'s origin is 0.00 units (0.000 hip widths) from its thigh roots\' midpoint (leg_r0 + leg_l0)');
    const off = setup({ rig: { bones: (bs) => bs.map((b) => (b.name.startsWith('leg_') && b.name.endsWith('0') ? { ...b, y: -10 } : b)) } });
    const ro = retarget(off);
    expect(ro.status).toBe(0);
    expect(linesOf(ro, 'PIVOT')[0]).toContain('is 10.00 units (0.333 hip widths)');
  }, SLOW);

  test('--leg-scale takes off or min,max with 0 < min ≤ 1 ≤ max; anything else is exit 2', () => {
    const c = setup();
    for (const v of ['0.8', '1.1,1.2', '0,1', '0.8,0.9', 'a,b']) {
      const r = retarget(c, ['--leg-scale', v]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`--leg-scale is "${v}"`);
    }
  }, SLOW);

  test('LEGS_MAP: --plant-feet with no chain ending at an ankle is refused by name', () => {
    const map = { ...baseMap(), chains: baseChains().filter((x) => x.name !== 'leg_l') };
    const c = setup({ map });
    const r = retarget(c, ['--plant-feet']);
    expect(r.status).toBe(1);
    expect(fails(r)).toContain('FAIL  LEGS_MAP: --plant-feet needs one chain ending at "l_ankle" (its last bone\'s x axis ends at the ankle); the map has none');
    // Control: the same map reads, without the flag.
    expect(retarget(c).status).toBe(0);
  }, SLOW);

  describe('#85: --plant-feet puts every support span on one floor', () => {
    /** 36 frames: three support spans of 12, the figure still within each. */
    const N85 = 36;
    const M85: Motion = { ...STILL, n: N85 };
    /**
     * The whole figure moved by `at(i)` px: frames 0–11 by `a`, 12–23 by `b`, 24–35 by `c`. Each move is ≥ 5 px
     * (0.033 leg lengths, a step: both ankles released, the hip on the pose's travel for a frame, then re-planted
     * where the picture puts it); every pair is within 6 px, under the 0.05 leg lengths (7.5 px) a jump rises.
     */
    const moved = (a: Pt, b: Pt, c: Pt) => poseDoc(M85, (i, j) => {
      const d = i < 12 ? a : i < 24 ? b : c;
      for (const [name, at] of Object.entries(j)) j[name] = { ...at, at: [(at.at as Pt)[0] + d[0], (at.at as Pt)[1] + d[1]] };
    });
    /** Three picture heights: 0, 6 px lower, 1 px lower (y down). */
    const threeHeights = () => moved([0, 0], [0, 6], [0, 1]);
    /** One height: the same moves made sideways. */
    const oneHeight = () => moved([0, 0], [6, 0], [1, 0]);
    /** Each ankle's world position on every frame of the gated build, posed by rig-c. */
    function ankles85(build: string): { r: Pt[]; l: Pt[] } {
      const poses = poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: N85 - 1 }, () => DT), {}, 'animation');
      const out = { r: [] as Pt[], l: [] as Pt[] };
      for (const p of poses) {
        const b = byName(p.bones);
        for (const s of ['r', 'l'] as const) {
          const shin = b.get(`leg_${s}1`)!;
          out[s].push([shin.worldX + shin.a * 70, shin.worldY + shin.c * 70]);
        }
      }
      return out;
    }
    interface Report85 { feet: { supports: Array<{ side: 'r' | 'l'; frames: [number, number] }>; floor: number | null; shifts: Array<{ side: string; frames: number[]; shift: number }> } }
    /** Each span's supporting ankle's world y on every frame of the span, blend frames included, posed by rig-c. */
    function plantedYs(build: string, report: string): number[][] {
      const rep = JSON.parse(readFileSync(report, 'utf8')) as Report85;
      const a = ankles85(build);
      return rep.feet.supports.map((sp) => {
        const ys: number[] = [];
        for (let i = sp.frames[0]; i <= sp.frames[1]; i++) ys.push(a[sp.side][i]![1]);
        return ys;
      });
    }
    /** Each span's supporting ankle's world x on every frame of the span, blend frames included, posed by rig-c. */
    function plantedXs(build: string, report: string): number[][] {
      const rep = JSON.parse(readFileSync(report, 'utf8')) as Report85;
      const a = ankles85(build);
      return rep.feet.supports.map((sp) => {
        const xs: number[] = [];
        for (let i = sp.frames[0]; i <= sp.frames[1]; i++) xs.push(a[sp.side][i]![0]);
        return xs;
      });
    }
    const spreadOf = (yss: number[][]): number => Math.max(...yss.flat()) - Math.min(...yss.flat());
    /** The tolerance the landing check holds an ankle to: 0.01 units plus 1e-4 of the 150-unit leg. */
    const FLOOR_TOL = 0.01 + 1e-4 * LEG;

    /** The three-heights test against a CLI: the spans read, and their planted ankles' spread across spans, world units. */
    function threeHeightsRun(cliPath: string): { status: number; supports: string[]; spread: number; perSpan: number[] } {
      const c = setup({ pose: threeHeights() });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--plant-feet', '--report', report], cliPath);
      if (r.status !== 0) return { status: r.status, supports: [], spread: NaN, perSpan: [] };
      const yss = plantedYs(c.build, report);
      return { status: r.status, supports: linesOf(r, 'FEET').filter((l) => l.startsWith('FEET   supports')), spread: spreadOf(yss), perSpan: yss.map((ys) => Math.max(...ys) - Math.min(...ys)) };
    }

    test('three picture heights: every span\'s supporting ankle lands on one floor, posed by rig-c; FEET and the report give the shifts', () => {
      const c = setup({ pose: threeHeights() });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--plant-feet', '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      // Three spans, each starting after a step (both ankles moved ≥ 5 px), and no jump.
      expect(linesOf(r, 'FEET')).toContain('FEET   supports: r 0–11, l 13–23, r 25–35');
      expect(linesOf(r, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): none');
      // Held where the picture puts them, the spans would sit 0, 9 and 1.5 units lower (6 px and 1 px × the figure scale 1.5):
      // the floor is their median, and each shift is floor − its height.
      const rep = JSON.parse(readFileSync(report, 'utf8')) as Report85;
      expect(rep.feet.shifts.map((x) => [x.side, x.frames])).toEqual([['r', [0, 11]], ['l', [13, 23]], ['r', [25, 35]]]);
      const shifts = rep.feet.shifts.map((x) => x.shift);
      expect(shifts[0]!).toBeCloseTo(-1.5, 3);
      expect(shifts[1]!).toBeCloseTo(7.5, 3);
      expect(shifts[2]!).toBeCloseTo(0, 3);
      // Independently: every span's supporting ankle at one world y, and that y is the report's floor.
      const yss = plantedYs(c.build, report);
      expect(spreadOf(yss)).toBeLessThan(FLOOR_TOL);
      for (const ys of yss) for (const y of ys) expect(Math.abs(y - rep.feet.floor!)).toBeLessThan(FLOOR_TOL);
      // Both ankles land where the keys put them, by the package's own check.
      expect(linesOf(r, 'LAND').filter((l) => l.includes(' ankle — '))).toHaveLength(2);
      const line = linesOf(r, 'FEET').find((l) => l.startsWith('FEET   floor:'))!;
      expect(line).toContain(`floor: world y ${rep.feet.floor!.toFixed(2)} (the median of the 3 support span(s)' planted heights)`);
      expect(line).toContain('r 0–11 −1.50 (−0.0100), l 13–23 +7.50 (+0.0500), r 25–35 +0.00 (+0.0000); range −1.50 … +7.50 units = 0.0601 leg lengths');
    }, SLOW);

    test('--floor <y> puts every span on that world y; without --plant-feet, or not a number, it is exit 2', () => {
      const c = setup({ pose: threeHeights() });
      const report = join(c.dir, 'report.json');
      const r0 = retarget(c, ['--plant-feet', '--report', report]);
      expect(r0.status).toBe(0);
      const y = (JSON.parse(readFileSync(report, 'utf8')) as Report85).feet.floor! + 10;
      const r = retarget(c, ['--plant-feet', '--floor', String(y), '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as Report85;
      expect(rep.feet.floor).toBe(y);
      expect(linesOf(r, 'FEET').find((l) => l.startsWith('FEET   floor:'))).toContain('(given by --floor)');
      for (const ys of plantedYs(c.build, report)) for (const v of ys) expect(Math.abs(v - y)).toBeLessThan(FLOOR_TOL);
      const no = retarget(c, ['--floor', '0']);
      expect(no.status).toBe(2);
      expect(no.stderr).toContain('--floor is "0" without --plant-feet');
      const nan = retarget(c, ['--plant-feet', '--floor', 'low']);
      expect(nan.status).toBe(2);
      expect(nan.stderr).toContain('--floor is "low"; it must be a world y in rig units (a finite number)');
    }, SLOW);

    test('mutant: the shift forced to 0 leaves the spans where the picture puts them, and the three-heights test is red; control: one height writes the same bytes as the mutant', () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'legs.ts');
        const from = 'const placed = placeHip(feet, offset, travel, start, y, follow);';
        const before = readFileSync(path, 'utf8');
        expect(before.split(from)).toHaveLength(2);
        writeFileSync(path, before.replace(from, 'const placed = placeHip(feet, offset, travel, start, null, follow);'));
        const mutant = threeHeightsRun(join(d, 'cli.ts'));
        const pkg = threeHeightsRun(CLI);
        console.log(`  mutant "shift forced to 0": exit ${mutant.status}, planted ankles spread ${mutant.spread.toFixed(3)} units across spans (package ${pkg.spread.toFixed(4)})`);
        expect(pkg.spread).toBeLessThan(FLOOR_TOL);
        // Red: the same spans read, each held flat, but at three heights 9 units apart.
        expect(mutant.status).toBe(0);
        expect(mutant.supports).toEqual(pkg.supports);
        for (const s of mutant.perSpan) expect(s).toBeLessThan(FLOOR_TOL);
        expect(mutant.spread >= FLOOR_TOL).toBe(true);
        expect(mutant.spread).toBeCloseTo(9, 2);
        // Control: one picture height (the same steps, made sideways) — the shifts are 0 within 1e-5 units, and the motion is
        // byte-identical to the mutant's, which is the hip as it was before the floor.
        const one = setup({ pose: oneHeight() });
        const report = join(one.dir, 'report.json');
        const r = retarget(one, ['--plant-feet', '--report', report]);
        expect(r.status).toBe(0);
        const rep = JSON.parse(readFileSync(report, 'utf8')) as Report85;
        expect(rep.feet.shifts).toHaveLength(3);
        for (const x of rep.feet.shifts) expect(Math.abs(x.shift)).toBeLessThan(1e-5);
        const ours = readFileSync(one.out, 'utf8');
        const rm = retarget(one, ['--plant-feet'], join(d, 'cli.ts'));
        expect(rm.status).toBe(0);
        expect(readFileSync(one.out, 'utf8')).toBe(ours);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);

    test('the blend: the supporting ankle stays on the floor and on its horizontal anchor while the hip blends, its leg stretched and landing-checked; mutants: without the stretch it leaves the floor, and without the horizontal compensation an angled leg drifts sideways', () => {
      const c = setup({ pose: threeHeights() });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--plant-feet', '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      // The landing after each step blends the hip over frames 13–15 and 25–27, between two derivations 9 and 7.5 units apart.
      const held = linesOf(r, 'FEET').filter((l) => l.startsWith('FEET   blend held on the floor:'));
      expect(held).toHaveLength(2);
      expect(held[0]).toStartWith('FEET   blend held on the floor: supporting foot l frames 13–15 (t=0.542–0.625s)');
      expect(held[1]).toStartWith('FEET   blend held on the floor: supporting foot r frames 25–27');
      expect(linesOf(r, 'FEET').filter((l) => l.startsWith('FEET   past the bounds'))).toEqual([]);
      // The stretched scales are scale targets: the landing check holds all four.
      expect(linesOf(r, 'LAND').filter((l) => l.includes(' scale — '))).toHaveLength(4);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as Report85 & { feet: { blend: { runs: Array<{ side: string; frames: number[] }>; over: unknown[] } } };
      expect(rep.feet.blend.runs.map((x) => [x.side, x.frames])).toEqual([['l', [13, 15]], ['r', [25, 27]]]);
      expect(rep.feet.blend.over).toEqual([]);
      for (const ys of plantedYs(c.build, report)) for (const y of ys) expect(Math.abs(y - rep.feet.floor!)).toBeLessThan(FLOOR_TOL);
      for (const xs of plantedXs(c.build, report)) expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(FLOOR_TOL);

      // Angled supporting legs (60° below horizontal: horizontal reach 75 units, vertical 130 units, k within [0.92, 1.08]):
      // stretching the chain along its bone axis scales its horizontal reach from the thigh root too, and the hip's x
      // compensation keeps the planted ankle on its horizontal anchor within FLOOR_TOL.
      const angled: Motion = { ...M85, rt: () => -60, rs: () => -60, lt: () => -120, ls: () => -120 };
      const angledPose = () => poseDoc(angled, (i, j) => {
        const d: Pt = i < 12 ? [0, 0] : i < 24 ? [0, 6] : [0, 1];
        for (const [name, at] of Object.entries(j)) j[name] = { ...at, at: [(at.at as Pt)[0] + d[0], (at.at as Pt)[1] + d[1]] };
      });
      const ca = setup({ pose: angledPose() });
      const areport = join(ca.dir, 'report.json');
      expect(retarget(ca, ['--plant-feet', '--report', areport]).status).toBe(0);
      for (const xs of plantedXs(ca.build, areport)) expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(FLOOR_TOL);

      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'retarget-plant.ts');
        const from = '    stretchChain(supportHold.stretch);\n';
        const before = readFileSync(path, 'utf8');
        expect(before.split(from)).toHaveLength(2);
        writeFileSync(path, before.replace(from, ''));
        const m = setup({ pose: threeHeights() });
        const mreport = join(m.dir, 'report.json');
        const rm = retarget(m, ['--plant-feet', '--report', mreport], join(d, 'cli.ts'));
        expect(rm.status).toBe(0);
        const floorY = (JSON.parse(readFileSync(mreport, 'utf8')) as Report85).feet.floor!;
        const worst = Math.max(...plantedYs(m.build, mreport).flat().map((y) => Math.abs(y - floorY)));
        console.log(`  mutant "no stretch on the blend": the supporting ankle up to ${worst.toFixed(3)} units off the floor`);
        // Red: on the first blend frame the ankle is 0.75 of the 9 units off.
        expect(worst >= FLOOR_TOL).toBe(true);
        expect(worst).toBeCloseTo(6.75, 1);

        // Second mutant: keep the stretch, remove the horizontal dx compensation on the hip.
        const fromDx = '      hip[i]![0] += dx;\n      travel[i]![0] += dx;\n';
        expect(before.split(fromDx)).toHaveLength(2);
        writeFileSync(path, before.replace(fromDx, ''));
        const ma = setup({ pose: angledPose() });
        const mareport = join(ma.dir, 'report.json');
        const rma = retarget(ma, ['--plant-feet', '--report', mareport], join(d, 'cli.ts'));
        expect(rma.status).toBe(0);
        const worstX = Math.max(...plantedXs(ma.build, mareport).map((xs) => Math.max(...xs) - Math.min(...xs)));
        console.log(`  mutant "no horizontal anchor compensation on the blend": the supporting ankle drifts ${worstX.toFixed(3)} units sideways`);
        expect(worstX).toBeGreaterThan(3);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);

    test('past the bounds: a blend the stretch cannot cover within [0.92, 1.08] is held at the bound, listed, and the rest is left to the blend', () => {
      /** Legs splayed straight 30° below the horizontal: the ankle 75 units under the root, so 7 px (10.5 units) between spans needs k past 1.08 on the first blend frame. */
      const splayed: Motion = { ...M85, rt: () => -30, rs: () => -30, lt: () => -150, ls: () => -150 };
      const pose = poseDoc(splayed, (i, j) => {
        const d: Pt = i < 12 ? [0, 0] : i < 24 ? [0, 7] : [0, 0];
        for (const [name, at] of Object.entries(j)) j[name] = { ...at, at: [(at.at as Pt)[0] + d[0], (at.at as Pt)[1] + d[1]] };
      });
      const c = setup({ pose });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--plant-feet', '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const past = linesOf(r, 'FEET').filter((l) => l.startsWith('FEET   past the bounds:'));
      expect(past.length).toBeGreaterThan(0);
      expect(past[0]).toMatch(/^FEET {3}past the bounds: supporting foot [rl] frame 1[3-5] \(t=[0-9.]+s\) — the floor needed k (1\.(0[89]|[1-9])|0\.([0-8]|9[01]))\d*, past \[0\.92, 1\.08\]; held at the bound, the foot left up to [0-9.]+ units from the floor$/);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { blend: { runs: Array<{ k: { min: number; max: number } }>; over: Array<{ frames: number[]; left: number }> } } };
      expect(rep.feet.blend.over.length).toBeGreaterThan(0);
      expect(rep.feet.blend.over[0]!.left).toBeGreaterThan(FLOOR_TOL);
      // Held at the bound, not forced: a run's stretch reaches the bound and goes no further.
      const ks = rep.feet.blend.runs.flatMap((x) => [x.k.min, x.k.max]);
      expect(ks.some((k) => k === 1.08 || k === 0.92)).toBe(true);
      for (const k of ks) expect(k >= 0.92 && k <= 1.08).toBe(true);
      expect(linesOf(r, 'LAND').filter((l) => l.includes(' scale — '))).toHaveLength(4);
    }, SLOW);
  });

  describe('#60: --stance plants both feet when the free ankle is within the tolerance of the floor', () => {
    /** The picture leg, hip → ankle at full length, px: FEET's leg length when most frames are unlifted. */
    const PIC = Math.hypot(V[0], V[1]);
    /** The left ankle (free: the right is lower) lifted by `legs` of FEET's leg length on frames 8–15; under half the frames, so the median leg length stays PIC. */
    const lifted = (legs: number) => legsPose(() => 1, (i, s) => (s === 'l' && i >= 8 && i <= 15 ? legs * PIC : 0));
    const FLAGS = ['--leg-scale', '0.8,1.05', '--plant-feet'];
    /** The foot's tolerance in the landing check: 0.01 units plus 1e-4 of the 150-unit leg. */
    const PLANT_TOL = 0.01 + 1e-4 * LEG;
    const LIFT = [8, 9, 10, 11, 12, 13, 14, 15];

    /** The lift test: on the lifted frames, the left ankle is where the run without --stance puts it (the pose's height kept), and above the right. */
    function liftKept(cliPath: string): { status: number; stance: string[]; worst: number; above: number } {
      const c = setup({ pose: lifted(0.15) });
      const plain = retarget(c, FLAGS);
      expect(plain.status).toBe(0);
      const before = posedLegs(c.build);
      const r = retarget(c, [...FLAGS, '--stance', '0.07'], cliPath);
      const after = posedLegs(c.build);
      let worst = 0;
      let above = Infinity;
      for (const i of LIFT) {
        worst = Math.max(worst, Math.hypot(after.ankle.l[i]![0] - before.ankle.l[i]![0], after.ankle.l[i]![1] - before.ankle.l[i]![1]));
        above = Math.min(above, after.ankle.l[i]![1] - after.ankle.r[i]![1]);
      }
      return { status: r.status, stance: stanceRuns(r), worst, above };
    }

    test('a lift of 0.15 leg lengths stays a lift: the foot keeps the pose\'s height, and STANCE lists it', () => {
      const k = liftKept(CLI);
      expect(k.status).toBe(0);
      expect(k.stance).toHaveLength(3);
      expect(k.stance[0]).toStartWith('STANCE planted both: free foot l frames 0–7 (t=0.000–0.292s)');
      // #237: the shin is clamped at 0.8 on every lifted frame, so the rig's free ankle hangs below the
      // pose's there; before #237 this line said "the pose's height kept", which was not true of any frame.
      expect(k.stance[1]).toBe('STANCE lifted: free foot l frames 8–15 (t=0.333–0.625s) — its ankle up to 0.1500 leg lengths above the supporting one in the picture, over the tolerance 0.07 leg lengths (r 10.5 / l 10.5 px) (planted again under 0.8 of it, 0.0560); the pose\'s height not kept on any of its 8 frame(s); on 8 (frames 8–15) --leg-scale\'s clamps moved the free ankle off it, up to 0.0541 leg lengths (8.1 px of FEET\'s) below the pose\'s (leg lengths: the rig\'s l leg at setup, thigh origin → ankle, 150.0 units)');
      expect(k.stance[2]).toStartWith('STANCE planted both: free foot l frames 16–23');
      expect(k.worst).toBeLessThan(1e-3);
      // The lift shows on the rig (the shin scaled 0.8 at its clamp: 0.2 of its 70 units, along a near-vertical shin).
      expect(k.above).toBeGreaterThan(10);
    }, SLOW);

    test('0.03 leg lengths is planted both: the posed foot lands on the floor within the plant tolerance, and the stretch is held by the landing check', () => {
      const c = setup({ pose: lifted(0.03) });
      const plain = retarget(c, FLAGS);
      expect(plain.status).toBe(0);
      const before = posedLegs(c.build);
      const gap = Math.max(...LIFT.map((i) => before.ankle.l[i]![1] - before.ankle.r[i]![1]));
      // Control: without --stance the free foot floats.
      expect(gap).toBeGreaterThan(1);
      const report = join(c.dir, 'report.json');
      const r = retarget(c, [...FLAGS, '--stance', '0.07', '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const st = stanceRuns(r);
      expect(st).toHaveLength(1);
      expect(st[0]).toStartWith('STANCE planted both: free foot l frames 0–23 (t=0.000–0.958s) — its ankle up to 0.0300 leg lengths above the supporting one in the picture, within the tolerance 0.07 leg lengths (r 10.5 / l 10.5 px); its leg stretched by k ');
      const kmax = Number(/\(largest ([0-9.]+)\)/.exec(st[0]!)![1]);
      expect(kmax).toBeGreaterThan(1);
      expect(kmax).toBeLessThan(1.08);
      // Every scale, both ankles and the hip land, by the package's own check; the stretched scales are the targets.
      expect(linesOf(r, 'LAND').filter((l) => l.includes(' scale — '))).toHaveLength(4);
      const after = posedLegs(c.build);
      for (const i of LIFT) expect(Math.abs(after.ankle.l[i]![1] - after.ankle.r[i]![1])).toBeLessThan(PLANT_TOL);
      // The supporting foot does not move for it.
      for (let i = 0; i < N; i++) expect(Math.hypot(after.ankle.r[i]![0] - before.ankle.r[i]![0], after.ankle.r[i]![1] - before.ankle.r[i]![1])).toBeLessThan(1e-3);
      // Independently: the left thigh's world length is its leg scale times k on a lifted frame.
      expect(after.len.leg_l0![10]! / before.len.leg_l0![10]!).toBeGreaterThan(1.01);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { options: { stance: unknown }; stance: { tolerance: number; bounds: number[]; runs: Array<{ state: string; side: string; frames: number[] }>; over: unknown[] } };
      expect(rep.options.stance).toBe(0.07);
      expect(rep.stance.tolerance).toBe(0.07);
      expect(rep.stance.bounds).toEqual([0.92, 1.08]);
      expect(rep.stance.runs.map((x) => [x.state, x.side, x.frames])).toEqual([['both', 'l', [0, 23]]]);
      expect(rep.stance.over).toEqual([]);
    }, SLOW);

    test('a difference that needs k > 1.08 is reported past the bounds, held at the bound, and not forced', () => {
      const c = setup({ pose: lifted(0.15) });
      const r = retarget(c, [...FLAGS, '--stance', '0.2']);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const st = stanceRuns(r);
      expect(st[0]).toContain('(largest 1.0800)');
      const over = st.filter((l) => l.startsWith('STANCE past the bounds: free foot l frames 8–15'));
      expect(over).toHaveLength(1);
      // #95: the lifted picture leg is folded, so its frames' lower bound is that fold (below 0.92); the upper stays 1.08.
      expect(over[0]).toMatch(/the floor needed k 1\.(0[89]|[1-9])\d*, past \[0\.\d{4}, 1\.08\]; held at the bound, the foot left up to [1-9][0-9.]* units from the floor/);
      const after = posedLegs(c.build);
      for (const i of LIFT) expect(after.ankle.l[i]![1] - after.ankle.r[i]![1]).toBeGreaterThan(PLANT_TOL);
    }, SLOW);

    test('--stance without --plant-feet is refused by name; anything but off or (0, 1) is exit 2', () => {
      const c = setup();
      const r = retarget(c, ['--stance', '0.07']);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('--stance is "0.07" without --plant-feet');
      for (const v of ['0', '1', '-0.1', 'a']) {
        const b = retarget(c, ['--plant-feet', '--stance', v]);
        expect(b.status).toBe(2);
        expect(b.stderr).toContain(`--stance is "${v}"; it must be off, or leg lengths in (0, 1)`);
      }
    }, SLOW);

    test('mutant: without the tolerance check every free leg is stretched, and the lift test is red', () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'legs.ts');
        const from = '(planted ? Math.abs(read[k]!.height) > tolerance :';
        const before = readFileSync(path, 'utf8');
        expect(before.split(from)).toHaveLength(2);
        writeFileSync(path, before.replace(from, '(planted ? Math.abs(read[k]!.height) > Infinity :'));
        const k = liftKept(join(d, 'cli.ts'));
        const red = k.worst >= 1e-3 || !k.stance.some((l) => l.startsWith('STANCE lifted: free foot l frames 8–15'));
        console.log(`  mutant "no tolerance check": exit ${k.status}, lifted foot moved ${k.worst.toFixed(3)} units; STANCE ${k.stance.join(' | ').slice(0, 160)}`);
        expect(red).toBe(true);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);
  });

  describe('#94: --reduce composes with --leg-scale, --plant-feet and --stance', () => {
    /** The picture leg, hip → ankle at full length, px. */
    const PIC = Math.hypot(V[0], V[1]);
    /** Knees bending toward the camera (scaled legs, the hip planted over them) and the left, free ankle 0.03 leg lengths up on frames 8–15: --stance plants it, its leg stretched. */
    const gait = () => legsPose(bendF, (i, s) => (s === 'l' && i >= 8 && i <= 15 ? 0.03 * PIC : 0));
    const FLAGS = ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07'];
    /** The landing check's foot tolerance without --reduce: 0.01 units plus 1e-4 of the 150-unit leg. */
    const PLANT_TOL = 0.01 + 1e-4 * LEG;
    /** Every key of every track of the animation. */
    const keysIn = (path: string) => motionOf(path).animations.dance!.tracks.reduce((s, t) => s + t.keys.length, 0);
    /** The free (left) ankle against the supporting (right) one on the stance frames, world y: the floor the stance plants it on. */
    const floorGap = (p: Posed) => Math.max(...Array.from({ length: N }, (_, i) => Math.abs(p.ankle.l[i]![1] - p.ankle.r[i]![1])));

    test('reduced last, on the final keys: the gate green; every bone, scale and ankle lands; the keys drop; each ankle and scale within its stated bound of the dense run', () => {
      const c = setup({ pose: gait() });
      const plain = retarget(c, FLAGS);
      expect(plain.status).toBe(0);
      expect(stanceRuns(plain)[0]).toStartWith('STANCE planted both: free foot l frames 0–23');
      const dense = posedLegs(c.build);
      const before = keysIn(c.out);
      expect(floorGap(dense)).toBeLessThan(PLANT_TOL);
      const r = retarget(c, [...FLAGS, '--reduce', '1', '--reduce-hip', '0.5']);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'GATE')[0]).toContain('green');
      const red = linesOf(r, 'REDUCE').filter((l) => !l.startsWith('REDUCE ankle drift allowed: '));
      // A rotate row per mapped bone, the hip, a scalex row per scaled bone, and the total.
      for (const b of ['leg_r0', 'leg_r1', 'leg_l0', 'leg_l1']) {
        expect(red.some((l) => l.startsWith(`REDUCE bone "${b}" rotate: 24 → `))).toBe(true);
        expect(red.some((l) => l.startsWith(`REDUCE bone "${b}" scalex: 24 → `))).toBe(true);
      }
      expect(red.some((l) => l.startsWith('REDUCE hip "hip" translate: 24 → '))).toBe(true);
      expect(red.at(-1)).toMatch(/^REDUCE rotate keys \d+ → \d+ \([0-9.]+×\) within 1°; scalex keys 96 → \d+ within 0\.00005 of the setup length$/);
      const lands = linesOf(r, 'LAND');
      expect(lands.filter((l) => l.includes(' scale — '))).toHaveLength(4);
      expect(lands.filter((l) => l.includes(' ankle — '))).toHaveLength(2);
      expect(keysIn(c.out)).toBeLessThan(before);
      const after = posedLegs(c.build);
      // Independently, posed by rig-c: every scaled bone's world length within 1e-4 of the dense run's …
      for (let i = 0; i < N; i++) for (const n of Object.keys(after.len)) expect(Math.abs(after.len[n]![i]! - dense.len[n]![i]!)).toBeLessThan(1e-4);
      // … each ankle within the stated bound of the dense run's (the hip's 0.5, plus the leg's 150 units × the largest scale × (1° + 5e-5)) …
      const bound = 0.5 + 150 * 1.08 * (RAD + 5e-5);
      for (const s of ['r', 'l'] as const) for (let i = 0; i < N; i++) expect(Math.hypot(after.ankle[s][i]![0] - dense.ankle[s][i]![0], after.ankle[s][i]![1] - dense.ankle[s][i]![1])).toBeLessThan(bound);
      // … and the planted free foot still on the supporting one's floor, within the tolerance its two ankles carry.
      expect(floorGap(after)).toBeLessThan(PLANT_TOL + 2 * bound);
    }, SLOW);

    test('the stated bound: the ankle\'s tolerance under --reduce is the plant\'s plus footReduce, printed on its LAND line', () => {
      const c = setup({ pose: gait() });
      const tolerances = (deg: string) => {
        const r = retarget(c, [...FLAGS, '--reduce', deg]);
        expect(r.status).toBe(0);
        const ankle = linesOf(r, 'LAND').filter((l) => l.includes(' ankle — '));
        expect(ankle).toHaveLength(2);
        return ankle.map((l) => Number(/the tolerance is ([0-9.]+) units$/.exec(l)![1]) - PLANT_TOL);
      };
      const a = tolerances('0.1');
      const b = tolerances('0.4');
      for (const [k, x] of a.entries()) {
        // A lever × the largest scale between the leg's 150 units and the hip-to-ankle path with its offset, …
        const lever = x / (0.1 * RAD + 5e-5);
        expect(lever).toBeGreaterThan(150);
        expect(lever).toBeLessThan(200 * 1.08);
        // … the same lever at four times the angle (the three printed digits allow 0.5 %).
        expect(Math.abs(b[k]! / (0.4 * RAD + 5e-5) / lever - 1)).toBeLessThan(5e-3);
      }
    }, SLOW);

    test('mutant: the scales reduced as they stood before the plant and the stance stretched them leave the free foot off the floor, and the run is refused naming that ankle', () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'run.ts');
        const from = 'const red = reduceScale(r.times, bone, r.scales.get(bone) ?? ';
        const before = readFileSync(path, 'utf8');
        expect(before.split(from)).toHaveLength(2);
        writeFileSync(path, before.replace(from, 'const red = reduceScale(r.times, bone, r.legScale.find((l) => l.bone === bone)?.scale ?? r.scales.get(bone) ?? '));
        const c = setup({ pose: gait() });
        const m = retarget(c, [...FLAGS, '--reduce', '0.1'], join(d, 'cli.ts'));
        const foot = fails(m).find((l) => l.startsWith('FAIL  POSE_LANDS: bone "leg_l1:tip" ankle'));
        const gap = foot === undefined ? 0 : Number(/worst \|reached − asked\| ([0-9.e-]+) units/.exec(foot)![1]);
        console.log(`  mutant "reduce before the plant's stretch": exit ${m.status}; ${foot ?? fails(m)[0] ?? 'no refusal'}`);
        expect(m.status).toBe(1);
        // The floor row: the free ankle off where the stance planted it by more than the plant's tolerance and the reduction's bound together.
        expect(gap).toBeGreaterThan(PLANT_TOL + 150 * 1.08 * (0.1 * RAD + 5e-5));
        // Control: the package lands the same pose with the same flags.
        const ok = retarget(c, [...FLAGS, '--reduce', '0.1']);
        expect(ok.stderr).toBe('');
        expect(ok.status).toBe(0);
        expect(floorGap(posedLegs(c.build))).toBeLessThan(PLANT_TOL + 2 * 150 * 1.08 * (0.1 * RAD + 5e-5));
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);
  });

  describe('#240: each reading names its remedy', () => {
    /** A copy of the package with one edit, the edit's anchor checked to occur once. */
    function mutant(file: string, from: string, to: string): { cli: string; done: () => void } {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', file);
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, to));
      return { cli: join(d, 'cli.ts'), done: () => rmSync(d, { recursive: true, force: true }) };
    }

    /**
     * The stick standing, its picture proportioned as the rig (trunk 150 px against the rig's 150, legs 150 against 150,
     * hips 30 against 30), with the trunk shown at `k(i)` of its length — leaning toward the camera.
     */
    function trunkPose(k: (i: number) => number): Record<string, unknown> {
      const above = new Set(['neck', 'nose', 'r_shoulder', 'r_elbow', 'r_wrist', 'l_shoulder', 'l_elbow', 'l_wrist', 'r_eye', 'l_eye', 'r_ear', 'l_ear']);
      return poseDoc(STILL, (i, j) => {
        const r = j.r_hip!.at as Pt;
        const l = j.l_hip!.at as Pt;
        const mid: Pt = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
        const neck = j.neck!.at as Pt;
        const want = add(mid, [(neck[0] - mid[0]) * 1.5 * k(i), (neck[1] - mid[1]) * 1.5 * k(i)]);
        const shift: Pt = [want[0] - neck[0], want[1] - neck[1]];
        for (const name of above) {
          const a = j[name]!.at as Pt;
          j[name] = { ...j[name], at: add(a, shift) };
        }
      });
    }
    const outsideLine = (r: Ran) => linesOf(r, 'SCALE').find((l) => l.startsWith('SCALE  outside both bands: '));

    test('SCALE: the segment\'s median against its 95th percentile, the leg and hip bands, the hip\'s travel; a factor outside both bands is named, one inside is not', () => {
      // Control: proportioned as the rig, nothing foreshortened — the factor lies in both bands.
      const even = setup({ pose: trunkPose(() => 1) });
      const e = retarget(even);
      expect(e.status).toBe(0);
      const es = linesOf(e, 'SCALE');
      expect(es[0]).toStartWith('SCALE  1.00000 rig units per picture px (rig 150.00 / pose median 150.00); the median is 1.000 of its 95th percentile 150.00');
      expect(es[1]).toMatch(/^SCALE  bands, rig ÷ picture at its 95th percentile – median: leg [0-9.]+–[0-9.]+ \(within\), hip 1\.00000–1\.00000 \(within\); scale\.factor 1\.00000 \(within: /);
      expect(es.some((l) => l.startsWith('SCALE  hip travel (mid_hip → bone "hip"), range: '))).toBe(true);
      expect(outsideLine(e)).toBeUndefined();
      // Planted: the trunk at 0.7 of its length on every frame from 4 — the median frame foreshortens it, and the factor follows.
      const fore = setup({ pose: trunkPose((i) => (i < 4 ? 1 : 0.7)) });
      const report = join(fore.dir, 'report.json');
      const f = retarget(fore, ['--report', report]);
      expect(f.status).toBe(0);
      const fs = linesOf(f, 'SCALE');
      expect(fs[0]).toBe('SCALE  1.42857 rig units per picture px (rig 150.00 / pose median 105.00); the median is 0.700 of its 95th percentile 150.00 — under 1, the median frame foreshortens mid_hip → neck and the factor is 1.429× the one at its longest');
      expect(fs[1]).toMatch(/ \(outside\), hip 1\.00000–1\.00000 \(outside\); scale\.factor 1\.42857 \(within: /);
      expect(outsideLine(f)).toStartWith('SCALE  outside both bands: scale.factor 1.42857 sizes the figure as neither its legs nor its hips do');
      // The report carries the same figures the lines print.
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { scale: { factor: number }; scaleFit: { segment: { ratio: number }; hip: { band: { lo: number; hi: number } }; outside: boolean } };
      expect(rep.scaleFit.segment.ratio).toBeCloseTo(0.7, 9);
      expect(rep.scaleFit.hip.band.lo).toBeCloseTo(1, 9);
      expect(rep.scaleFit.outside).toBe(true);
    }, SLOW);

    test('mutant: SCALE without its remedy lines is red on the foreshortened pair', () => {
      const m = mutant('run.ts', 'export function scaleFitLines(factor: number, f: ScaleFit): string[] {\n  const out: string[] = [];', 'export function scaleFitLines(_factor: number, _f: ScaleFit): string[] {\n  const out: string[] = [];\n  if (out.length === 0) return out;');
      try {
        const r = retarget(setup({ pose: trunkPose((i) => (i < 4 ? 1 : 0.7)) }), [], m.cli);
        expect(r.status).toBe(0);
        console.log(`  mutant "SCALE without remedy": ${linesOf(r, 'SCALE').length} SCALE line(s)`);
        expect(outsideLine(r)).toBeUndefined();
        expect(linesOf(r, 'SCALE').some((l) => l.startsWith('SCALE  bands, '))).toBe(false);
      } finally {
        m.done();
      }
    }, SLOW);

    /** Knees bent in the picture (the shin 20° off the thigh), so the thigh's scale shears the shin (the #47 mutant's pose). */
    const bentPose = () => poseDoc({ ...STILL, rs: () => THIGH - 20 }, (i, j) => {
      for (const s of ['r', 'l'] as const) {
        const hip = j[`${s}_hip`]!.at as Pt;
        const knee = add(hip, dir(THIGH, 80 * bendF(i)));
        j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
        j[`${s}_ankle`] = { state: 'observed', at: add(knee, dir(s === 'r' ? THIGH - 20 : SHIN, 70 * bendF(i))), score: 0.9 };
      }
    });
    const shearOf = (r: Ran, bone: string) => linesOf(r, 'SHEAR').find((l) => l.startsWith(`SHEAR  bone "${bone}":`))!;

    test('SHEAR: a bone sheared by its scaled parent names "inherit": "noScale" as the fix; a noScale bone and an unsheared one do not', () => {
      const r = retarget(setup({ pose: bentPose() }), ['--leg-scale', '0.8,1.05']);
      expect(r.status).toBe(0);
      const shin = shearOf(r, 'leg_r1');
      expect(shin).toMatch(/art sheared up to [1-9]/);
      expect(shin).toContain('; it inherits "normal" from scaled "leg_r0" — "inherit": "noScale" on bone "leg_r1" in the rig spec unshears its art and still turns it with "leg_r0"');
      // The thigh is scaled along its own x axis under an unscaled hip: no shear, so no remedy.
      expect(shearOf(r, 'leg_r0')).toMatch(/art sheared up to 0\.00° .* a reading$/);
      // Control: the fix applied — the shin inherits noScale, and its line no longer asks for it.
      const fixed = retarget(setup({ pose: bentPose(), rig: { bones: (bs) => bs.map((b) => (b.name === 'leg_r1' ? { ...b, inherit: 'noScale' } : b)) } }), ['--leg-scale', '0.8,1.05']);
      expect(fixed.status).toBe(0);
      expect(shearOf(fixed, 'leg_r1')).toMatch(/art sheared up to 0\.00° .* a reading$/);
      // A mutant without the clause is red on the sheared shin.
      const m = mutant('run.ts', "  if (x.shear.toFixed(2) === '0.00') return '';", "  if (x.shear >= 0) return '';");
      try {
        const red = retarget(setup({ pose: bentPose() }), ['--leg-scale', '0.8,1.05'], m.cli);
        expect(red.status).toBe(0);
        console.log(`  mutant "SHEAR without remedy": ${shearOf(red, 'leg_r1').slice(-60)}`);
        expect(shearOf(red, 'leg_r1')).not.toContain('"inherit": "noScale"');
      } finally {
        m.done();
      }
    }, SLOW);

    /** #94's gait: scaled legs, the hip planted over them, the free left ankle 0.03 leg lengths up on frames 8–15. */
    const gait = () => legsPose(bendF, (i, s) => (s === 'l' && i >= 8 && i <= 15 ? 0.03 * Math.hypot(V[0], V[1]) : 0));
    const GAIT_FLAGS = ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07'];
    interface DriftReport {
      landings: Array<{ bone: string; kind: string; tolerance: number }>;
      feet: { rigLeg: { r: number; l: number } };
      reduce: { ankleDrift: Array<{ bone: string; side: 'r' | 'l'; plant: number; reduce: number; units: number; legLengths: number }> };
    }
    const driftLines = (r: Ran) => linesOf(r, 'REDUCE').filter((l) => l.startsWith('REDUCE ankle drift allowed: '));

    test('--reduce: the ankle drift line prints, at the end of the run, the very allowance the landing check applied', () => {
      const c = setup({ pose: gait() });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, [...GAIT_FLAGS, '--reduce', '0.4', '--reduce-hip', '0.5', '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as DriftReport;
      const ankles = rep.landings.filter((l) => l.kind === 'foot');
      expect(ankles).toHaveLength(2);
      expect(rep.reduce.ankleDrift.map((d) => d.bone)).toEqual(ankles.map((l) => l.bone));
      for (const d of rep.reduce.ankleDrift) {
        // The same figure, not a recomputation: the LAND tolerance is plant + reduce, and the drift row is that sum.
        const land = ankles.find((l) => l.bone === d.bone)!;
        expect(d.units).toBe(land.tolerance);
        expect(d.plant + d.reduce).toBe(d.units);
        expect(d.legLengths).toBe(d.units / rep.feet.rigLeg[d.side]);
        // The reduction's share holds the hip's tolerance and a lever turned by the angle tolerance (#94's bound).
        expect(d.reduce).toBeGreaterThan(0.5 + 150 * (0.4 * RAD + 5e-5));
      }
      const lines = driftLines(r);
      expect(lines).toHaveLength(2);
      // At the end of the run: after every LAND, JITTER and FOLD line.
      const all = r.stdout.split('\n').map((l) => l.trim()).filter((l) => l !== '');
      const at = all.indexOf(lines[0]!);
      // Only what was written follows: the build's record (#270) and the wrote lines.
      expect(all.slice(at + 2).every((l) => l.startsWith('wrote ') || l.startsWith('RECORD '))).toBe(true);
      for (const [k, d] of rep.reduce.ankleDrift.entries()) {
        expect(lines[k]).toStartWith(`REDUCE ankle drift allowed: bone "${d.bone}" ${d.units.toPrecision(3)} units = ${d.legLengths.toPrecision(3)} leg lengths on any one frame (plant ${d.plant.toPrecision(3)} + reduce ${d.reduce.toPrecision(3)})`);
        expect(lines[k]).toContain(`between two frames up to ${(2 * d.units).toPrecision(3)} units`);
      }
      // Without --reduce there is nothing allowed beyond the plant, and no line.
      const dense = retarget(c, GAIT_FLAGS);
      expect(dense.status).toBe(0);
      expect(driftLines(dense)).toEqual([]);
    }, SLOW);

    test('mutant: a drift line computed apart from the landing check (the hip\'s share left out) disagrees with it, and the control above is red', () => {
      const m = mutant('run.ts', "drift.push({ bone: l.bone, side, plant: l.tolerance, reduce: by, units: l.tolerance + by,", "drift.push({ bone: l.bone, side, plant: l.tolerance, reduce: by - (a.reduceHip ?? 0), units: l.tolerance + by - (a.reduceHip ?? 0),");
      try {
        const c = setup({ pose: gait() });
        const report = join(c.dir, 'report.json');
        const r = retarget(c, [...GAIT_FLAGS, '--reduce', '0.4', '--reduce-hip', '0.5', '--report', report], m.cli);
        expect(r.status).toBe(0);
        const rep = JSON.parse(readFileSync(report, 'utf8')) as DriftReport;
        const mismatched = rep.reduce.ankleDrift.filter((d) => d.units !== rep.landings.find((l) => l.bone === d.bone)!.tolerance);
        console.log(`  mutant "drift apart from the check": ${mismatched.length} of ${rep.reduce.ankleDrift.length} drift row(s) disagree with LAND`);
        expect(mismatched).toHaveLength(2);
      } finally {
        m.done();
      }
      const gone = mutant('run.ts', "    for (const d of drift) say(`  REDUCE ${ankleDriftLine(d)}`);", '');
      try {
        const r = retarget(setup({ pose: gait() }), [...GAIT_FLAGS, '--reduce', '0.4'], gone.cli);
        expect(r.status).toBe(0);
        expect(driftLines(r)).toEqual([]);
      } finally {
        gone.done();
      }
    }, SLOW);

    test('MAP_CHAIN_JOINTS: a three-bone leg on hip, knee and ankle is told body-18 has no toe, and which bone to leave out', () => {
      const rig = { bones: (bs: BoneSpec[]) => [...bs, { name: 'foot_r', parent: 'leg_r1', x: 70, y: 0, rotation: 80, length: 25 }] };
      const map = baseMap();
      map.chains = baseChains().map((ch) => (ch.name === 'leg_r' ? { ...ch, bones: ['leg_r0', 'leg_r1', 'foot_r'] } : ch));
      const want = 'FAIL  MAP_CHAIN_JOINTS: chain "leg_r" has 3 bone(s) and 3 joint(s); bone k carries the segment from joint k to joint k+1, so it needs 4 — body-18 has no toe past "r_ankle", so nothing aims bone "foot_r": list the chain\'s bones up to the one ending at "r_ankle" ("leg_r0", "leg_r1") and leave "foot_r" out of "bones"; it stays unkeyed and turns with its parent';
      const r = retarget(setup({ rig, map }));
      expect(r.status).toBe(1);
      expect(fails(r)).toContain(want);
      // Control: the remedy taken — the same rig and the leg's two bones — is green, and the foot is unkeyed.
      const fixedMap = baseMap();
      const c = setup({ rig, map: fixedMap });
      const ok = retarget(c);
      expect(ok.status).toBe(0);
      expect(motionOf(c.out).animations.dance!.tracks.some((t) => t.bone === 'foot_r')).toBe(false);
      // A count short of a joint that ends no limb (the arm's two bones on shoulder and elbow) is the readers' case, without the clause.
      const m = mutant('map.ts', "  if (what === undefined) return '';\n  const bone", "  if (what !== null) return '';\n  const bone");
      try {
        const red = retarget(setup({ rig, map }), [], m.cli);
        console.log(`  mutant "MAP_CHAIN_JOINTS without the toe": ${fails(red).find((l) => l.startsWith('FAIL  MAP_CHAIN_JOINTS'))?.slice(-50)}`);
        expect(fails(red)).not.toContain(want);
      } finally {
        m.done();
      }
    }, SLOW);
  });
});
