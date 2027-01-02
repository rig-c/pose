import { describe, expect, test } from 'bun:test';
import { selectSwitches, type SwitchOptions } from '../src/switch.ts';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, join, ROOT, MUTANTS } from './retarget-fixture.ts';
import { behindToBehindSweep } from './switch-sweep.ts';

describe('#162: between two behind-the-torso sets, an arm that leaves tolerance without being claimed by a front set stays on the nearer behind set', () => {
  test('synthetic: arm_l stays on K0 or K4 across both behind-to-behind sweep gaps and never falls back to the front setup slot forearm_l', () => {
    const s = behindToBehindSweep();
    const sw = selectSwitches(s.map, s.targets, s.times, s.duration, s.slots, s.opts);
    expect(sw.switches.map((x) => ({ set: x.set, frames: x.frames }))).toEqual([
      { set: 'K0', frames: [0, 9] },
      { set: 'K4', frames: [15, 22] },
      { set: 'K0', frames: [30, 39] },
    ]);
    for (let i = 0; i < 40; i++) {
      expect(sw.shown.get('forearm_l')![i]).toBeNull();
      const inBehind = sw.shown.get('forearm_l_back')![i] === 'K0_l' || sw.shown.get('forearm_l_under')![i] === 'K4_l';
      expect(inBehind).toBe(true);
    }
    const frontTrack = sw.slotTracks.find((tr) => tr.slot === 'forearm_l')!;
    expect(frontTrack.keys).toEqual([{ t: 0, v: null }]);
    const backTrack = sw.slotTracks.find((tr) => tr.slot === 'forearm_l_back')!;
    const underTrack = sw.slotTracks.find((tr) => tr.slot === 'forearm_l_under')!;
    expect(backTrack.keys.filter((k) => k.t > 0).length).toBeLessThanOrEqual(2);
    expect(underTrack.keys.filter((k) => k.t > 0).length).toBeLessThanOrEqual(2);
  });

  test('mutant: without the nearer-behind fallback in behind-to-behind gaps, arm_l falls back to the front default forearm_l on the sweep frames', async () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      const path = join(d, 'src', 'switch.ts');
      const target = join(d, 'src', 'switch-bridge-gesture.ts');
      const src = readFileSync(target, 'utf8');
      const from = 'if (!frontNear) for (const cn of chains) for (let i = g0; i <= g1; i++) cPick.get(cn)![i] = set0;\n    } else {';
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(target, src.replace(from, 'if (!frontNear) for (const cn of chains) for (let i = g0; i <= g1; i++) cPick.get(cn)![i] = set0;\n    } else if (false) {'));
      const m = (await import(path)) as { selectSwitches: typeof selectSwitches };
      const s = behindToBehindSweep();
      const sw = m.selectSwitches(s.map, s.targets, s.times, s.duration, s.slots, s.opts);
      const frontFrames = sw.shown.get('forearm_l')!.map((v, i) => (v === 'forearm_l' ? i : -1)).filter((i) => i >= 0);
      console.log(`  mutant "no nearer-behind fallback": forearm_l front frames = ${frontFrames.join(', ')}`);
      expect(frontFrames).toEqual([10, 11, 12, 13, 14, 23, 24, 25, 26, 27, 28, 29]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('#180: a set is left with hysteresis, a foreshortened limb weighs less, and behind/front gaps pick the nearer set by hand position', () => {
  test('synthetic: foreshortened limb reduced weight + leave hysteresis holds the set across a mid-span excursion and trailing shelf, while mutant without hysteresis drops it', async () => {
    const s = behindToBehindSweep();
    // On frames 15..28, arm_r stays at -100° (0° from K4).
    // On frames 15..20, arm_l is at 90° (0° from K4).
    // On frames 21..25 (5 frames = 0.208s < switchMin 0.25s), arm_l is foreshortened (fraction 0.30 < 0.35) and turns to +20° (70° raw diff -> 35° weighted <= 25 + 15 = 40°).
    // On frames 26..28, arm_l returns to +60° (30° raw diff <= 40° hysteresis shelf).
    const n = 40;
    const armR = Array.from({ length: n }, (_, i) => (i >= 15 && i <= 28 ? -100 : -90));
    const armL = Array.from({ length: n }, (_, i) => {
      if (i < 15) return -90;
      if (i <= 20) return 90;
      if (i <= 25) return 20;
      if (i <= 28) return 60;
      return -90;
    });
    const fractions = new Map<string, number[]>([
      ['arm_r0', new Array<number>(n).fill(1)],
      ['arm_l0', Array.from({ length: n }, (_, i) => (i >= 21 && i <= 25 ? 0.3 : 1))],
    ]);
    const targets = new Map<string, number[]>([
      ['arm_r0', armR],
      ['arm_l0', armL],
    ]);
    const opts: SwitchOptions = {
      ...s.opts,
      shortInfo: { cutoff: 0.35, fractions },
    };
    const sw = selectSwitches(s.map, targets, s.times, s.duration, s.slots, opts);
    const k4 = sw.switches.find((x) => x.set === 'K4');
    expect(k4?.frames).toEqual([15, 28]);

    // Mutant: dropping leave hysteresis (SWITCH_LEAVE_HYSTERESIS = 0 and SHORT_SWITCH_WEIGHT = 1) cuts K4 short at frame 20.
    const swNoHyst = selectSwitches(s.map, targets, s.times, s.duration, s.slots, {
      ...opts,
      switchHysteresis: 0,
      shortInfo: undefined,
    });
    const k4NoHyst = swNoHyst.switches.find((x) => x.set === 'K4');
    expect(k4NoHyst?.frames).toEqual([15, 20]);
  });
});
