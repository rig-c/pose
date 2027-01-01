import type { Chain } from './map.ts';
import type { Alternates } from './retarget-alternates.ts';
import { r3, wrap } from './retarget-angles.ts';
import { bridgeAngle, bridgeChain } from './retarget-bridge-angles.ts';
import { bridgeActiveArm } from './retarget-bridges-support.ts';
import { symmetricExit } from './retarget-bridges-symmetric.ts';
import { HEAD_ANCHOR_FRAME, type GestureSolvers } from './retarget-gestures.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { WorldPose } from './retarget-world.ts';

export function bridgeGestures(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, alternates: Alternates, solvers: GestureSolvers,
): void {
  const { map, rest, n, opts, slots } = input;
  const { targets, short } = direct;
  const { sw, covered } = alternates;
  const { solveHeadAnchorFrame, solveSupportChainFrame, solveSymmetricFrame } = solvers;

  if (opts.short !== 'off') {
    for (const s of short) {
      if (s.step === undefined || s.across === true) continue;
      const cov = covered.get(s.chain);
      const [lo, hi] = s.frames;
      if (lo <= 0 || hi + 1 >= n) continue;
      if (cov?.[lo - 1] !== true && cov?.[hi + 1] !== true) continue;
      if (cov?.[lo - 1] === true && cov?.[hi + 1] === true && hi - lo + 1 <= 10) continue;
      const ch = map.chains.find((c) => c.name === s.chain);
      const bIdx = ch !== undefined ? ch.bones.indexOf(s.bone) : -1;
      const parentTg = ch !== undefined && bIdx > 0 ? targets.get(ch.bones[bIdx - 1]!) : undefined;
      const tg = targets.get(s.bone)!;
      s.step = r3(bridgeAngle(s.bone, tg, parentTg, lo - 1, hi + 1));
    }
    const interpolateChainInJointSpace = (ch: Chain, i0: number, i1: number) => {
      const steps = i1 - i0;
      if (steps < 2 || i0 < 0 || i1 >= n) return;
      for (let bIdx = 0; bIdx < ch.bones.length; bIdx++) {
        const b = ch.bones[bIdx]!;
        const tg = targets.get(b);
        if (!tg) continue;
        const parentTg = bIdx > 0 ? targets.get(ch.bones[bIdx - 1]!) : undefined;
        bridgeAngle(b, tg, parentTg, i0, i1);
      }
    };
    const holds = sw.chainHolds ?? [];
    for (const h of holds) {
      const swParent = sw.switches.find((s) => s.set === h.set && s.frames[0] === h.frames[0] && s.frames[1] > h.frames[1]);
      if (!swParent) continue;
      const nextH = holds.find((nh) => nh.chain === h.chain && nh.frames[0] > h.frames[1] && nh.frames[0] - h.frames[1] <= 10);
      if (!nextH) continue;
      const lo = h.frames[1] + 1;
      const hi = nextH.frames[0] - 1;
      if (lo > hi || lo <= 0 || hi + 1 >= n) continue;
      const ch = map.chains.find((c) => c.name === h.chain);
      if (!ch) continue;
      interpolateChainInJointSpace(ch, lo - 1, hi + 1);
    }
  }
  // #188 / #191 / #206 / #218: Cover the full shown/bridged span of symmetric sets, support-arm sets, and head-anchored chains after short interpolation.
  for (let sIdx = 0; sIdx < sw.switches.length; sIdx++) {
    const s = sw.switches[sIdx]!;
    const set = map.alternates.find((a) => a.name === s.set)!;
    const setSlots = Object.entries(set.slots);
    const isSetShownAt = (i: number): boolean =>
      setSlots.length > 0 && setSlots.every(([sl, att]) => sw.shown.get(sl)?.[i] === att);
    let loShow = s.frames[0];
    while (loShow - 1 >= 0 && isSetShownAt(loShow - 1)) loShow--;
    if (
      loShow === s.frames[0] &&
      s.frames[0] > 0 &&
      set.anchor === undefined &&
      set.symmetric !== true &&
      set.support === undefined &&
      setSlots.some(([sl, att]) => sw.shown.get(sl)?.[s.frames[0] - 1] === att)
    ) {
      loShow = s.frames[0] - 1;
    }
    let hiShow = s.frames[1];
    while (hiShow + 1 < n && isSetShownAt(hiShow + 1)) hiShow++;
    if (set.anchor !== undefined && HEAD_ANCHOR_FRAME !== 'off') {
      const prevSw = sIdx > 0 ? sw.switches[sIdx - 1] : undefined;
      const i0Bridge = prevSw !== undefined && s.frames[0] - prevSw.frames[1] <= 10 ? prevSw.frames[1] : -1;
      for (const cn of set.anchor) {
        const c = map.chains.find((x) => x.name === cn);
        if (!c || c.bones.length < 2) continue;
        const chainSlots = setSlots.filter(([sl]) => {
          const sb = slots.get(sl)?.bone;
          return sb !== undefined && c.bones.includes(sb);
        });
        const isChainShownAt = (i: number): boolean =>
          chainSlots.length > 0
            ? chainSlots.every(([sl, att]) => sw.shown.get(sl)?.[i] === att)
            : isSetShownAt(i);
        let loC = s.frames[0];
        while (loC - 1 >= 0 && isChainShownAt(loC - 1)) loC--;
        let hiC = s.frames[1];
        while (hiC + 1 < n && isChainShownAt(hiC + 1)) hiC++;
        const t0 = targets.get(c.bones[0]!)!;
        const t1 = targets.get(c.bones[1]!)!;
        for (let i = loC; i <= hiC; i++) {
          const ha = solveHeadAnchorFrame(set, c, i);
          if (ha !== null) {
            t0[i] = ha.a0;
            t1[i] = ha.a1;
          }
        }
        if (i0Bridge >= 0 && prevSw!.chains.includes(cn) && s.frames[0] - i0Bridge >= 2) {
          bridgeChain(targets, c, i0Bridge, s.frames[0]);
        } else if (loC >= 2 && covered.get(cn)?.[loC - 1] === true) {
          t0[loC - 1] = t0[loC - 2]!;
          t1[loC - 1] = t1[loC - 2]!;
        }
        if (hiC + 2 < n && covered.get(cn)?.[hiC + 1] === true) {
          t0[hiC + 1] = t0[hiC + 2]!;
          t1[hiC + 1] = t1[hiC + 2]!;
        }
      }
    }
    if (set.symmetric === true) {
      for (let i = loShow; i <= s.frames[1]; i++) solveSymmetricFrame(set, i);
      if (loShow < s.frames[0]) {
        const loRamp = Math.max(0, loShow - 6);
        const steps = loShow - loRamp;
        if (steps >= 2) {
          for (const cn of set.chains) {
            const c = map.chains.find((x) => x.name === cn);
            if (!c) continue;
            bridgeChain(targets, c, loRamp, loShow);
          }
        }
      }
      if (hiShow > s.frames[1] && set.chains.length === 2) {
        const c0 = map.chains.find((x) => x.name === set.chains[0]!);
        const c1 = map.chains.find((x) => x.name === set.chains[1]!);
        if (c0 !== undefined && c1 !== undefined && c0.bones.length === 2 && c1.bones.length === 2) {
          const { bR0, bL0, bR1, bL1, drawnR0, drawnL0, inR1, inL1, upperAt } =
            symmetricExit(input, direct, world, set, c0, c1, s.frames[1], hiShow);
          for (let i = s.frames[1] + 1; i <= hiShow; i++) {
            const { aR0, aL0 } = upperAt(i);
            targets.get(bR0)![i] = aR0;
            targets.get(bL0)![i] = aL0;
            targets.get(bR1)![i] = wrap(inR1 + 0.45 * wrap(aR0 - drawnR0));
            targets.get(bL1)![i] = wrap(inL1 + 0.45 * wrap(aL0 - drawnL0));
          }
        }
      }
    }
    if (set.anchor === undefined && set.symmetric !== true && set.support === undefined && loShow < s.frames[0]) {
      const prevSw = sIdx > 0 ? sw.switches[sIdx - 1] : undefined;
      const i0 = prevSw !== undefined && s.frames[0] - prevSw.frames[1] <= 10 ? prevSw.frames[1] : -1;
      for (const cn of s.chains) {
        const c = map.chains.find((x) => x.name === cn);
        if (!c || c.bones.length < 2) continue;
        const chainSlots = setSlots.filter(([sl]) => {
          const sb = slots.get(sl)?.bone;
          return sb !== undefined && c.bones.includes(sb);
        });
        const chainShownInBridge =
          chainSlots.length === 0 ||
          chainSlots.some(([sl, att]) => {
            for (let k = Math.max(0, i0 + 1); k < s.frames[0]; k++) if (sw.shown.get(sl)?.[k] === att) return true;
            return false;
          });
        if (i0 >= 0 && prevSw!.chains.includes(cn) && s.frames[0] - i0 >= 2 && chainShownInBridge) {
          bridgeChain(targets, c, i0, s.frames[0]);
        } else {
          const b1 = c.bones[1]!;
          const t1 = targets.get(b1)!;
          const entryWorld1 = t1[s.frames[0]]!;
          for (let i = loShow; i < s.frames[0]; i++) {
            t1[i] = entryWorld1;
          }
        }
      }
    }
    if (set.support !== undefined) {
      const prevSw = sIdx > 0 ? sw.switches[sIdx - 1] : undefined;
      const loGap = prevSw !== undefined && s.frames[0] - prevSw.frames[1] <= 10 ? prevSw.frames[1] + 1 : loShow;
      for (const cn of s.chains) {
        const c = map.chains.find((x) => x.name === cn)!;
        if (set.support.includes(c.name)) {
          for (let i = loShow; i <= hiShow; i++) solveSupportChainFrame(set, c, i);
          if (loGap < loShow && loGap >= 1) {
            bridgeChain(targets, c, loGap - 1, loShow);
          }
        } else if (c.bones.length >= 2) {
          bridgeActiveArm(rest, targets, solvers, set, c, s.frames[0], loShow, hiShow, loGap);
        }
      }
    }
  }
}
