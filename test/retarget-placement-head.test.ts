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
