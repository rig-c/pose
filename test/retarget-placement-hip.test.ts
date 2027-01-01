import {
  afterEach, describe, expect, test, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  writeFileSync, join, poseRawAnimation, type RawBone, ROOT, CLI, MUTANTS, DEG, ORIGIN_TOL, SLOW,
  type Pt, wrap, made, type ChainSpec, baseChains, type Motion, BASE, positions, poseDoc, type Ran,
  type Case, setup, retarget, linesOf, documentedReport, loadBuild, byName, motionOf,
} from './retarget-fixture.ts';
import { RIG, ON, RIG_SHOULDER, handMotion, CLASP, set, mapOf } from './retarget-placement-hip-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('"place": "by-hip" (#93): a hand that meets the body placed by its offset from the hip, in hip widths', () => {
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
});
