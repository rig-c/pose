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
  ROOT,
  CLI,
  MUTANTS,
  RAD,
  SLOW,
  type Pt,
  made,
  tempDir,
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
      const path = join(d, 'src', 'legs-path.ts');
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
