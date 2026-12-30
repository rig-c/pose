import {
  afterEach,
  describe,
  expect,
  test,
  createHash,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  join,
  poseRawAnimation,
  poseRawSetup,
  clean,
  readPoseSequence,
  writePoseSequence,
  ROOT,
  MUTANTS,
  DEG,
  RAD,
  ANGLE_TOL,
  ORIGIN_TOL,
  SLOW,
  type Pt,
  wrap,
  made,
  type BoneSpec,
  type RigOpts,
  baseChains,
  baseMap,
  BASE,
  POSE_TRUNK,
  SCALE,
  dir,
  add,
  poseDoc,
  type Ran,
  setup,
  retarget,
  fails,
  linesOf,
  loadBuild,
  byName,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the pelvis tilts and the trunk reaches from the posed hip for the shoulders', () => {
  /** Hip-line tilt, Spine degrees; frame 0 is off level. */
  const tilt = (i: number): number => 12 * Math.sin(i * 0.5) + (i === 0 ? 5 : 0);
  /** The chest's world angle on the rig, Spine degrees, which the pose's mid-shoulder is built from. */
  const chestAngle = (i: number): number => 90 + 15 * Math.sin(i * 0.4 + 1);
  /**
   * The stick rig with a control bone between hip and chest, as @rig-c/parts
   * builds one (chest_ctl 40 above the hip, the chest 35 above that): the
   * chest's posed origin is reached through an unmapped bone. The shoulders'
   * midpoint is 65 above the chest.
   */
  const ctlBones = (bs: BoneSpec[]): BoneSpec[] => bs.flatMap((b) => (b.name === 'chest' ? [{ name: 'chest_ctl', parent: 'hip', x: 0, y: 40 }, { ...b, parent: 'chest_ctl', y: 35 }] : [b]));
  const CHEST: Pt = [0, 75];
  const SHOULDERS = 65;
  const rot = (deg: number, v: Pt): Pt => [Math.cos(deg * RAD) * v[0] - Math.sin(deg * RAD) * v[1], Math.sin(deg * RAD) * v[0] + Math.cos(deg * RAD) * v[1]];
  /** The rig's mid-shoulder relative to its hip, world (y up), on frame i — what the pose is drawn from. */
  const shoulderOffset = (i: number): Pt => add(rot(tilt(i), CHEST), [SHOULDERS * Math.cos(chestAngle(i) * RAD), SHOULDERS * Math.sin(chestAngle(i) * RAD)]);

  const pelvisPose = (): Record<string, unknown> =>
    poseDoc(BASE, (i, j) => {
      const h = BASE.hip(i);
      const mid: Pt = [200 + h[0], 400 + h[1]];
      const d = dir(tilt(i), 15);
      const o = shoulderOffset(i);
      const msh: Pt = [mid[0] + o[0] / SCALE, mid[1] - o[1] / SCALE];
      const set = (name: string, at: Pt) => (j[name] = { state: 'observed', at, score: 0.9 });
      const shift = (names: string[], from: Pt, to: Pt) => {
        for (const n of names) {
          const a = j[n]!.at as Pt;
          set(n, [a[0] + to[0] - from[0], a[1] + to[1] - from[1]]);
        }
      };
      // Each limb moves with its root, so every segment keeps the card's angle.
      shift(['r_knee', 'r_ankle'], j.r_hip!.at as Pt, add(mid, [-d[0], -d[1]]));
      shift(['l_knee', 'l_ankle'], j.l_hip!.at as Pt, add(mid, d));
      shift(['r_elbow', 'r_wrist'], j.r_shoulder!.at as Pt, add(msh, [-20, 0]));
      shift(['l_elbow', 'l_wrist'], j.l_shoulder!.at as Pt, add(msh, [20, 0]));
      set('r_hip', add(mid, [-d[0], -d[1]]));
      set('l_hip', add(mid, d));
      set('r_shoulder', add(msh, [-20, 0]));
      set('l_shoulder', add(msh, [20, 0]));
      // The scale's pose length stays 100 px, so the figure scale is exactly 1.5.
      set('neck', add(mid, [0, -POSE_TRUNK]));
    });
  const pelvisMap = (reach: boolean): Record<string, unknown> => ({
    ...baseMap(),
    chains: [
      { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
      { name: 'trunk', bones: ['chest'], joints: ['mid_hip', 'mid_shoulder'], aim: ['sleeve_r0+sleeve_l0'], ...(reach ? { reach: true } : {}) },
      ...baseChains().filter((c) => c.name !== 'trunk'),
    ],
  });

  /**
   * Read back by rig-c's poser, independently: the hip line's angle against
   * tilt(i), and the rig's mid-shoulder against where the pose puts it — the
   * hip's setup origin, plus its scaled travel, plus the pose's mid_hip →
   * mid_shoulder scaled. Tolerances: 0.01° and 0.01 units. A rotate key is
   * rounded to 0.001° (≤ 0.0005° each on the hip and the chest; levers of 140
   * and 65 units: ≤ 0.0018 units), a translate key to 0.001 (≤ 0.0007 units),
   * and rig-c stores float32 (≈ 3e-5 at 400 units): 0.01 is above three times
   * their sum.
   */
  function pelvisMisses(build: string): string[] {
    const doc = loadBuild(build);
    const setupHip = byName(poseRawSetup(doc).bones).get('hip')!;
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: BASE.n - 1 }, () => BASE.dt));
    const out: string[] = [];
    poses.forEach((p, i) => {
      const b = byName(p.bones);
      const lr = b.get('leg_r0')!;
      const ll = b.get('leg_l0')!;
      const line = Math.atan2(ll.worldY - lr.worldY, ll.worldX - lr.worldX) * DEG;
      if (Math.abs(wrap(line - tilt(i))) > ANGLE_TOL) out.push(`frame ${i}: hip line ${line.toFixed(4)}° want ${tilt(i).toFixed(4)}°`);
      const sr = b.get('sleeve_r0')!;
      const sl = b.get('sleeve_l0')!;
      const got: Pt = [(sr.worldX + sl.worldX) / 2, (sr.worldY + sl.worldY) / 2];
      const h = BASE.hip(i);
      const o = shoulderOffset(i);
      const want: Pt = [setupHip.worldX + h[0] * SCALE + o[0], setupHip.worldY - h[1] * SCALE + o[1]];
      const e = Math.hypot(got[0] - want[0], got[1] - want[1]);
      if (!(e <= ORIGIN_TOL)) out.push(`frame ${i}: mid-shoulder (${got[0].toFixed(3)}, ${got[1].toFixed(3)}) want (${want[0].toFixed(3)}, ${want[1].toFixed(3)}) (|e| ${e.toFixed(4)})`);
    });
    return out;
  }

  test('the hip line tilts with the pose and the rig\'s mid-shoulder lands on the pose\'s', () => {
    const c = setup({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    const r = retarget(c);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'LAND').some((l) => l.startsWith('LAND   bone "chest" aim'))).toBe(true);
    expect(pelvisMisses(c.build)).toEqual([]);
  }, SLOW);

  test('control: the same trunk without "reach" points along the pose\'s segment, and its shoulders miss', () => {
    const c = setup({ rig: { bones: ctlBones }, map: pelvisMap(false), pose: pelvisPose() });
    const r = retarget(c);
    expect(r.status).toBe(0);
    const m = pelvisMisses(c.build);
    expect(m.some((l) => l.includes('hip line'))).toBe(false);
    const worst = Math.max(...m.map((l) => Number(/\|e\| ([\d.]+)/.exec(l)?.[1] ?? 0)));
    expect(worst).toBeGreaterThan(1);
  }, SLOW);

  test('mutant: the reach\'s posed origin ignores the hip\'s turn, and the shoulders miss', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-world.ts');
      const from = 'const r = turnAbove(parent, i) / DEG;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const r = 0;'));
      const c = setup({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
      const r = retarget(c, [], join(d, 'cli.ts'));
      expect(r.status).toBe(0);
      expect(pelvisMisses(c.build).some((l) => l.includes('mid-shoulder'))).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('POSTURE lines and the report\'s posture: the rig\'s tilt and sway beside the reference\'s', () => {
    const c = setup({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.status).toBe(0);
    const lines = linesOf(r, 'POSTURE');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toStartWith('POSTURE hip tilt range (chain "pelvis", r_hip → l_hip, Spine degrees): reference ');
    expect(lines[1]).toContain('mid_hip = "hip", mid_shoulder = "sleeve_r0+sleeve_l0"');
    const q = (JSON.parse(readFileSync(report, 'utf8')) as { posture: { tilt: { reference: { range: number }; ratio: number }; sway: { ratio: number } } }).posture;
    const tilts = Array.from({ length: BASE.n }, (_, i) => tilt(i));
    expect(q.tilt!.reference.range).toBeCloseTo(Math.max(...tilts) - Math.min(...tilts), 6);
    expect(q.tilt!.ratio).toBeCloseTo(1, 3);
    // The rig's shoulders land on the pose's (above), so its sway is the reference's.
    expect(q.sway.ratio).toBeCloseTo(1, 3);
  }, SLOW);

  /**
   * #63: the same pelvis pose, cleaned by clean() with and without
   * `hipsInferred` (windows of 1, as the fixture's), written by the writer,
   * retargeted in the same directory so every path in the output is the same.
   */
  const inferredRuns = (edit?: (doc: Record<string, unknown>) => void) => {
    const c = setup({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    const doc = pelvisPose();
    edit?.(doc);
    const run = (hipsInferred: boolean) => {
      const seq = clean(readPoseSequence(JSON.stringify(doc), 'fixture'), { loop: false, legs: 1, rest: 1, hipsInferred }, undefined, 'fixture').seq;
      const poseBytes = writePoseSequence(seq);
      writeFileSync(c.pose, poseBytes);
      const report = join(c.dir, 'report.json');
      // Removed first, so the second run's wrote line names no replaced report (#239) and every other line compares.
      rmSync(report, { force: true });
      const r = retarget(c, ['--report', report]);
      return { r, motion: readFileSync(c.out, 'utf8'), report: JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>, poseSHA: createHash('sha256').update(poseBytes).digest('hex') };
    };
    return { plain: run(false), flagged: run(true) };
  };

  test('#63 bar: with clean --hips-inferred, POSTURE reads no tilt and names why; the keys and every other line are the same as without it', () => {
    const { plain, flagged } = inferredRuns();
    expect(flagged.r.stderr).toBe('');
    expect(flagged.r.status).toBe(0);
    const lp = linesOf(plain.r, 'POSTURE');
    const lf = linesOf(flagged.r, 'POSTURE');
    expect(lp[0]).toStartWith('POSTURE hip tilt range (chain "pelvis", r_hip → l_hip, Spine degrees): reference ');
    expect(lf).toEqual(['POSTURE hip tilt not read: hips inferred (declared at clean)', lp[1]!]);
    expect(linesOf(flagged.r, 'CLEAN')).toEqual([`${linesOf(plain.r, 'CLEAN')[0]!}; hips inferred (declared at clean)`]);
    // Every other stdout line is the same, and the motion is byte-identical.
    const others = (r: Ran) => r.stdout.split('\n').filter((l) => !/^\s*(POSTURE hip tilt|CLEAN )/.test(l));
    expect(others(flagged.r)).toEqual(others(plain.r));
    expect(flagged.motion).toBe(plain.motion);
    // The report: the posture says tilt null and why; the clean record says who declared it; nothing else moves.
    const qp = plain.report.posture as Record<string, unknown>;
    const qf = flagged.report.posture as Record<string, unknown>;
    expect(Object.keys(qp)).toEqual(['pelvis', 'rigHip', 'rigShoulder', 'frames', 'tilt', 'sway']);
    expect(qf.tilt).toBeNull();
    expect(qf.tiltWhy).toBe('hips inferred (declared at clean)');
    expect(qf.hipsInferred).toEqual({ frames: BASE.n, source: 'declared at clean' });
    expect(qf.frames).toEqual({ ...(qp.frames as object), tilt: 0 });
    expect(qf.sway).toEqual(qp.sway);
    expect((flagged.report.cleaned as { params: unknown }).params).toEqual({ loop: false, legs: 1, rest: 1, hipsInferred: { by: 'declared' } });
    // Different cleaned input bytes must have different provenance, even when motion agrees.
    for (const run of [plain, flagged]) {
      const inputs = run.report.inputs as { pose: { sha256: string } };
      expect(inputs.pose.sha256).toBe(run.poseSHA);
    }
    const rest = (rep: Record<string, unknown>) => {
      const inputs = rep.inputs as { pose: Record<string, unknown> };
      return { ...rep, posture: null, cleaned: null, inputs: { ...inputs, pose: { ...inputs.pose, sha256: null } } };
    };
    expect(rest(flagged.report)).toEqual(rest(plain.report));
  }, SLOW);

  test('#63: hips inferred on some frames only — the tilt is read over the others and the line counts those left out', () => {
    const k = 5;
    const { plain } = inferredRuns((doc) => {
      (doc.frames as Array<{ people: Array<{ joints: Record<string, { state: string }> }> }>).forEach((f, i) => {
        if (i < k) f.people[0]!.joints.r_hip!.state = 'inferred';
      });
    });
    expect(plain.r.status).toBe(0);
    const l = linesOf(plain.r, 'POSTURE')[0]!;
    expect(l).toStartWith('POSTURE hip tilt range (chain "pelvis", r_hip → l_hip, Spine degrees): reference ');
    expect(l).toContain(` over ${BASE.n - k} of ${BASE.n} frames)`);
    expect(l).toEndWith(`; ${k} frame(s) with an inferred hip not read (source not stated)`);
    const q = plain.report.posture as { tilt: { reference: { range: number } }; hipsInferred: unknown; frames: { tilt: number } };
    const tilts = Array.from({ length: BASE.n - k }, (_, i) => tilt(i + k));
    // The writer rounds each hip to 0.01 px on a 30 px hip line: ≤ 0.027° an angle, ≤ 0.054° a range.
    expect(Math.abs(q.tilt.reference.range - (Math.max(...tilts) - Math.min(...tilts)))).toBeLessThan(0.054);
    expect(q.hipsInferred).toEqual({ frames: k, source: 'source not stated' });
    expect(q.frames.tilt).toBe(BASE.n - k);
  }, SLOW);

  /**
   * #86: the pelvis pose cleaned with `hipsInferred` (every hip inferred), its
   * record replaced by a `measured` one with the given classes. The positions
   * are the plain run's, so the keys are too; only the reading changes.
   */
  type Runs = Array<[number, number]>;
  const measuredRun = (classes: { read: Runs; interpolated: Runs; held: Runs; scaled?: Runs; unmeasured?: Runs; fit?: { frames: number; gain: number | null; corr: number | null } }) => {
    const c = setup({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    const seq = clean(readPoseSequence(JSON.stringify(pelvisPose()), 'fixture'), { loop: false, legs: 1, rest: 1, hipsInferred: true }, undefined, 'fixture').seq;
    const doc = JSON.parse(writePoseSequence(seq)) as { cleaned: { params: Record<string, unknown> } };
    const declined = [...classes.interpolated, ...(classes.scaled ?? []), ...classes.held, ...(classes.unmeasured ?? [])].sort((x, y) => x[0] - y[0]).map((frames) => ({ frames, why: 'covered' }));
    doc.cleaned.params.hipsInferred = { by: 'measured', method: 'test method', ...classes, declined };
    writeFileSync(c.pose, JSON.stringify(doc));
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    return { r, motion: readFileSync(c.out, 'utf8'), report: JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown> };
  };
  type Measured = { tilt: { reference: { range: number } }; hipsInferred?: unknown; tiltMeasured: unknown; frames: { tilt: number } };
  const N = BASE.n;
  const allTilts = () => Array.from({ length: N }, (_, i) => tilt(i));
  const rangeOf = (xs: number[]) => Math.max(...xs) - Math.min(...xs);

  test('#86 read: every frame read — the tilt is the plain run\'s, the line says so, and the keys are the same', () => {
    const { plain } = inferredRuns();
    const m = measuredRun({ read: [[0, N - 1]], interpolated: [], held: [] });
    expect(m.r.stderr).toBe('');
    expect(m.r.status).toBe(0);
    const l = linesOf(m.r, 'POSTURE')[0]!;
    expect(l).toStartWith('POSTURE hip tilt range (chain "pelvis", r_hip → l_hip, Spine degrees): reference ');
    expect(l).toEndWith(`; tilt measured (test method) on ${N} frame(s): ${N} read, 0 interpolated, 0 held (held: none)`);
    expect(linesOf(m.r, 'CLEAN')[0]).toEndWith('; hips inferred (measured by test method)');
    const q = m.report.posture as Measured;
    expect(q.tilt).toEqual((plain.report.posture as { tilt: unknown }).tilt as never);
    expect(q.hipsInferred).toBeUndefined();
    expect(q.tiltMeasured).toEqual({ method: 'test method', frames: N, read: N, interpolated: 0, held: 0, heldSpans: [] });
    expect(m.motion).toBe(plain.motion);
  }, SLOW);

  test('#86 interpolated: the interpolated frames are read into the tilt and counted', () => {
    const m = measuredRun({ read: [[0, 1], [5, N - 1]], interpolated: [[2, 4]], held: [] });
    expect(m.r.status).toBe(0);
    expect(linesOf(m.r, 'POSTURE')[0]).toEndWith(`; tilt measured (test method) on ${N} frame(s): ${N - 3} read, 3 interpolated, 0 held (held: none)`);
    const q = m.report.posture as Measured;
    expect(Math.abs(q.tilt.reference.range - rangeOf(allTilts()))).toBeLessThan(0.054);
    expect(q.frames.tilt).toBe(N);
  }, SLOW);

  test('#86 held: the held frames are read into the tilt, counted, and their spans printed; a reading that left them out would differ', () => {
    const k = 5;
    const m = measuredRun({ read: [[k, N - 2]], interpolated: [], held: [[0, k - 1], [N - 1, N - 1]] });
    expect(m.r.status).toBe(0);
    expect(linesOf(m.r, 'POSTURE')[0]).toEndWith(`; tilt measured (test method) on ${N} frame(s): ${N - k - 1} read, 0 interpolated, ${k + 1} held (held: 0–${k - 1}, ${N - 1})`);
    const q = m.report.posture as Measured;
    expect(q.tiltMeasured).toEqual({ method: 'test method', frames: N, read: N - k - 1, interpolated: 0, held: k + 1, heldSpans: [[0, k - 1], [N - 1, N - 1]] });
    // Over every frame, as read; the read frames alone give another range, so the held ones are in it.
    expect(Math.abs(q.tilt.reference.range - rangeOf(allTilts()))).toBeLessThan(0.054);
    expect(Math.abs(rangeOf(allTilts().slice(k, N - 1)) - rangeOf(allTilts()))).toBeGreaterThan(0.2);
  }, SLOW);

  test('#106 scaled and unmeasured: scaled frames are read into the tilt and named; unmeasured frames are left out, refused nowhere, and named on the line', () => {
    const k = 5;
    const sc = measuredRun({
      read: [[k, N - 2]],
      interpolated: [],
      scaled: [[0, k - 1], [N - 1, N - 1]],
      held: [],
      unmeasured: [],
      fit: { frames: N - k - 1, gain: 2.73, corr: 0.938 },
    });
    expect(sc.r.status).toBe(0);
    expect(linesOf(sc.r, 'POSTURE')[0]).toEndWith(`; tilt measured (test method) on ${N} frame(s): ${N - k - 1} read, 0 interpolated, ${k + 1} scaled (scaled: 0–${k - 1}, ${N - 1}, gain 2.73×, r=0.938), 0 held (held: none)`);
    expect(linesOf(sc.r, 'CLEAN')[0]).toEndWith(`; hips inferred (measured by test method, scaled 0–${k - 1}, ${N - 1} (gain 2.73×, r=0.938))`);
    const qSc = sc.report.posture as Measured;
    expect(qSc.frames.tilt).toBe(N);
    expect(Math.abs(qSc.tilt.reference.range - rangeOf(allTilts()))).toBeLessThan(0.054);

    const unm = measuredRun({
      read: [[k, N - 2]],
      interpolated: [],
      scaled: [],
      held: [],
      unmeasured: [[0, k - 1], [N - 1, N - 1]],
      fit: { frames: N - k - 1, gain: 0.04, corr: 0.078 },
    });
    expect(unm.r.status).toBe(0);
    expect(linesOf(unm.r, 'POSTURE')[0]).toEndWith(`; tilt measured (test method) on ${N - k - 1} frame(s): ${N - k - 1} read, 0 interpolated, 0 held (held: none); ${k + 1} unmeasured (0–${k - 1}, ${N - 1}, r=0.078 < 0.9)`);
    expect(linesOf(unm.r, 'CLEAN')[0]).toEndWith(`; hips inferred (measured by test method, unmeasured 0–${k - 1}, ${N - 1} (r=0.078 < 0.9))`);
    const qUnm = unm.report.posture as Measured;
    expect(qUnm.frames.tilt).toBe(N - k - 1);
    expect(Math.abs(qUnm.tilt.reference.range - rangeOf(allTilts().slice(k, N - 1)))).toBeLessThan(0.054);
  }, SLOW);

  test('control: a map without a pelvis chain prints no POSTURE line', () => {
    const c = setup();
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'POSTURE')).toEqual([]);
  }, SLOW);

  const reachCases: Array<{ what: string; map: () => Record<string, unknown>; want: string }> = [
    {
      what: 'on a chain of two bones',
      map: () => ({ ...pelvisMap(false), chains: [...baseChains().filter((c) => c.name !== 'arm_r'), { name: 'arm_r', bones: ['sleeve_r0', 'sleeve_r1'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'], reach: true }] }),
      want: 'FAIL  MAP_REACH: chain "arm_r" has "reach" and 2 bones; a reach turns one bone from its posed origin, so the chain must have exactly one',
    },
    {
      what: 'from a joint other than the translated one',
      map: () => ({ ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, joints: ['neck', 'nose'], aim: ['neck'], reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" has "reach" and starts at joint "neck"; the reach is measured from the translated joint, so its first joint must be "mid_hip"',
    },
    {
      what: 'with no translate',
      map: () => ({ spec: 'rig-pose-map/1', chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" has "reach" and the map has no "translate"; a reach is anchored at the translated bone\'s posed origin',
    },
    {
      what: 'with an aim that is not one point',
      map: () => ({ ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, aim: ['x'], reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" has "reach" and aims "x"; a reach aims from the bone\'s own origin at one point, so "aim" must name it (a bone, name:tip or a+b)',
    },
    {
      what: 'on a bone that does not ride the translated bone',
      map: () => ({ ...baseMap(), translate: { bone: 'leg_r0', joint: 'mid_hip', scale: { pose: ['mid_hip', 'neck'], rig: ['hip', 'neck'] } }, chains: baseChains().filter((c) => c.name !== 'leg_r').map((c) => (c.name === 'trunk' ? { ...c, reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" — bone "chest" reaches from its posed origin, but it does not descend from the translated bone "leg_r0"; its origin would not travel with the anchor',
    },
  ];
  for (const rc of reachCases) {
    test(`MAP_REACH: refused ${rc.what}`, () => {
      const c = setup({ map: rc.map() });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r)).toContain(rc.want);
      expect(existsSync(c.out)).toBe(false);
    }, SLOW);
  }

  // --- #236: what "reach" costs, named ---------------------------------------------

  type ReachRow = { chain: string; bone: string; anchor: string; offset: { units: number; ofLength: number }; above: Array<{ bone: string; property: string; chain: string | null }>; departure: { max: number; frame: number; meanD2: number | null }; aimD2: number | null; pairD2: number | null; ratio: number | null };
  type JitterRow = { bone: string; chain: string; against: string | null; rig: number | null; pair: number | null; ratio: number | null; triples: number; reach: boolean };
  const costRun = (o: { rig?: RigOpts; map: Record<string, unknown>; pose?: Record<string, unknown> }) => {
    const c = setup(o);
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const doc = JSON.parse(readFileSync(report, 'utf8')) as { reach: ReachRow[]; jitter: JitterRow[] };
    return { r, reach: doc.reach, jitter: doc.jitter, costLines: linesOf(r, 'REACH').filter((l) => l.startsWith('REACH  chain ')) };
  };
  /** The trunk on the hip's origin: the stick rig with the chest (and what hangs from it) moved down onto the hip. */
  const onHip = (bs: BoneSpec[]): BoneSpec[] => bs.map((b) => (b.name === 'chest' ? { ...b, y: 0 } : b));
  const reachTrunk = (): Record<string, unknown> => ({ ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, reach: true } : c)) });

  test('REACH: a reach below a turning pelvis prints its departure from the pair, naming the pelvis and the lever', () => {
    const { reach, costLines, jitter } = costRun({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    expect(costLines).toHaveLength(1);
    expect(costLines[0]).toStartWith('REACH  chain "trunk" bone "chest" (mid_hip → mid_shoulder) is aimed from its posed origin at the pair\'s end — its origin sits 75.00 units from the anchor "hip"\'s at setup');
    expect(costLines[0]).toContain('it hangs below "hip" (turned by chain "pelvis")');
    expect(reach).toHaveLength(1);
    const row = reach[0]!;
    expect(row.above).toEqual([{ bone: 'hip', property: 'rotate', chain: 'pelvis' }]);
    expect(row.offset.units).toBe(75);
    // The pelvis tilts ±12° and the chest's origin sits 75 units up it: the aim is not the pair's angle.
    expect(row.departure.max).toBeGreaterThan(1);
    expect(row.departure.meanD2).toBeGreaterThan(0);
    // The JITTER line names the same bone as a reach.
    expect(jitter.find((j) => j.bone === 'chest')?.reach).toBe(true);
  }, SLOW);

  test('REACH control: the same trunk without "reach" prints none, and the report\'s reach is empty', () => {
    const { reach, costLines } = costRun({ rig: { bones: ctlBones }, map: pelvisMap(false), pose: pelvisPose() });
    expect(costLines).toEqual([]);
    expect(reach).toEqual([]);
  }, SLOW);

  test('REACH control: a reach with no pelvis chain, its bone on the anchor\'s origin, is aimed along the pair and prints none', () => {
    const { reach, costLines, jitter } = costRun({ rig: { bones: onHip }, map: reachTrunk() });
    expect(costLines).toEqual([]);
    expect(reach).toEqual([]);
    const chest = jitter.find((j) => j.bone === 'chest')!;
    expect(chest.reach).toBe(true);
    expect(chest.ratio).toBeCloseTo(1, 2);
  }, SLOW);

  test('REACH: with no pelvis chain, a bone whose origin sits up the pair still departs from it (the lever), and says so without a turned bone', () => {
    const { reach, costLines, jitter } = costRun({ map: reachTrunk() });
    expect(costLines).toHaveLength(1);
    expect(costLines[0]).toContain('its origin sits 75.00 units from the anchor "hip"\'s at setup');
    expect(costLines[0]).not.toContain('hangs below');
    expect(reach[0]!.above).toEqual([]);
    // The aim from 75 units up a 150-unit reach turns by about twice the pair's turn.
    expect(reach[0]!.ratio!).toBeGreaterThan(1.5);
    expect(jitter.find((j) => j.bone === 'chest')!.ratio!).toBeGreaterThan(1.5);
  }, SLOW);

  // --- #282: where a reach starts, against the source joint it re-aims from ------------

  type OriginRow = { chain: string; bone: string; joints: [string, string]; anchor: string; setup: number; posed: { max: number; frame: number; t: number }; segment: number; ofSegment: number; warn: boolean; threshold: number };
  const originRun = (o: { rig?: RigOpts; map: Record<string, unknown>; pose?: Record<string, unknown> }) => {
    const c = setup(o);
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const doc = JSON.parse(readFileSync(report, 'utf8')) as { reachOrigin?: OriginRow[]; jitter: JitterRow[] };
    return { r, doc, origin: linesOf(r, 'REACH-ORIGIN'), warn: linesOf(r, 'WARN'), chest: doc.jitter.find((j) => j.bone === 'chest')! };
  };
  /** The chest's origin k units above the hip's, the neck kept 150 above it: the segment stays 150 units. */
  const chestAt = (k: number) => (bs: BoneSpec[]): BoneSpec[] => bs.map((b) => (b.name === 'chest' ? { ...b, y: k } : b.name === 'neck' ? { ...b, y: 150 - k } : b));

  test('REACH-ORIGIN: a trunk whose origin sits far above the translated hip, with "reach": true, prints the distance and a WARN, and its JITTER shows the cost', () => {
    const on = originRun({ map: reachTrunk() });
    expect(on.origin).toEqual(['REACH-ORIGIN chain "trunk" bone "chest" (mid_hip → neck): its origin 75.00 units from the source joint mid_hip (bone "hip"\'s origin) at setup, up to 75.00 on the frames (frame 0, t=0.000s): 0.500 of the 150.00-unit segment']);
    expect(on.warn).toEqual(['WARN   REACH_ORIGIN: chain "trunk" bone "chest" starts 0.500 of the segment from mid_hip, past 0.20: re-aimed from there, it turns more than the pair (JITTER bone "chest"); "reach": false follows the measured angle']);
    expect(on.doc.reachOrigin).toEqual([{ chain: 'trunk', bone: 'chest', joints: ['mid_hip', 'neck'], anchor: 'hip', setup: 75, posed: { max: 75, frame: 0, t: 0 }, segment: 150, ofSegment: 0.5, warn: true, threshold: 0.2 }]);
    // The symptom: the chest's jitter, about 1 ÷ (1 − 0.5) = 2× its pair's with "reach", the pair's own without.
    expect(on.chest.ratio!).toBeGreaterThan(1.9);
    const off = originRun({ map: baseMap() });
    expect(off.chest.ratio!).toBeCloseTo(1, 2);
    expect(on.chest.pair).toBe(off.chest.pair!);
  }, SLOW);

  test('REACH-ORIGIN control: the same trunk with "reach": false prints no line and no WARN, and the report has no reachOrigin', () => {
    const off = originRun({ map: { ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, reach: false } : c)) } });
    expect(off.origin).toEqual([]);
    expect(off.warn).toEqual([]);
    expect('reachOrigin' in off.doc).toBe(false);
  }, SLOW);

  test('REACH-ORIGIN: below a turning pelvis the origin keeps its distance on the frames, and the WARN reads the same', () => {
    const run = originRun({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    expect(run.origin).toHaveLength(1);
    expect(run.origin[0]).toStartWith('REACH-ORIGIN chain "trunk" bone "chest" (mid_hip → mid_shoulder): its origin 75.00 units from the source joint mid_hip (bone "hip"\'s origin) at setup, up to 75.00 on the frames');
    expect(run.warn).toHaveLength(1);
    expect(run.doc.reachOrigin![0]!.posed.max).toBe(75);
  }, SLOW);

  // The threshold (0.2 of the segment, fixed before the case above was measured) against origins along the trunk:
  // the WARN fires strictly past it, and the jitter follows the lever 1 ÷ (1 − f).
  const sweep: Array<{ k: number; f: string; warn: boolean }> = [
    { k: 0, f: '0.000', warn: false },
    { k: 15, f: '0.100', warn: false },
    { k: 30, f: '0.200', warn: false },
    { k: 45, f: '0.300', warn: true },
  ];
  for (const sw of sweep) {
    test(`REACH-ORIGIN: an origin ${sw.k} units up a 150-unit trunk reads ${sw.f} of the segment, ${sw.warn ? 'past 0.20: WARN' : 'not past 0.20: no WARN'}`, () => {
      const run = originRun({ rig: { bones: chestAt(sw.k) }, map: reachTrunk() });
      expect(run.origin).toHaveLength(1);
      expect(run.origin[0]).toEndWith(`: ${sw.f} of the 150.00-unit segment`);
      expect(run.warn).toHaveLength(sw.warn ? 1 : 0);
      expect(run.doc.reachOrigin![0]!.warn).toBe(sw.warn);
      expect(Math.abs(run.chest.ratio! - 1 / (1 - Number(sw.f)))).toBeLessThan(0.05);
    }, SLOW);
  }
});
