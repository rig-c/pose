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
  ROOT,
  MUTANTS,
  SLOW,
  made,
  setup,
  retarget,
} from './retarget-fixture.ts';
import { crouchDancePose, spanHipVerticalRatios } from './retarget-stance-scale-crouch.ts';
import { jumpLandingPose } from './retarget-stance-scale-jump.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('crouch-invariant per-frame figure scale across support spans (#226)', () => {
  test('keeps hip-vertical amplitude ratio within 0.85..1.15 on spans 2..5; mutant restoring vertical ankle-nose height fails on span 3 by name', () => {
    const pose = crouchDancePose();
    const c = setup({ pose });
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const ratios = spanHipVerticalRatios(c.build, pose);
    for (const name of ['span 2', 'span 3', 'span 4', 'span 5']) {
      const v = ratios.get(name)!;
      expect(v, `${name} hip-vertical ratio ${v.toFixed(3)} must be in 0.85..1.15`).toBeGreaterThanOrEqual(0.85);
      expect(v, `${name} hip-vertical ratio ${v.toFixed(3)} must be in 0.85..1.15`).toBeLessThanOrEqual(1.15);
    }

    // Mutant (Bar 3): restoring vertical ankle-to-nose height shrinks continuousScale in the crouch and stretches it before takeoff, dropping span 3 below 0.85.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm226-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const pRet = join(d, 'src', 'retarget-camera.ts');
      const srcRet = readFileSync(pRet, 'utf8');
      const fromRet = 'const segH =';
      expect(srcRet.split(fromRet)).toHaveLength(2);
      writeFileSync(
        pRet,
        srcRet.replace(
          fromRet,
          "const top = heldPt('nose') ?? heldPt('neck'); if (top !== null) { const h = ar.map((r, i) => Math.max(r[1], al[i]![1]) - top[i]![1]); if (h.every((v) => v > 1e-6)) return h; }\n          const segH =",
        ),
      );

      const cMut = setup({ pose });
      const rMut = retarget(cMut, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mutRatios = spanHipVerticalRatios(cMut.build, pose);
      const span3Mut = mutRatios.get('span 3')!;
      expect(span3Mut, `mutant span 3 hip-vertical ratio ${span3Mut.toFixed(3)} must fail (< 0.85)`).toBeLessThan(0.85);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('continuous figure scale across inter-span airborne gaps (#231)', () => {
  test('ramps figure scale across an airborne gap into the landing support span with 0% landing-frame scale step; mutant without gap ramp steps > 4% at landing', () => {
    const pose = jumpLandingPose();
    const c = setup({ pose });
    const camPath = join(c.dir, 'camera.json');
    const repPath = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--camera', camPath, '--report', repPath]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const rep = JSON.parse(readFileSync(repPath, 'utf8')) as { feet: { supports: Array<{ frames: [number, number] }> } };
    const landSpan = rep.feet.supports.find((sp) => sp.frames[0] >= 151)!;
    const land = landSpan.frames[0];
    const cam = JSON.parse(readFileSync(camPath, 'utf8')) as { frames: Array<{ s: number }> };
    const landingStep = Math.abs(cam.frames[land]!.s - cam.frames[land - 1]!.s) / cam.frames[land - 1]!.s;
    expect(landingStep).toBeLessThan(0.001);

    // Mutant: removing the inter-span gap ramp leaves the airborne gap as a flat plateau that locks as a false frozen span and steps > 4% on landing.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm231-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const pRet = join(d, 'src', 'retarget-camera.ts');
      const srcRet = readFileSync(pRet, 'utf8');
      const fromRet = 'if (a <= b && ms[k + 1]! > ms[k]!) {';
      expect(srcRet.split(fromRet)).toHaveLength(2);
      writeFileSync(pRet, srcRet.replace(fromRet, 'if (false) {'));

      const cMut = setup({ pose });
      const camMutPath = join(cMut.dir, 'camera.json');
      const rMut = retarget(
        cMut,
        ['--bends', 'clamp', '--leg-scale', '0.8,1.05', '--plant-feet', '--camera', camMutPath],
        join(d, 'cli.ts'),
      );
      expect(rMut.status).toBe(0);
      const camMut = JSON.parse(readFileSync(camMutPath, 'utf8')) as { frames: Array<{ s: number }> };
      const mutLandingStep = Math.abs(camMut.frames[land]!.s - camMut.frames[land - 1]!.s) / camMut.frames[land - 1]!.s;
      expect(mutLandingStep).toBeGreaterThan(0.04);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
