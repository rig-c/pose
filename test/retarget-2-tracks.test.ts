import {
  afterEach, describe, expect, test, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  writeFileSync, join, ROOT, MUTANTS, ANGLE_TOL, ORIGIN_TOL, SLOW, made, BONE_ANGLE, poseDoc, setup,
  retarget, linesOf, SMOOTH, REDUCE_MUTANT, worstErrors, keysOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('--reduce: few keys with curves within a stated tolerance (rig-c/pose#32)', () => {
  test('every bone stays within the tolerance of the known angles on every frame, posed by rig-c; the keys drop; the hip stays dense without --reduce-hip', () => {
    const c = setup({ pose: poseDoc(SMOOTH) });
    const dense = retarget(c);
    expect(dense.status).toBe(0);
    const before = Object.keys(BONE_ANGLE).reduce((s, b) => s + keysOf(c.out, b, 'rotate').length, 0);
    expect(before).toBe(9 * 48);
    const r = retarget(c, ['--reduce', '1']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const lines = linesOf(r, 'REDUCE');
    expect(lines).toHaveLength(10);
    expect(lines.at(-1)).toContain('the hip stays dense (no --reduce-hip)');
    const after = Object.keys(BONE_ANGLE).reduce((s, b) => s + keysOf(c.out, b, 'rotate').length, 0);
    expect(after).toBeLessThan(before / 3);
    expect(lines.at(-1)).toContain(`rotate keys ${before} → ${after}`);
    expect(keysOf(c.out, 'hip', 'translate')).toHaveLength(48);
    for (const b of Object.keys(BONE_ANGLE)) {
      const keys = keysOf(c.out, b, 'rotate');
      expect(keys[0]!.t).toBe(0);
      expect(keys.at(-1)!.curve).toBeUndefined();
    }
    expect(Object.keys(BONE_ANGLE).some((b) => keysOf(c.out, b, 'rotate').some((k) => k.curve !== undefined))).toBe(true);
    const worst = worstErrors(c.build, SMOOTH);
    for (const b of Object.keys(BONE_ANGLE)) expect(worst.get(b)!).toBeLessThanOrEqual(1 + ANGLE_TOL);
    expect(worst.get('hip')!).toBeLessThanOrEqual(ORIGIN_TOL);
  }, SLOW);

  test('--reduce-hip thins the hip within its tolerance', () => {
    const c = setup({ pose: poseDoc(SMOOTH) });
    const r = retarget(c, ['--reduce', '1', '--reduce-hip', '0.5']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'REDUCE').some((l) => l.startsWith('REDUCE hip "hip" translate: 48 → '))).toBe(true);
    expect(keysOf(c.out, 'hip', 'translate').length).toBeLessThan(48);
    expect(worstErrors(c.build, SMOOTH).get('hip')!).toBeLessThanOrEqual(0.5 + ORIGIN_TOL);
  }, SLOW);

  test('control: a tolerance the reduction did not meet is caught by the independent check', () => {
    const c = setup({ pose: poseDoc(SMOOTH) });
    expect(retarget(c, ['--reduce', '3']).status).toBe(0);
    const worst = worstErrors(c.build, SMOOTH);
    expect(Math.max(...Object.keys(BONE_ANGLE).map((b) => worst.get(b)!))).toBeGreaterThan(1 + ANGLE_TOL);
  }, SLOW);

  test('refused: --reduce-hip alone (#94 lifted the refusal with --plant-feet and --leg-scale)', () => {
    const c = setup();
    const alone = retarget(c, ['--reduce-hip', '1']);
    expect(alone.status).toBe(2);
    expect(alone.stderr).toContain('--reduce-hip is given without --reduce');
    expect(existsSync(c.out)).toBe(false);
  });

  test('mutant: fitting each bone against its own dense keys (its parent\'s error ignored) piles errors down a chain, and the run is refused', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'reduce.ts');
      const before = readFileSync(path, 'utf8');
      expect(before.split(REDUCE_MUTANT.from)).toHaveLength(2);
      writeFileSync(path, before.replace(REDUCE_MUTANT.from, REDUCE_MUTANT.to));
      const c = setup({ pose: poseDoc(SMOOTH) });
      const r = retarget(c, ['--reduce', '1'], join(d, 'cli.ts'));
      const worst = r.status === 0 ? worstErrors(c.build, SMOOTH) : null;
      const red = r.status !== 0 || Object.keys(BONE_ANGLE).some((b) => worst!.get(b)! > 1 + ANGLE_TOL);
      console.log(`  mutant "reduce ignores the parent's error": exit ${r.status}${r.status !== 0 ? `, ${r.stderr.split('\n').find((l) => l.includes('POSE_LANDS')) ?? r.stderr.split('\n')[0]}` : ''}`);
      expect(red).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
