import {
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
  wrap,
  retarget,
} from './retarget-fixture.ts';
import { buildGestureBridgeFixture, rotAt } from './retarget-gesture-bridges-fixture.ts';

export const registerGestureBridges = () => {
  test('joint-space bridge, loShow support start, and extended hold coverage + 3 mutants', () => {
    const makeCase = buildGestureBridgeFixture();

    const c = makeCase();
    const r = retarget(c, ['--bends', 'clamp', '--short', '0.35', '--raised-by-head', '--switch-min', '0.1']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const rotOf = rotAt(c.out);

    // 1. Across K1 -> K2 bridge (frames 8..11), forearms never invert through ±180° (|rot| stays <= 146°).
    for (let f = 8; f <= 11; f++) {
      expect(Math.abs(rotOf('sleeve_r1', f))).toBeLessThanOrEqual(146);
      expect(Math.abs(rotOf('sleeve_l1', f))).toBeLessThanOrEqual(146);
    }

    // 2. On frame 19 (first gap frame after K2 [12..18], while K2 is still shown before K3 switches at 21),
    //    support arm sleeve_l1 bridges smoothly instead of snapping early to K3's -80° support pose.
    expect(Math.abs(wrap(rotOf('sleeve_l1', 19) - rotOf('sleeve_l1', 18)))).toBeLessThanOrEqual(20);

    // 3. On frame 29..31 (gap between K3 [22..28] and K2 [32..35]), extended hold covers the tight K2_hips frames.
    expect(Math.abs(wrap(rotOf('sleeve_l1', 30) - rotOf('sleeve_l1', 32)))).toBeLessThanOrEqual(20);

    // Mutants 1, 2, 3:
    mkdirSync(MUTANTS, { recursive: true });
    const dM1 = mkdtempSync(join(MUTANTS, 'm206-1-'));
    const dM2 = mkdtempSync(join(MUTANTS, 'm206-2-'));
    const dM3 = mkdtempSync(join(MUTANTS, 'm206-3-'));
    try {
      for (const d of [dM1, dM2, dM3]) {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      }

      // Mutant 1: world-angle bridge interpolation flips forearm past 160° on frames 8..11.
      {
        const pSw = join(dM1, 'src', 'switch-bridge-gesture.ts');
        const swSrc = readFileSync(pSw, 'utf8');
        const swFrom = 'const parentTg = parentBone !== undefined ? targets.get(parentBone) : undefined;';
        expect(swSrc.split(swFrom)).toHaveLength(2);
        writeFileSync(pSw, swSrc.replace(swFrom, 'const parentTg = undefined;'));
        const pRet = join(dM1, 'src', 'retarget-bridges.ts');
        const src = readFileSync(pRet, 'utf8');
        const from1 = 'const parentTg = bIdx > 0 ? targets.get(ch.bones[bIdx - 1]!) : undefined;';
        const from2 = 'targets.get(bR1)![i] = wrap(inR1 + 0.45 * wrap(aR0 - drawnR0));\n            targets.get(bL1)![i] = wrap(inL1 + 0.45 * wrap(aL0 - drawnL0));';
        const from3 = 'if (set.anchor === undefined && set.symmetric !== true && set.support === undefined && loShow < s.frames[0]) {';
        expect(src.split(from1)).toHaveLength(2);
        expect(src.split(from2)).toHaveLength(2);
        expect(src.split(from3)).toHaveLength(2);
        writeFileSync(pRet, src.replace(from1, 'const parentTg = undefined;').replace(from2, '').replace(from3, 'if (false) {'));
        const cM1 = makeCase();
        const rM1 = retarget(cM1, ['--bends', 'clamp', '--short', '0.35', '--raised-by-head', '--switch-min', '0.1'], join(dM1, 'cli.ts'));
        expect(rM1.status).toBe(0);
        const rotM1 = rotAt(cM1.out);
        const maxElbowM1 = Math.max(...[8, 9, 10, 11].flatMap((f) => [Math.abs(rotM1('sleeve_r1', f)), Math.abs(rotM1('sleeve_l1', f))]));
        expect(maxElbowM1).toBeGreaterThan(155);
      }

      // Mutant 2: set.support applied from Math.min(loGap, loShow) without bridging loGap..loShow-1.
      {
        const pRet = join(dM2, 'src', 'retarget-bridges.ts');
        const src = readFileSync(pRet, 'utf8');
        const from = 'for (let i = loShow; i <= hiShow; i++) solveSupportChainFrame(set, c, i);\n          if (loGap < loShow && loGap >= 1) {';
        expect(src.split(from)).toHaveLength(2);
        writeFileSync(
          pRet,
          src.replace(
            from,
            'for (let i = Math.min(loGap, loShow); i <= hiShow; i++) solveSupportChainFrame(set, c, i);\n          if (false && loGap < loShow && loGap >= 1) {',
          ),
        );
        const cM2 = makeCase();
        const rM2 = retarget(cM2, ['--bends', 'clamp', '--short', '0.35', '--raised-by-head', '--switch-min', '0.1'], join(dM2, 'cli.ts'));
        expect(rM2.status).toBe(0);
        const rotM2 = rotAt(cM2.out);
        expect(Math.abs(wrap(rotM2('sleeve_l1', 19) - rotOf('sleeve_l1', 18)))).toBeGreaterThan(30);
      }

      // Mutant 3: syncBridgeClamp omitted and extended-hold forearm alignment omitted.
      {
        const pSw = join(dM3, 'src', 'switch-bridge-gesture.ts');
        const src = readFileSync(pSw, 'utf8');
        const from = 'if (isTightSet(picked, cn)) cClamp.get(cn)![i] = picked;';
        expect(src.split(from)).toHaveLength(2);
        writeFileSync(pSw, src.replace(from, ''));
        const pRet = join(dM3, 'src', 'retarget-bridges.ts');
        const retSrc = readFileSync(pRet, 'utf8');
        const retFrom = 'if (set.anchor === undefined && set.symmetric !== true && set.support === undefined && loShow < s.frames[0]) {';
        expect(retSrc.split(retFrom)).toHaveLength(2);
        writeFileSync(pRet, retSrc.replace(retFrom, 'if (false) {'));
        const cM3 = makeCase();
        const rM3 = retarget(cM3, ['--bends', 'clamp', '--short', '0.35', '--raised-by-head', '--switch-min', '0.1'], join(dM3, 'cli.ts'));
        expect(rM3.status).toBe(0);
        const rotM3 = rotAt(cM3.out);
        const maxJumpM3 = Math.max(
          Math.abs(wrap(rotM3('sleeve_l1', 29) - rotOf('sleeve_l1', 29))),
          Math.abs(wrap(rotM3('sleeve_l1', 30) - rotOf('sleeve_l1', 30))),
        );
        expect(maxJumpM3).toBeGreaterThan(30);
      }
    } finally {
      rmSync(dM1, { recursive: true, force: true });
      rmSync(dM2, { recursive: true, force: true });
      rmSync(dM3, { recursive: true, force: true });
    }
  }, SLOW);
};
