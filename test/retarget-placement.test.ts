import {
  afterEach,
  describe,
  expect,
  test,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  join,
  poseRawAnimation,
  type RawBone,
  capShortSteps,
  holdShort,
  shortLine,
  clampArt,
  ROOT,
  CLI,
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
  type ChainSpec,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  dir,
  add,
  positions,
  type JointsDoc,
  poseDoc,
  type Ran,
  cli,
  type Case,
  setup,
  retarget,
  fails,
  linesOf,
  documentedReport,
  loadBuild,
  byName,
  worldAngle,
  motionOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('--raised-by-head (#62): a raised arm\'s wrist placed against the head, in eye distances', () => {
  /** The stick rig with a head and two eye points 12 units apart, 30 above the neck; its right shoulder 10 below the neck and 30 out; the arm 70 + 60. */
  const headBones = (b: BoneSpec[]): BoneSpec[] => [
    ...b,
    { name: 'head', parent: 'neck', x: 0, y: 20 },
    { name: 'eye_r', parent: 'head', x: -6, y: 10 },
    { name: 'eye_l', parent: 'head', x: 6, y: 10 },
  ];
  const RIG: RigOpts = { bones: headBones, extra: { sleeve_r0: { seg_up: { image: 'seg.png', x: 30, y: 0, rotation: -90 } } } };
  /** The rig's head centre and right shoulder at setup (the trunk and the head stand still in every pose below). */
  const RIG_CENTRE: Pt = [0, 480];
  const RIG_SHOULDER: Pt = [-30, 440];
  /**
   * The pose's proportions are not the rig's: its eyes are 12 px apart 35 px above the neck and its shoulder 20 px out
   * level with it (1.67, 2.92 eye distances from the shoulder to the head centre), where the rig's is (2.5, 3.33).
   * The right arm is raised on frames 4–11 (the set's key skeleton) and low elsewhere; the trunk stands still.
   */
  const ON = (i: number) => i >= 4 && i <= 11;
  const raisedMotion = (ru: (i: number) => number, rf: (i: number) => number): Motion => ({ ...BASE, trunk: () => 90, hip: () => [0, 0], ru: (i) => (ON(i) ? ru(i) : 30), rf: (i) => (ON(i) ? rf(i) : 50) });
  const RAISED = raisedMotion((i) => 110 + i, (i) => 70 - i);
  /** The eyes `half(i)` px either side of their midpoint (6 is the pose as positions() writes it). */
  const eyesApart = (half: (i: number) => number) => (i: number, j: JointsDoc): void => {
    const r = j.r_eye!.at as Pt;
    const l = j.l_eye!.at as Pt;
    const mid: Pt = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
    j.r_eye = { state: 'observed', at: [mid[0] - half(i), mid[1]], score: 0.9 };
    j.l_eye = { state: 'observed', at: [mid[0] + half(i), mid[1]], score: 0.9 };
  };
  /** The key skeleton: the arm at the given angles, at another scale and place than the pose's. */
  const keySkeleton = (ru: number, rf: number): Record<string, Pt> => {
    const sh: Pt = [1000, 1000];
    const el = add(sh, dir(ru, 300));
    return { r_shoulder: sh, r_elbow: el, r_wrist: add(el, dir(rf, 250)) };
  };
  const set = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'up', slots: { sleeve_r0: 'seg_up' }, chains: ['arm_r'], pose: keySkeleton(117.5, 62.5), drawn: { sleeve_r0: 100, sleeve_r1: 60 }, turn: { sleeve_r0: [-90, 90], sleeve_r1: [-90, 90] }, ...o });
  const headChain = (aim = 'eye_r>eye_l'): ChainSpec => ({ name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: [aim] });
  const mapOf = (o: { sets?: Array<Record<string, unknown>>; head?: ChainSpec | null } = {}): Record<string, unknown> => ({
    ...baseMap(),
    // The right elbow bends the other way from the stick rig's rest, as a V sign does: "free", as HQ's map states it.
    chains: [...baseChains().map((c) => (c.name === 'arm_r' ? { ...c, bend: 'free' } : c)), ...(o.head === null ? [] : [o.head ?? headChain()])],
    alternates: o.sets ?? [set()],
  });
  /** The reference's wrist − head centre on frame i, in `eye` px (picture y turned up). */
  const refOffset = (m: Motion, i: number, eye = 12): Pt => {
    const p = positions(m, i);
    return [(p.r_wrist![0] - (p.r_eye![0] + p.l_eye![0]) / 2) / eye, -(p.r_wrist![1] - (p.r_eye![1] + p.l_eye![1]) / 2) / eye];
  };
  const posedBones = (build: string, m: Motion) => poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: m.n - 1 }, () => m.dt)).map((p) => byName(p.bones));
  const tipOf = (b: Map<string, RawBone>): Pt => {
    const f = b.get('sleeve_r1')!;
    return [f.worldX + f.a * 60, f.worldY + f.c * 60];
  };
  /** The rig's wrist − head centre in its eye distances (12 units), posed by rig-c from the gated build. */
  const rigOffsets = (build: string, m: Motion): Pt[] =>
    posedBones(build, m).map((b) => {
      const er = b.get('eye_r')!;
      const el = b.get('eye_l')!;
      const w = tipOf(b);
      return [(w[0] - (er.worldX + el.worldX) / 2) / 12, (w[1] - (er.worldY + el.worldY) / 2) / 12];
    });
  /** Every frame of the span where the rig's wrist is more than `tol` eye distances off `want(i)`, in x or y. */
  const offBy = (build: string, m: Motion, tol: number, want: (i: number) => Pt = (i) => refOffset(m, i)): string[] => {
    const rig = rigOffsets(build, m);
    const out: string[] = [];
    for (let i = 0; i < m.n; i++) {
      if (!ON(i)) continue;
      const r = want(i);
      if (!(Math.abs(rig[i]![0] - r[0]) <= tol && Math.abs(rig[i]![1] - r[1]) <= tol)) out.push(`frame ${i}: rig (${rig[i]![0].toFixed(3)}, ${rig[i]![1].toFixed(3)}) want (${r[0].toFixed(3)}, ${r[1].toFixed(3)})`);
    }
    return out;
  };
  /** The pose's right arm angles that put its wrist at `w` (picture px from the neck), the elbow bent clockwise. */
  const armTo = (w: Pt): { ru: number; rf: number } => {
    const v: Pt = [w[0] + 20, -w[1]];
    const d = Math.hypot(v[0], v[1]);
    const th = Math.atan2(v[1], v[0]) * DEG;
    const al = Math.acos((60 * 60 + d * d - 50 * 50) / (2 * 60 * d)) * DEG;
    const ru = th + al;
    const e: Pt = [60 * Math.cos(ru * RAD), 60 * Math.sin(ru * RAD)];
    return { ru, rf: Math.atan2(v[1] - e[1], v[0] - e[0]) * DEG };
  };
  type ReportOut = { options: Record<string, unknown>; raised: Array<{ eyes: { rig: number; reference: number }; placed: Pt[]; worst: { before: Pt; after: Pt; placed: number }; short: Array<{ frames: [number, number]; how: string; shortfall: { max: number } }>; upperHeld: number[]; reach: { min: number; max: number; farthest: number } }> };
  const reportOf = (path: string): ReportOut => JSON.parse(readFileSync(path, 'utf8')) as ReportOut;
  const rotateKeys = (path: string): Map<string, string[]> => new Map(motionOf(path).animations.dance!.tracks.map((t) => [`${t.bone}.${t.property}`, t.keys.map((k) => JSON.stringify(k))]));
  const angleBetween = (a: Pt, b: Pt): number => Math.abs(wrap((Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0])) * DEG));

  /** The card's test for #62, against a given CLI: written, and the wrist within 0.05 eye distances of the reference's on every frame of the span. */
  function raisedTest(cliPath = CLI): { ran: Ran; off: string[]; c: Case } {
    const c = setup({ rig: RIG, map: mapOf(), pose: poseDoc(RAISED) });
    const ran = retarget(c, ['--raised-by-head', '--report', join(c.dir, 'report.json')], cliPath);
    return { ran, off: ran.status === 0 ? offBy(c.build, RAISED, 0.05) : [], c };
  }

  test('the wrist lands on the reference\'s offset from the head within 0.05 eye distances; every other key is the run without the flag\'s', () => {
    const { ran, off, c } = raisedTest();
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(off).toEqual([]);
    expect(linesOf(ran, 'SWITCH')[0]).toContain('frames 4–11');
    const line = linesOf(ran, 'RAISED');
    expect(line).toHaveLength(1);
    expect(line[0]).toStartWith('RAISED set "up" chain "arm_r" frames 4–11 (t=0.500–1.375s): the wrist placed against the head; eye distance (median) rig 12.00 units, reference 12.00 px;');
    expect(line[0]).toEndWith('the upper arm within its turn on every frame; every target in reach');
    expect(linesOf(ran, 'REACH')).toEqual([]);
    expect(linesOf(ran, 'ART-RANGE')).toEqual([]);
    const rep = reportOf(join(c.dir, 'report.json'));
    expect(rep.options.raisedByHead).toBe(true);
    expect(rep.raised).toHaveLength(1);
    expect(rep.raised[0]!.eyes).toEqual({ rig: 12, reference: 12 });
    expect(Math.max(...rep.raised[0]!.worst.after)).toBeLessThanOrEqual(0.05);
    expect(rep.raised[0]!.short).toEqual([]);
    // Control: the pose's own angles, on these proportions, miss by more than the bar (what the flag is for).
    const plain = setup({ rig: RIG, map: mapOf(), pose: poseDoc(RAISED) });
    expect(retarget(plain).status).toBe(0);
    expect(Math.max(...rep.raised[0]!.worst.before)).toBeGreaterThan(0.5);
    expect(offBy(plain.build, RAISED, 0.05).length).toBe(8);
    // Outside the span, and on every other bone, the keys are the run without the flag's, byte for byte.
    const a = rotateKeys(plain.out);
    const b = rotateKeys(c.out);
    expect([...b.keys()]).toEqual([...a.keys()]);
    for (const [track, keys] of a) {
      keys.forEach((k, i) => {
        const moved = (track === 'sleeve_r0.rotate' || track === 'sleeve_r1.rotate') && ON(i);
        if (!moved) expect(`${track} ${i} ${b.get(track)![i]}`).toBe(`${track} ${i} ${k}`);
      });
    }
  }, SLOW);

  test('mutant: a solve that keeps the pose\'s angles fails the 0.05 bar', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-placement.ts');
      const from = '          t0[i] = a0;\n          t1[i] = a1;\n';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, ''));
      const { ran, off } = raisedTest(join(d, 'cli.ts'));
      expect(ran.status).toBe(0);
      expect(off.length).toBe(8);
      console.log(`  mutant "the solve keeps the pose's angles": exit ${ran.status}, ${off.length} frame(s) off, first: ${off[0]}`);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('the eye distance is each side\'s median over the span: two frames with the eyes half as far apart move nothing', () => {
    // Frames 5 and 6 read the eyes 6 px apart; read per frame, the wrist there would be twice as many eye distances out (past the arm).
    const narrow = (i: number) => (i === 5 || i === 6 ? 3 : 6);
    const c = setup({ rig: RIG, map: mapOf(), pose: poseDoc(RAISED, eyesApart(narrow)) });
    const r = retarget(c, ['--raised-by-head']);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'RAISED')[0]).toContain('eye distance (median) rig 12.00 units, reference 12.00 px;');
    expect(linesOf(r, 'REACH')).toEqual([]);
    expect(offBy(c.build, RAISED, 0.05)).toEqual([]);
  }, SLOW);

  test('too far: the wrist at the reach limit on the ray from the head centre toward the target; REACH, not ART-RANGE', () => {
    // Eyes 6 px apart in the pose: the same wrist is twice as many eye distances from the head, past the rig's 130 units of arm.
    const c = setup({ rig: RIG, map: mapOf(), pose: poseDoc(RAISED, eyesApart(() => 3)) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--raised-by-head', '--report', report]);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'RAISED')[0]).toContain('reference 6.00 px');
    expect(linesOf(r, 'RAISED')[0]).toEndWith('out of reach on 8 frame(s) (REACH)');
    const reach = linesOf(r, 'REACH');
    expect(reach).toHaveLength(1);
    expect(reach[0]).toMatch(/^REACH {2}set "up" chain "arm_r": the target out of the arm's reach from the shoulder — frames 4–11 \(t=0\.500–1\.375s\) farther than l0 \+ l1 = 130\.0: up to [0-9.]+ eye distances short \(median [0-9.]+\); the wrist placed at the reach limit along the head-relative direction/);
    expect(reach[0]).toEndWith('Not ART-RANGE: the rig\'s proportions, not the art\'s range, were the limit');
    expect(linesOf(r, 'ART-RANGE')).toEqual([]);
    const rep = reportOf(report);
    expect(rep.raised[0]!.short).toHaveLength(1);
    expect(rep.raised[0]!.short[0]!.how).toBe('far');
    expect(rep.raised[0]!.short[0]!.shortfall.max).toBeGreaterThan(0);
    const rig = rigOffsets(c.build, RAISED);
    const bones = posedBones(c.build, RAISED);
    for (let i = 4; i <= 11; i++) {
      const ref = refOffset(RAISED, i, 6);
      // On the ray: the reference's direction from the head centre; at the limit: the arm straight, its tip l0 + l1 from the shoulder.
      expect(angleBetween(rig[i]!, ref)).toBeLessThanOrEqual(0.01);
      expect(Math.hypot(rig[i]![0], rig[i]![1])).toBeLessThan(Math.hypot(ref[0], ref[1]));
      const w = tipOf(bones[i]!);
      expect(Math.abs(Math.hypot(w[0] - RIG_SHOULDER[0], w[1] - RIG_SHOULDER[1]) - 130)).toBeLessThanOrEqual(ORIGIN_TOL);
    }
  }, SLOW);

  test('too near: the wrist at the inner limit |l0 − l1| on the ray from the head centre; REACH says so', () => {
    // The reference's wrist sits where, on the rig, it is 6 units above the shoulder: inside the 10 units a 70 + 60 arm cannot fold to.
    const want: Pt = [RIG_SHOULDER[0] - RIG_CENTRE[0], RIG_SHOULDER[1] + 6 - RIG_CENTRE[1]];
    // In the pose (eyes 12 px, centre 35 px above the neck), that offset is this wrist, from the neck, picture y down.
    // The set has no turn: a fully folded forearm is far from any drawn angle, and this test is about the reach.
    const a = armTo([want[0], -35 - want[1]]);
    const m = raisedMotion(() => a.ru, () => a.rf);
    const c = setup({ rig: RIG, map: mapOf({ sets: [set({ pose: keySkeleton(a.ru, a.rf), turn: {} })] }), pose: poseDoc(m) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--raised-by-head', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SWITCH')[0]).toContain('frames 4–11');
    expect(linesOf(r, 'REACH')[0]).toContain('frames 4–11 (t=0.500–1.375s) nearer than |l0 − l1| = 10.0: up to');
    expect(linesOf(r, 'ART-RANGE')).toEqual([]);
    expect(reportOf(report).raised[0]!.short.map((x) => x.how)).toEqual(['near']);
    const rig = rigOffsets(c.build, m);
    const bones = posedBones(c.build, m);
    for (let i = 4; i <= 11; i++) {
      expect(angleBetween(rig[i]!, [want[0] / 12, want[1] / 12])).toBeLessThanOrEqual(0.01);
      const w = tipOf(bones[i]!);
      expect(Math.abs(Math.hypot(w[0] - RIG_SHOULDER[0], w[1] - RIG_SHOULDER[1]) - 10)).toBeLessThanOrEqual(ORIGIN_TOL);
    }
  }, SLOW);

  test('turn holds the upper arm and the re-aimed forearm leaves the wrist short: ART-RANGE on the upper arm with the shortfall in eye distances', () => {
    const c = setup({ rig: RIG, map: mapOf({ sets: [set({ drawn: { sleeve_r0: 70, sleeve_r1: 30 }, turn: { sleeve_r0: [-5, 5], sleeve_r1: [-90, 90] } })] }), pose: poseDoc(RAISED) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--raised-by-head', '--report', report]);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'RAISED')[0]).toContain('the upper arm held by the set\'s turn on 8 frame(s) (4–11), the forearm re-aimed');
    expect(reportOf(report).raised[0]!.upperHeld).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    const art = linesOf(r, 'ART-RANGE');
    expect(art).toHaveLength(1);
    expect(art[0]).toMatch(/^ART-RANGE set "up" chain "arm_r" bone "sleeve_r0" held at its turn \(range \[-5, 5\]\) frames 4–11 \(t=0\.500–1\.375s\): 1\.000s the re-aimed forearm leaves the wrist up to [0-9.]+ eye distances short of its placed point \(the upper arm asked \+[0-9.]+° from drawn, [0-9.]+° past\) — demand for another drawing of the set$/);
    const entry = (JSON.parse(readFileSync(report, 'utf8')) as { artRange: Array<{ bone: string; shortfall?: number; clamped: boolean }> }).artRange;
    expect(entry).toHaveLength(1);
    expect(entry[0]!.bone).toBe('sleeve_r0');
    expect(entry[0]!.clamped).toBe(true);
    const bones = posedBones(c.build, RAISED);
    let worst = 0;
    for (let i = 4; i <= 11; i++) {
      const b = bones[i]!;
      // The upper arm at its limit.
      expect(Math.abs(Math.abs(wrap(worldAngle(b, 'sleeve_r0') - 70)) - 5)).toBeLessThanOrEqual(ANGLE_TOL);
      // The forearm pointing from the elbow at the target (in reach here: head centre + the reference's offset × 12).
      const ref = refOffset(RAISED, i);
      const target: Pt = [RIG_CENTRE[0] + ref[0] * 12, RIG_CENTRE[1] + ref[1] * 12];
      const e = b.get('sleeve_r1')!;
      const toTarget = Math.atan2(target[1] - e.worldY, target[0] - e.worldX) * DEG;
      expect(Math.abs(wrap(worldAngle(b, 'sleeve_r1') - toTarget))).toBeLessThanOrEqual(ANGLE_TOL);
      // ... and still short of it: the shortfall, read on rig-c's poser.
      const w = tipOf(b);
      worst = Math.max(worst, Math.hypot(w[0] - target[0], w[1] - target[1]) / 12);
    }
    expect(worst).toBeGreaterThan(0.01);
    expect(Math.abs(entry[0]!.shortfall! - worst)).toBeLessThanOrEqual(0.001);
  }, SLOW);

  test('control: turn holds the upper arm where the re-aimed forearm still reaches (the other elbow of the two-bone solve) — no ART-RANGE', () => {
    // A still arm, so the target is one point; the turn admits exactly the mirror elbow, which reaches it too.
    const m = raisedMotion(() => 115, () => 65);
    const ref = refOffset(m, 4);
    const target: Pt = [RIG_CENTRE[0] + ref[0] * 12, RIG_CENTRE[1] + ref[1] * 12];
    const d = Math.hypot(target[0] - RIG_SHOULDER[0], target[1] - RIG_SHOULDER[1]);
    const theta = Math.atan2(target[1] - RIG_SHOULDER[1], target[0] - RIG_SHOULDER[0]) * DEG;
    const alpha = Math.acos((70 * 70 + d * d - 60 * 60) / (2 * 70 * d)) * DEG;
    // The pose bends clockwise, so the solve's own elbow is at θ + α; the mirror at θ − α.
    const mirror = wrap(theta - alpha - 100);
    const c = setup({ rig: RIG, map: mapOf({ sets: [set({ pose: keySkeleton(115, 65), drawn: { sleeve_r0: 100, sleeve_r1: 60 }, turn: { sleeve_r0: [mirror, mirror], sleeve_r1: [-180, 180] } })] }), pose: poseDoc(m) });
    const r = retarget(c, ['--raised-by-head']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'RAISED')[0]).toContain('the upper arm held by the set\'s turn on 8 frame(s) (4–11), the forearm re-aimed');
    expect(linesOf(r, 'ART-RANGE')).toEqual([]);
    expect(offBy(c.build, m, 0.01)).toEqual([]);
  }, SLOW);

  test('a forearm past its own turn after the re-aim: ART-RANGE on the forearm, held there; the upper arm only as a held arm leaving the wrist short', () => {
    const c = setup({ rig: RIG, map: mapOf({ sets: [set({ drawn: { sleeve_r0: 70, sleeve_r1: 30 }, turn: { sleeve_r0: [-5, 5], sleeve_r1: [-5, 5] } })] }), pose: poseDoc(RAISED) });
    const r = retarget(c, ['--raised-by-head']);
    expect(r.status).toBe(0);
    const art = linesOf(r, 'ART-RANGE');
    // The forearm past its own turn, held there; the upper arm appears only as a held arm leaving the wrist short.
    expect(art.some((l) => l.startsWith('ART-RANGE set "up" chain "arm_r" bone "sleeve_r1" turned') && l.includes('held at the limit'))).toBe(true);
    expect(art.every((l) => l.startsWith('ART-RANGE set "up" chain "arm_r" bone "sleeve_r1" turned') || (l.startsWith('ART-RANGE set "up" chain "arm_r" bone "sleeve_r0" held at its turn') && l.includes('eye distances short of its placed point')))).toBe(true);
    const bones = posedBones(c.build, RAISED);
    const out: string[] = [];
    for (let i = 4; i <= 11; i++) {
      for (const [bone, drawn] of [['sleeve_r0', 70], ['sleeve_r1', 30]] as const) {
        const turn = wrap(worldAngle(bones[i]!, bone) - drawn);
        if (Math.abs(turn) > 5 + ANGLE_TOL) out.push(`${bone} frame ${i}: ${turn.toFixed(3)}° from drawn`);
      }
    }
    expect(out).toEqual([]);
  }, SLOW);

  test('RAISED_HEAD: the flag is refused without a head chain, and with one not aimed "a>b"; nothing written', () => {
    for (const [head, says] of [[null, 'no chain of the map carries the eye line'], [headChain('x'), 'chain "head" carries r_eye → l_eye on bone "head", and aims it "x"']] as const) {
      const c = setup({ rig: RIG, map: mapOf({ head }), pose: poseDoc(RAISED) });
      const r = retarget(c, ['--raised-by-head']);
      expect(r.status).toBe(1);
      expect(fails(r)).toHaveLength(1);
      expect(fails(r)[0]).toStartWith('FAIL  RAISED_HEAD: --raised-by-head places a raised arm\'s wrist against the head in eye distances');
      expect(fails(r)[0]).toContain(says);
      expect(existsSync(c.out)).toBe(false);
      // Control: the same map without the flag runs.
      expect(retarget(c).status).toBe(0);
    }
  }, SLOW);

  test('a map whose sets draw no arm raised: the flag writes the same bytes as without it', () => {
    const low = set({ drawn: { sleeve_r0: 30, sleeve_r1: 60 } });
    const a = setup({ rig: RIG, map: mapOf({ sets: [low] }), pose: poseDoc(RAISED) });
    expect(retarget(a).status).toBe(0);
    const first = readFileSync(a.out);
    rmSync(a.out);
    const r = retarget(a, ['--raised-by-head']);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SWITCH')[0]).toContain('frames 4–11');
    expect(linesOf(r, 'RAISED')).toEqual(['RAISED none — no set drawing an arm within 30° of straight up showed; no key moved']);
    expect(readFileSync(a.out).equals(first)).toBe(true);
  }, SLOW);
});

describe('"place": "by-hip" (#93): a hand that meets the body placed by its offset from the hip, in hip widths', () => {
  /**
   * The stick rig's hips are its legs' roots, 30 units apart at (∓15, 300): the mid-hip (0, 300), its right
   * shoulder at (−30, 440), the arm 70 + 60. The pose's hips are 30 px apart too, but its trunk is 100 px against
   * the rig's 150 and its arm 60 + 50: the pose's angles put the rig's hand far from where the reference's is
   * against the hip. The right wrist meets the body on frames 4–11 (the set's key skeleton) and is up elsewhere.
   */
  const RIG: RigOpts = { extra: { sleeve_r0: { seg_low: { image: 'seg.png', x: 30, y: 0, rotation: -90 } } } };
  const ON = (i: number) => i >= 4 && i <= 11;
  const RIG_SHOULDER: Pt = [-30, 440];
  /** The pose's right shoulder, and its mid-hip, picture px (the trunk stands still at 90°, the hip does not travel). */
  const SHOULDER: Pt = [180, 300];
  const MID: Pt = [200, 400];
  /** The pose's right arm angles that put its wrist at mid-hip + w (px, y up), the elbow out to the side. */
  const armTo = (w: Pt): { ru: number; rf: number } => {
    const v: Pt = [MID[0] + w[0] - SHOULDER[0], SHOULDER[1] - (MID[1] - w[1])];
    const d = Math.hypot(v[0], v[1]);
    const th = Math.atan2(v[1], v[0]) * DEG;
    const al = Math.acos((60 * 60 + d * d - 50 * 50) / (2 * 60 * d)) * DEG;
    const ru = th - al;
    const e: Pt = [60 * Math.cos(ru * RAD), 60 * Math.sin(ru * RAD)];
    return { ru, rf: Math.atan2(v[1] - e[1], v[0] - e[0]) * DEG };
  };
  /** The wrist at mid-hip + w(i) on the span, raised (30°, 50°) elsewhere. */
  const handMotion = (w: (i: number) => Pt): Motion => ({ ...BASE, trunk: () => 90, hip: () => [0, 0], ru: (i) => (ON(i) ? armTo(w(i)).ru : 30), rf: (i) => (ON(i) ? armTo(w(i)).rf : 50) });
  /** In front of the hips: (−0.6, 0.6) hip widths on frame 8, drifting. */
  const CLASP = handMotion((i) => [-18 + (i - 8) * 0.8, 18 - (i - 8) * 0.4]);
  /** The set's key skeleton: frame 8 of the motion at twice the scale, elsewhere; the hips are in it. */
  const keySkeleton = (m: Motion): Record<string, Pt> => {
    const p = positions(m, 8);
    const at = (q: Pt): Pt => [1000 + 2 * (q[0] - 200), 1000 + 2 * (q[1] - 400)];
    return Object.fromEntries(['r_shoulder', 'r_elbow', 'r_wrist', 'r_hip', 'l_hip'].map((j) => [j, at(p[j]!)]));
  };
  const set = (m: Motion, o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'clasp', slots: { sleeve_r0: 'seg_low' }, chains: ['arm_r'], pose: keySkeleton(m), place: 'by-hip', ...o });
  const mapOf = (sets: Array<Record<string, unknown>>, chains: ChainSpec[] = baseChains()): Record<string, unknown> => ({ ...baseMap(), chains, alternates: sets });
  /** The reference's wrist − mid-hip on frame i, in `width` px (picture y turned up). */
  const refOffset = (m: Motion, i: number, width = 30): Pt => {
    const p = positions(m, i);
    return [(p.r_wrist![0] - (p.r_hip![0] + p.l_hip![0]) / 2) / width, -(p.r_wrist![1] - (p.r_hip![1] + p.l_hip![1]) / 2) / width];
  };
  const posedBones = (build: string, m: Motion) => poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: m.n - 1 }, () => m.dt)).map((p) => byName(p.bones));
  const tipOf = (b: Map<string, RawBone>): Pt => {
    const f = b.get('sleeve_r1')!;
    return [f.worldX + f.a * 60, f.worldY + f.c * 60];
  };
  /** The rig's wrist − mid-hip (the legs' roots) in its hip widths (30 units), posed by rig-c from the gated build. */
  const rigOffsets = (build: string, m: Motion): Pt[] =>
    posedBones(build, m).map((b) => {
      const r = b.get('leg_r0')!;
      const l = b.get('leg_l0')!;
      const w = tipOf(b);
      return [(w[0] - (r.worldX + l.worldX) / 2) / 30, (w[1] - (r.worldY + l.worldY) / 2) / 30];
    });
  /** Every frame of the span where the rig's wrist is more than `tol` hip widths from the reference's offset, or on the other side of the mid-hip. */
  const offBy = (build: string, m: Motion, tol: number): string[] => {
    const rig = rigOffsets(build, m);
    const out: string[] = [];
    for (let i = 0; i < m.n; i++) {
      if (!ON(i)) continue;
      const r = refOffset(m, i);
      const g = rig[i]!;
      if (!(Math.hypot(g[0] - r[0], g[1] - r[1]) <= tol) || Math.sign(g[0]) !== Math.sign(r[0])) out.push(`frame ${i}: rig (${g[0].toFixed(3)}, ${g[1].toFixed(3)}) want (${r[0].toFixed(3)}, ${r[1].toFixed(3)})`);
    }
    return out;
  };
  type ReportOut = { raised: unknown[]; byHip: Array<{ set: string; chain: string; hips: { rig: number; reference: number }; worst: { before: Pt; after: Pt; placed: number }; short: Array<{ frames: [number, number]; how: string; shortfall: { max: number } }>; upperHeld: number[] }>; artRange: Array<{ bone: string; shortfall?: number; anchor?: string }> };
  const reportOf = (path: string): ReportOut => JSON.parse(readFileSync(path, 'utf8')) as ReportOut;
  const tracksOf = (path: string): Map<string, string[]> => new Map(motionOf(path).animations.dance!.tracks.map((t) => [`${t.bone}.${t.property}`, t.keys.map((k) => JSON.stringify(k))]));

  /** The card's synthetic bar, against a given CLI: written, and the wrist within 0.05 hip widths of the reference's offset on every frame of the span. */
  function byHipTest(cliPath = CLI): { ran: Ran; off: string[]; c: Case } {
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)]), pose: poseDoc(CLASP) });
    const ran = retarget(c, ['--report', join(c.dir, 'report.json')], cliPath);
    return { ran, off: ran.status === 0 ? offBy(c.build, CLASP, 0.05) : [], c };
  }

  test('the wrist lands on the reference\'s offset from the mid-hip within 0.05 hip widths; every key outside the span is the run without "place"\'s', () => {
    const { ran, off, c } = byHipTest();
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(off).toEqual([]);
    expect(linesOf(ran, 'SWITCH')[0]).toContain('frames 4–11');
    const line = linesOf(ran, 'BY-HIP');
    expect(line).toHaveLength(1);
    expect(line[0]).toStartWith('BY-HIP set "clasp" chain "arm_r" frames 4–11 (t=0.500–1.375s): the wrist placed against the hip; hip width (median) rig 30.00 units, reference 30.00 px; wrist − mid-hip in hip widths (x right, y up),');
    expect(line[0]).toEndWith('the upper arm within its turn on every frame; every target in reach');
    expect(linesOf(ran, 'RAISED')).toEqual([]);
    expect(linesOf(ran, 'REACH')).toEqual([]);
    expect(linesOf(ran, 'ART-RANGE')).toEqual([]);
    const rep = reportOf(join(c.dir, 'report.json'));
    expect(rep.raised).toEqual([]);
    expect(rep.byHip).toHaveLength(1);
    // The other direction of #84's control: with `place` declared, the report carries every documented key, `byHip` included.
    const doc = documentedReport();
    expect(doc.conditional).toEqual(['byHip']);
    expect(Object.keys(rep).sort()).toEqual(doc.all);
    expect(rep.byHip[0]!.hips).toEqual({ rig: 30, reference: 30 });
    expect(Math.max(...rep.byHip[0]!.worst.after)).toBeLessThanOrEqual(0.05);
    // Control: the same set without "place" — the pose's angles, on these proportions, miss by more than the bar on every frame.
    const plain = setup({ rig: RIG, map: mapOf([set(CLASP, { place: undefined })]), pose: poseDoc(CLASP) });
    const pr = retarget(plain, ['--report', join(plain.dir, 'report.json')]);
    expect(pr.status).toBe(0);
    // ... and its report has no `byHip` key, and is otherwise the documented set.
    const plainRep = JSON.parse(readFileSync(join(plain.dir, 'report.json'), 'utf8')) as Record<string, unknown>;
    expect('byHip' in plainRep).toBe(false);
    expect(Object.keys(plainRep).sort()).toEqual(doc.all.filter((k) => k !== 'byHip'));
    expect(linesOf(pr, 'BY-HIP')).toEqual([]);
    expect(Math.max(...rep.byHip[0]!.worst.before)).toBeGreaterThan(0.5);
    expect(offBy(plain.build, CLASP, 0.05).length).toBe(8);
    // Outside the span, and on every other track, the keys are the run without "place"'s, byte for byte.
    const a = tracksOf(plain.out);
    const b = tracksOf(c.out);
    expect([...b.keys()]).toEqual([...a.keys()]);
    let moved = 0;
    for (const [track, keys] of a) {
      keys.forEach((k, i) => {
        if ((track === 'sleeve_r0.rotate' || track === 'sleeve_r1.rotate') && ON(i)) moved += b.get(track)![i] === k ? 0 : 1;
        else expect(`${track} ${i} ${b.get(track)![i]}`).toBe(`${track} ${i} ${k}`);
      });
    }
    expect(moved).toBe(16);
  }, SLOW);

  test('mutant: a solve that keeps the pose\'s angles fails the 0.05 bar', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-placement.ts');
      const from = '          t0[i] = a0;\n          t1[i] = a1;\n';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, ''));
      const { ran, off } = byHipTest(join(d, 'cli.ts'));
      expect(ran.status).toBe(0);
      expect(off.length).toBe(8);
      console.log(`  mutant "the by-hip solve keeps the pose's angles": exit ${ran.status}, ${off.length} frame(s) off, first: ${off[0]}`);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('mutant: the offset measured in the reference\'s px scaled by the figure, not in hip widths, fails the 0.05 bar', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-placement.ts');
      // The target off the mid-hip by the reference's px times the figure scale (the trunk's, 1.5), as the pose's angles would put it.
      const from = 'const target: Pt = [h.centre[0] + ref[0] * rigEye, h.centre[1] + ref[1] * rigEye];';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const target: Pt = [h.centre[0] + ref[0] * refEye * (input.scale?.factor ?? 1), h.centre[1] + ref[1] * refEye * (input.scale?.factor ?? 1)];'));
      const { ran, off } = byHipTest(join(d, 'cli.ts'));
      expect(ran.status).toBe(0);
      expect(off.length).toBe(8);
      console.log(`  mutant "the offset in figure-scaled px, not hip widths": exit ${ran.status}, ${off.length} frame(s) off, first: ${off[0]}`);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('the hips may be a pelvis chain\'s "a>b" points: the same placement', () => {
    const pelvis: ChainSpec = { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] };
    const a = setup({ rig: RIG, map: mapOf([set(CLASP)]), pose: poseDoc(CLASP) });
    const b = setup({ rig: RIG, map: mapOf([set(CLASP)], [...baseChains(), pelvis]), pose: poseDoc(CLASP) });
    const ra = retarget(a);
    const rb = retarget(b);
    expect(rb.stderr).toBe('');
    expect(rb.status).toBe(0);
    expect(linesOf(rb, 'BY-HIP')).toEqual(linesOf(ra, 'BY-HIP'));
    expect(offBy(b.build, CLASP, 0.05)).toEqual([]);
  }, SLOW);

  test('out of reach below the shoulder: the ray from the mid-hip points away from the arm, so the wrist goes to the reach\'s point nearest the target; REACH in hip widths, not ART-RANGE', () => {
    // Just above the hips' line: on the rig, about 146 units from the shoulder, past its 130 units of arm. The ray
    // from the mid-hip through that target runs down and away from the shoulder and never enters the reach
    // ("missed"), the case #62's head-relative rule keeps for last; here it is the usual one.
    const m = handMotion((i) => [-10 + (i - 8) * 0.5, -5]);
    const c = setup({ rig: RIG, map: mapOf([set(m)]), pose: poseDoc(m) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'BY-HIP')[0]).toEndWith('out of reach on 8 frame(s) (REACH)');
    const reach = linesOf(r, 'REACH');
    expect(reach).toHaveLength(1);
    expect(reach[0]).toMatch(/^REACH {2}set "clasp" chain "arm_r": the target out of the arm's reach from the shoulder — frames 4–11 \(t=0\.500–1\.375s\) out of reach, and the ray from the mid-hip never enters the reach; placed at the reach's point nearest it: up to [0-9.]+ hip widths short \(median [0-9.]+\); the wrist placed at the reach limit along the hip-relative direction/);
    expect(linesOf(r, 'ART-RANGE')).toEqual([]);
    const rep = reportOf(report);
    expect(rep.byHip[0]!.short.map((s) => s.how)).toEqual(['missed']);
    const bones = posedBones(c.build, m);
    for (let i = 4; i <= 11; i++) {
      const ref = refOffset(m, i);
      // The target: the rig's mid-hip (0, 300) + the reference's offset × 30. The wrist on the line from the shoulder to it, the arm straight.
      const target: Pt = [ref[0] * 30, 300 + ref[1] * 30];
      const w = tipOf(bones[i]!);
      const toTarget = Math.atan2(target[1] - RIG_SHOULDER[1], target[0] - RIG_SHOULDER[0]);
      expect(Math.abs(wrap((Math.atan2(w[1] - RIG_SHOULDER[1], w[0] - RIG_SHOULDER[0]) - toTarget) * DEG))).toBeLessThanOrEqual(0.01);
      expect(Math.abs(Math.hypot(w[0] - RIG_SHOULDER[0], w[1] - RIG_SHOULDER[1]) - 130)).toBeLessThanOrEqual(ORIGIN_TOL);
    }
    // Control: the in-reach clasp prints no REACH (the first test).
  }, SLOW);

  test('turn holds the upper arm and the re-aimed forearm leaves the wrist short: ART-RANGE on the upper arm, in hip widths', () => {
    const c = setup({ rig: RIG, map: mapOf([set(CLASP, { drawn: { sleeve_r0: -160, sleeve_r1: -40 }, turn: { sleeve_r0: [-5, 5], sleeve_r1: [-90, 90] } })]), pose: poseDoc(CLASP) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'BY-HIP')[0]).toContain('the upper arm held by the set\'s turn on 8 frame(s) (4–11), the forearm re-aimed');
    const art = linesOf(r, 'ART-RANGE');
    expect(art).toHaveLength(1);
    expect(art[0]).toMatch(/^ART-RANGE set "clasp" chain "arm_r" bone "sleeve_r0" held at its turn \(range \[-5, 5\]\) frames 4–11 \(t=0\.500–1\.375s\): 1\.000s the re-aimed forearm leaves the wrist up to [0-9.]+ hip widths short of its placed point/);
    const entry = reportOf(report).artRange;
    expect(entry).toHaveLength(1);
    expect(entry[0]!.anchor).toBe('hip');
    // Control: a turn wide enough holds nothing, and no ART-RANGE.
    const wide = setup({ rig: RIG, map: mapOf([set(CLASP, { drawn: { sleeve_r0: -160, sleeve_r1: -40 }, turn: { sleeve_r0: [-90, 90], sleeve_r1: [-90, 90] } })]), pose: poseDoc(CLASP) });
    const rw = retarget(wide);
    expect(rw.status).toBe(0);
    expect(linesOf(rw, 'ART-RANGE')).toEqual([]);
    expect(offBy(wide.build, CLASP, 0.05)).toEqual([]);
  }, SLOW);

  test('a "by-hip" set that never shows: BY-HIP none, and the same bytes as without "place"', () => {
    // Its key skeleton is the clasp's, but the arm never leaves the raised pose.
    const still: Motion = { ...BASE, trunk: () => 90, hip: () => [0, 0], ru: () => 30, rf: () => 50 };
    const a = setup({ rig: RIG, map: mapOf([set(CLASP, { place: undefined })]), pose: poseDoc(still) });
    expect(retarget(a).status).toBe(0);
    const first = readFileSync(a.out);
    rmSync(a.out);
    writeFileSync(a.map, JSON.stringify(mapOf([set(CLASP)]), null, 2));
    const r = retarget(a);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'BY-HIP')).toEqual(['BY-HIP none — no set with "place": "by-hip" showed; no key moved']);
    expect(readFileSync(a.out).equals(first)).toBe(true);
  }, SLOW);

  test('MAP_ALT_PLACE: a placement other than "by-hip", a key skeleton without a hip or the wrist, hips that meet, or no wrist within one hip width — refused by name', () => {
    const without = (...js: string[]): Record<string, Pt> => {
      const k = keySkeleton(CLASP);
      for (const j of js) delete k[j];
      return k;
    };
    const far = keySkeleton(CLASP);
    far.r_wrist = [far.r_hip![0] - 80, far.r_hip![1]];
    const met = keySkeleton(CLASP);
    met.l_hip = [met.r_hip![0], met.r_hip![1]];
    for (const [o, says] of [
      [{ place: 'by-head' }, '"place" is "by-head"; the one placement a set may ask for is "by-hip"'],
      [{ pose: without('l_hip') }, 'its "pose" has no "l_hip"'],
      [{ pose: without('r_hip') }, 'its "pose" has no "r_hip"'],
      [{ pose: without('r_hip', 'l_hip') }, 'its "pose" has no "r_hip" or "l_hip"'],
      [{ pose: without('r_wrist') }, 'its "pose" has no "r_wrist", the wrist of chain "arm_r"'],
      [{ pose: met }, 'its "pose" puts r_hip and l_hip at the same point'],
      [{ pose: far }, 'its "pose" puts no wrist within one hip width of the mid-hip (chain "arm_r" r_wrist '],
    ] as const) {
      const c = setup({ rig: RIG, map: mapOf([set(CLASP, o)]), pose: poseDoc(CLASP) });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r).some((l) => l.includes('MAP_ALT_PLACE') && l.includes('set "clasp"') && l.includes(says))).toBe(true);
      expect(existsSync(c.out)).toBe(false);
      // Control: the same key skeleton without "place" — a hip missing is no refusal there (the chains do not use it).
      if ('pose' in o && !says.includes('r_wrist')) {
        writeFileSync(c.map, JSON.stringify(mapOf([set(CLASP, { ...o, place: undefined })]), null, 2));
        expect(retarget(c).status).toBe(0);
      }
    }
    // Control: the clasp's own key skeleton is read.
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)]), pose: poseDoc(CLASP) });
    expect(retarget(c).status).toBe(0);
  }, SLOW);

  test('PLACE_HIP: a map with neither a hip line aimed "a>b" nor two chains from the hips is refused; nothing written', () => {
    const noLegs = baseChains().filter((c) => !c.name.startsWith('leg'));
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)], noLegs), pose: poseDoc(CLASP) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r)).toHaveLength(1);
    expect(fails(r)[0]).toStartWith('FAIL  PLACE_HIP: "place": "by-hip" places a wrist against the hip in hip widths');
    expect(fails(r)[0]).toEndWith('the map has neither (no chain starts at r_hip or l_hip)');
    expect(existsSync(c.out)).toBe(false);
    // Control: the same map without "place" runs.
    writeFileSync(c.map, JSON.stringify(mapOf([set(CLASP, { place: undefined })], noLegs), null, 2));
    expect(retarget(c).status).toBe(0);
  }, SLOW);

  test('PLACE_HIPS: a reference whose hips meet over the span (no unit) is refused', () => {
    const together = (i: number, j: JointsDoc): void => {
      if (!ON(i)) return;
      const r = j.r_hip!.at as Pt;
      const l = j.l_hip!.at as Pt;
      const mid: Pt = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
      j.r_hip = { state: 'observed', at: mid, score: 0.9 };
      j.l_hip = { state: 'observed', at: [mid[0], mid[1]], score: 0.9 };
    };
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)], baseChains().map((x) => (x.name.startsWith('leg') ? { ...x, bend: 'free' } : x))), pose: poseDoc(CLASP, together) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.startsWith('FAIL  PLACE_HIPS: "place": "by-hip": set "clasp" places chain "arm_r"\'s wrist against the hip: over frames 4–11 the median hip width is 0px in the reference (r_hip, l_hip)'))).toBe(true);
    expect(existsSync(c.out)).toBe(false);
  }, SLOW);

  test('PLACE_CHAIN: a placed chain the two-bone solve cannot turn is refused', () => {
    const chains = baseChains().map((x) => (x.name === 'arm_r' ? { ...x, aim: ['x', 'sleeve_r1>sleeve_r1:tip'] } : x));
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)], chains), pose: poseDoc(CLASP) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.startsWith('FAIL  PLACE_CHAIN: "place": "by-hip": set "clasp" places chain "arm_r"\'s wrist against the hip, and it aims ["x","sleeve_r1>sleeve_r1:tip"]'))).toBe(true);
    // Control: without "place" the same aims run.
    writeFileSync(c.map, JSON.stringify(mapOf([set(CLASP, { place: undefined })], chains), null, 2));
    expect(retarget(c).status).toBe(0);
  }, SLOW);

  test('PLACE_BOTH: with --raised-by-head, a chain drawn raised that "by-hip" also places is refused', () => {
    const head = (b: BoneSpec[]): BoneSpec[] => [...b, { name: 'head', parent: 'neck', x: 0, y: 20 }, { name: 'eye_r', parent: 'head', x: -6, y: 10 }, { name: 'eye_l', parent: 'head', x: 6, y: 10 }];
    const rig: RigOpts = { ...RIG, bones: head };
    const chains = [...baseChains(), { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] }];
    const c = setup({ rig, map: mapOf([set(CLASP, { drawn: { sleeve_r0: 100 } })], chains), pose: poseDoc(CLASP) });
    const r = retarget(c, ['--raised-by-head']);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.startsWith('FAIL  PLACE_BOTH: set "clasp" chain "arm_r": --raised-by-head places its wrist against the head'))).toBe(true);
    expect(existsSync(c.out)).toBe(false);
    // Control: without the flag, "by-hip" alone places it.
    const ok = retarget(c);
    expect(ok.status).toBe(0);
    expect(linesOf(ok, 'BY-HIP')).toHaveLength(1);
  }, SLOW);
});

describe('#110: clampArt eases at set edges, and capShortSteps caps foreshortened steps', () => {
  test('clampArt eases in and out at set edges so the boundary step stays within 3° of the picture step, while interior and outside frames are unchanged', () => {
    const n = 28;
    // Reference sits at -55 outside [4, 23] and -50 inside [4, 23] (+5° picture step in, -5° picture step out).
    // Set "lift" has drawn -80 and turn [-10, 10], so the clamped angle inside is -70 (20° off the reference, eased over 6 frames).
    const asked = Array.from({ length: n }, (_, i) => (i >= 4 && i <= 23 ? -50 : -55));
    const targets = new Map<string, number[]>([['sleeve_r0', [...asked]]]);
    const sw = [{ set: 'lift', slots: { sleeve_r0: 'seg_up' }, hides: [], chains: ['arm_r'], frames: [4, 23] as [number, number], from: 0.5, to: 3, seconds: 2.5, distance: { max: 0, median: 0 }, artTurn: {}, offsets: {}, place: null, moved: { on: null, off: null } }];
    const map = { translate: null, chains: [], alternates: [{ name: 'lift', slots: { sleeve_r0: 'seg_up' }, hides: [], chains: ['arm_r'], pose: {}, drawn: { sleeve_r0: -80 }, turn: { sleeve_r0: [-10, 10] as [number, number] }, offsets: {}, place: null, frames: null }] };
    clampArt(sw, map, targets);
    const got = targets.get('sleeve_r0')!;
    // Outside [4, 23] and interior [10, 17] are unchanged from unclamped / fully clamped.
    for (let i = 0; i <= 3; i++) expect(got[i]).toBe(-55);
    for (let i = 10; i <= 17; i++) expect(got[i]).toBe(-70);
    for (let i = 24; i < n; i++) expect(got[i]).toBe(-55);
    // Entry step (3 -> 4) and exit step (23 -> 24): rig step minus picture step <= 3°.
    const inDiff = wrap(got[4]! - got[3]!) - wrap(asked[4]! - asked[3]!);
    const outDiff = wrap(got[24]! - got[23]!) - wrap(asked[24]! - asked[23]!);
    expect(Math.abs(inDiff)).toBeLessThanOrEqual(3);
    expect(Math.abs(outDiff)).toBeLessThanOrEqual(3);
  });

  test('mutant (#110): without edge easing in clampArt, the boundary step jumps by the full clamp offset and the <= 3° check is red', async () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm110-art-'));
    try {
      const src = readFileSync(join(ROOT, 'src', 'switch.ts'), 'utf8');
      const from = 'const easeIn = a > 0 && da !== 0 && Math.sign(delta(a - 1)) === Math.sign(da)';
      expect(src.split(from)).toHaveLength(2);
      const mutated = src
        .replace(from, 'const easeIn = false && a > 0 && da !== 0 && Math.sign(delta(a - 1)) === Math.sign(da)')
        .replace('const easeOut = b + 1 < n && db !== 0 && Math.sign(delta(b + 1)) === Math.sign(db)', 'const easeOut = false && b + 1 < n');
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      writeFileSync(join(d, 'src', 'switch.ts'), mutated);
      const mod = await import(join(d, 'src', 'switch.ts')) as typeof import('../src/switch.ts');
      const asked = Array.from({ length: 28 }, (_, i) => (i >= 4 && i <= 23 ? -50 : -55));
      const targets = new Map<string, number[]>([['sleeve_r0', [...asked]]]);
      const sw = [{ set: 'lift', slots: { sleeve_r0: 'seg_up' }, hides: [], chains: ['arm_r'], frames: [4, 23] as [number, number], from: 0.5, to: 3, seconds: 2.5, distance: { max: 0, median: 0 }, artTurn: {}, offsets: {}, place: null, moved: { on: null, off: null } }];
      const map = { translate: null, chains: [], alternates: [{ name: 'lift', slots: { sleeve_r0: 'seg_up' }, hides: [], chains: ['arm_r'], pose: {}, drawn: { sleeve_r0: -80 }, turn: { sleeve_r0: [-10, 10] as [number, number] }, offsets: {}, place: null, frames: null }] };
      mod.clampArt(sw, map, targets);
      const got = targets.get('sleeve_r0')!;
      const inDiff = wrap(got[4]! - got[3]!) - wrap(asked[4]! - asked[3]!);
      console.log(`  mutant "no clampArt edge easing": boundary step diff is ${inDiff.toFixed(2)}°`);
      expect(Math.abs(inDiff)).toBeGreaterThan(3);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  test('capShortSteps spreads a > 30° step when fraction < 0.60 to <= 30°/frame, stays inside uncovered spans, and leaves keys away from the step unchanged', () => {
    // 12 frames: angle steps from 0° to 54° between frame 4 and frame 5 while fraction dips to 0.50 (above 0.35, below 0.60).
    const angles = [0, 0, 0, 0, 0, 54, 54, 54, 54, 54, 54, 54];
    const fraction = [1, 1, 1, 1, 0.50, 0.55, 1, 1, 1, 1, 1, 1];
    expect(holdShort(angles, fraction, 0.35)).toEqual([]);
    const capped = capShortSteps(angles, fraction);
    expect(capped).toEqual([{ frames: [4, 5], minFraction: 0.5, step: 18, asked: 54 }]);
    for (let i = 1; i < angles.length; i++) {
      expect(Math.abs(wrap(angles[i]! - angles[i - 1]!))).toBeLessThanOrEqual(30);
    }
    // Frames outside [4, 5] are untouched.
    expect(angles.slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect(angles.slice(6)).toEqual([54, 54, 54, 54, 54, 54]);
    const times = angles.map((_, i) => i * 0.125);
    expect(shortLine({ chain: 'arm_l', bone: 'sleeve_l1', joints: ['l_elbow', 'l_wrist'], ...capped[0]! }, times, 0.35)).toBe(
      'chain "arm_l" bone "sleeve_l1" (l_elbow → l_wrist) frames 4–5 (t=0.500–0.625s): picture length down to 0.50 of its median, under 0.60, turned +54.0° in one frame (over 30°); spread to +18.0° per frame',
    );
  });

  test('mutant (#110): without capShortSteps a foreshortened segment at 0.50 of median jumps > 30° in one frame', () => {
    const angles = [0, 0, 0, 0, 0, 54, 54, 54, 54, 54, 54, 54];
    const fraction = [1, 1, 1, 1, 0.50, 0.55, 1, 1, 1, 1, 1, 1];
    holdShort(angles, fraction, 0.35);
    let maxStep = 0;
    for (let i = 1; i < angles.length; i++) maxStep = Math.max(maxStep, Math.abs(wrap(angles[i]! - angles[i - 1]!)));
    console.log(`  mutant "no capShortSteps": max step is ${maxStep.toFixed(1)}°`);
    expect(maxStep).toBeGreaterThan(30);
  });
});
