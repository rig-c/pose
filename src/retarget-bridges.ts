import { type Chain, rigPoint } from './map.ts';
import type { Alternates } from './retarget-alternates.ts';
import { DEG } from './retarget-geometry.ts';
import { HEAD_ANCHOR_FRAME, type GestureSolvers } from './retarget-gestures.ts';
import type { RetargetInput } from './retarget-input.ts';
import { r3, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { WorldPose } from './retarget-world.ts';
import { isRaised } from './switch.ts';

export function bridgeGestures(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, alternates: Alternates, solvers: GestureSolvers,
): void {
  const { map, rest, n, opts, slots } = input;
  const { targets, restOf, short } = direct;
  const { posedOrigin } = world;
  const { sw, covered } = alternates;
  const { gestureHead, solveHeadAnchorFrame, solveSupportActiveFrame, solveSupportChainFrame, solveSymmetricFrame } = solvers;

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
      const startA = parentTg !== undefined ? wrap(tg[lo - 1]! - parentTg[lo - 1]!) : tg[lo - 1]!;
      const endA = parentTg !== undefined ? wrap(tg[hi + 1]! - parentTg[hi + 1]!) : tg[hi + 1]!;
      const total = wrap(endA - startA);
      const steps = hi - lo + 2;
      for (let k = lo; k <= hi; k++) {
        const localA = wrap(startA + ((k - lo + 1) / steps) * total);
        tg[k] = parentTg !== undefined ? wrap(parentTg[k]! + localA) : localA;
      }
      s.step = r3(total / steps);
    }
    const interpolateChainInJointSpace = (ch: Chain, i0: number, i1: number) => {
      const steps = i1 - i0;
      if (steps < 2 || i0 < 0 || i1 >= n) return;
      for (let bIdx = 0; bIdx < ch.bones.length; bIdx++) {
        const b = ch.bones[bIdx]!;
        const tg = targets.get(b);
        if (!tg) continue;
        const parentTg = bIdx > 0 ? targets.get(ch.bones[bIdx - 1]!) : undefined;
        const startA = parentTg !== undefined ? wrap(tg[i0]! - parentTg[i0]!) : tg[i0]!;
        const endA = parentTg !== undefined ? wrap(tg[i1]! - parentTg[i1]!) : tg[i1]!;
        const total = wrap(endA - startA);
        for (let k = i0 + 1; k < i1; k++) {
          const localA = wrap(startA + ((k - i0) / steps) * total);
          tg[k] = parentTg !== undefined ? wrap(parentTg[k]! + localA) : localA;
        }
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
          const i1Bridge = s.frames[0];
          const steps = i1Bridge - i0Bridge;
          for (let bIdx = 0; bIdx < c.bones.length; bIdx++) {
            const b = c.bones[bIdx]!;
            const tg = targets.get(b)!;
            const parentTg = bIdx > 0 ? targets.get(c.bones[bIdx - 1]!) : undefined;
            const startA = parentTg !== undefined ? wrap(tg[i0Bridge]! - parentTg[i0Bridge]!) : tg[i0Bridge]!;
            const endA = parentTg !== undefined ? wrap(tg[i1Bridge]! - parentTg[i1Bridge]!) : tg[i1Bridge]!;
            const total = wrap(endA - startA);
            for (let k = i0Bridge + 1; k < i1Bridge; k++) {
              const localA = wrap(startA + ((k - i0Bridge) / steps) * total);
              tg[k] = parentTg !== undefined ? wrap(parentTg[k]! + localA) : localA;
            }
          }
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
            for (let bIdx = 0; bIdx < c.bones.length; bIdx++) {
              const b = c.bones[bIdx]!;
              const tg = targets.get(b)!;
              const parentTg = bIdx > 0 ? targets.get(c.bones[bIdx - 1]!) : undefined;
              const startA = parentTg !== undefined ? wrap(tg[loRamp]! - parentTg[loRamp]!) : tg[loRamp]!;
              const endA = parentTg !== undefined ? wrap(tg[loShow]! - parentTg[loShow]!) : tg[loShow]!;
              const total = wrap(endA - startA);
              for (let k = loRamp + 1; k < loShow; k++) {
                const localA = wrap(startA + ((k - loRamp) / steps) * total);
                tg[k] = parentTg !== undefined ? wrap(parentTg[k]! + localA) : localA;
              }
            }
          }
        }
      }
      if (hiShow > s.frames[1] && set.chains.length === 2) {
        const c0 = map.chains.find((x) => x.name === set.chains[0]!);
        const c1 = map.chains.find((x) => x.name === set.chains[1]!);
        if (c0 !== undefined && c1 !== undefined && c0.bones.length === 2 && c1.bones.length === 2) {
          const S0_0 = rigPoint(rest, c0.bones[0]!)!;
          const S0_1 = rigPoint(rest, c1.bones[0]!)!;
          const [cR, cL] = S0_0[0] <= S0_1[0] ? [c0, c1] : [c1, c0];
          const bR0 = cR.bones[0]!;
          const bL0 = cL.bones[0]!;
          const bR1 = cR.bones[1]!;
          const bL1 = cL.bones[1]!;
          const SR0 = rigPoint(rest, bR0)!;
          const ER0 = rigPoint(rest, bR1)!;
          const SL0 = rigPoint(rest, bL0)!;
          const EL0 = rigPoint(rest, bL1)!;
          const lR0 = Math.hypot(ER0[0] - SR0[0], ER0[1] - SR0[1]);
          const lL0 = Math.hypot(EL0[0] - SL0[0], EL0[1] - SL0[1]);
          const dR0 = wrap(Math.atan2(ER0[1] - SR0[1], ER0[0] - SR0[0]) * DEG - restOf.get(bR0)!);
          const dL0 = wrap(Math.atan2(EL0[1] - SL0[1], EL0[0] - SL0[0]) * DEG - restOf.get(bL0)!);
          const iEnd = s.frames[1];
          const iNext = Math.min(n - 1, hiShow + 1);
          const spanOut = Math.max(1, iNext - iEnd);
          const startR0 = targets.get(bR0)![iEnd]!;
          const startL0 = targets.get(bL0)![iEnd]!;
          const drawnR0 = set.drawn[bR0] ?? startR0;
          const drawnL0 = set.drawn[bL0] ?? startL0;
          const drawnR1 = set.drawn[bR1] ?? targets.get(bR1)![iEnd]!;
          const drawnL1 = set.drawn[bL1] ?? targets.get(bL1)![iEnd]!;
          const inR1 = wrap(drawnR1 + (set.turn[bR1]?.[0] ?? 0));
          const inL1 = wrap(drawnL1 + 0.6 * (set.turn[bL1]?.[1] ?? 0));
          const endR0 = targets.get(bR0)![iNext]!;
          const endL0 = targets.get(bL0)![iNext]!;
          for (let i = iEnd + 1; i <= hiShow; i++) {
            const u = (i - iEnd) / spanOut;
            const w = 1 - u;
            const alpha = 0.25 * u + 0.75 * u * u;
            const sr = posedOrigin(bR0, i);
            const sl = posedOrigin(bL0, i);
            const baseR = wrap(startR0 + alpha * wrap(endR0 - startR0));
            const baseL = wrap(startL0 + alpha * wrap(endL0 - startL0));
            let lo = -30;
            let hi = 30;
            const dR = (deg: number) => (deg < 0 ? 0.25 * deg : deg);
            const dL = (deg: number) => (deg > 0 ? 0.25 * deg : deg);
            const evalD = (deg: number) =>
              0.4 * w * (sl[1] - sr[1]) + lL0 * Math.sin((baseL + dL(deg) + dL0) / DEG) - lR0 * Math.sin((baseR + dR(deg) + dR0) / DEG);
            let fLo = evalD(lo);
            for (let it = 0; it < 32; it++) {
              const mid = 0.5 * (lo + hi);
              const fMid = evalD(mid);
              if ((fLo <= 0 && fMid <= 0) || (fLo > 0 && fMid > 0)) {
                lo = mid;
                fLo = fMid;
              } else hi = mid;
            }
            const deg = 0.5 * (lo + hi);
            const aR0 = wrap(baseR + dR(deg));
            const aL0 = wrap(baseL + dL(deg));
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
          const i1 = s.frames[0];
          const steps = i1 - i0;
          for (let bIdx = 0; bIdx < c.bones.length; bIdx++) {
            const b = c.bones[bIdx]!;
            const tg = targets.get(b)!;
            const parentTg = bIdx > 0 ? targets.get(c.bones[bIdx - 1]!) : undefined;
            const startA = parentTg !== undefined ? wrap(tg[i0]! - parentTg[i0]!) : tg[i0]!;
            const endA = parentTg !== undefined ? wrap(tg[i1]! - parentTg[i1]!) : tg[i1]!;
            const total = wrap(endA - startA);
            for (let k = i0 + 1; k < i1; k++) {
              const localA = wrap(startA + ((k - i0) / steps) * total);
              tg[k] = parentTg !== undefined ? wrap(parentTg[k]! + localA) : localA;
            }
          }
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
            const i0 = loGap - 1;
            const i1 = loShow;
            const steps = i1 - i0;
            for (let bIdx = 0; bIdx < c.bones.length; bIdx++) {
              const b = c.bones[bIdx]!;
              const tg = targets.get(b)!;
              const parentTg = bIdx > 0 ? targets.get(c.bones[bIdx - 1]!) : undefined;
              const startA = parentTg !== undefined ? wrap(tg[i0]! - parentTg[i0]!) : tg[i0]!;
              const endA = parentTg !== undefined ? wrap(tg[i1]! - parentTg[i1]!) : tg[i1]!;
              const total = wrap(endA - startA);
              for (let k = loGap; k < loShow; k++) {
                const localA = wrap(startA + ((k - i0) / steps) * total);
                tg[k] = parentTg !== undefined ? wrap(parentTg[k]! + localA) : localA;
              }
            }
          }
        } else if (c.bones.length >= 2) {
          const [b0, b1] = c.bones as [string, string];
          const drawn0 = set.drawn[b0];
          if (drawn0 !== undefined && isRaised(drawn0)) {
            const S0 = rigPoint(rest, b0);
            let headX0 = 0;
            if (gestureHead !== null) {
              const ha0 = rigPoint(rest, gestureHead.points[0]);
              const hb0 = rigPoint(rest, gestureHead.points[1]);
              if (ha0 !== null && hb0 !== null) headX0 = (ha0[0] + hb0[0]) / 2;
            }
            const l0 = S0 !== null && rigPoint(rest, b1) !== null ? Math.hypot(rigPoint(rest, b1)![0] - S0[0], rigPoint(rest, b1)![1] - S0[1]) : 100;
            const outSign: 1 | -1 = (S0?.[0] ?? 0) + l0 * Math.cos(drawn0 / DEG) <= headX0 ? 1 : -1;
            const t0 = targets.get(b0)!;
            const t1 = targets.get(b1)!;
            for (let i = loShow; i <= hiShow; i++) {
              const pair = solveSupportActiveFrame(set, c, i);
              if (pair === null) continue;
              if (i >= s.frames[0] || outSign * wrap(t0[i]! - pair[0]) < 0) t0[i] = pair[0];
              if (i >= s.frames[0] || outSign * wrap(t1[i]! - pair[1]) < 0) t1[i] = pair[1];
            }
            if (loGap <= loShow && loGap >= 1 && loShow + 1 <= hiShow) {
              const i0 = loGap - 1;
              const i1 = loShow + 1;
              const steps = i1 - i0;
              const startLocal = wrap(t1[i0]! - t0[i0]!);
              const endLocal = wrap(t1[i1]! - t0[i1]!);
              const totalLocal = wrap(endLocal - startLocal);
              for (let k = loGap; k <= loShow; k++) {
                const localA = wrap(startLocal + ((k - i0) / steps) * totalLocal);
                t1[k] = wrap(t0[k]! + localA);
              }
            }
          }
        }
      }
    }
  }
}
