import { afterEach, describe, expect, test, createHash, readFileSync, rmSync, writeFileSync, join, clean, readPoseSequence, writePoseSequence, SLOW, made, BASE, type Ran, setup, retarget, linesOf } from './retarget-fixture.ts';
import { tilt, ctlBones, pelvisPose, pelvisMap } from './retarget-pelvis-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the pelvis tilts and the trunk reaches from the posed hip for the shoulders', () => {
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
});
