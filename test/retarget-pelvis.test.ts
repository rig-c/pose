import { afterEach, describe, expect, test, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, join, poseRawAnimation, poseRawSetup, ROOT, MUTANTS, DEG, ANGLE_TOL, ORIGIN_TOL, SLOW, type Pt, wrap, made, BASE, SCALE, setup, retarget, linesOf, loadBuild, byName } from './retarget-fixture.ts';
import { tilt, ctlBones, shoulderOffset, pelvisPose, pelvisMap } from './retarget-pelvis-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the pelvis tilts and the trunk reaches from the posed hip for the shoulders', () => {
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
});
