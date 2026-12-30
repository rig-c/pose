import type { Chain } from './map.ts';
import type { Anchor } from './retarget-anchors.ts';
import { r6 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { median } from './retarget-scale.ts';
import type { Pt } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import type { ByHip, Raised, ReachShort, Switch } from './switch.ts';

export interface WristJob {
  anchor: Anchor;
  sw: Switch;
  chain: Chain;
  wrist: (i: number) => Pt;
  before: Pt[];
  reference: Pt[];
  placed: Pt[];
  refEye: number;
  rigEye: number;
  short: Array<{ i: number; how: 'far' | 'near' | 'missed'; shortfall: number }>;
  upperHeld: number[];
  saturated?: Array<{ frame: number; residual: number }>;
  l0: number;
  l1: number;
  farthest: number;
}

export function wristReport(raisedJobs: readonly WristJob[], posedPoint: WorldPose['posedPoint'], secondsOf: RetargetInput['secondsOf']) {
  const raised: Raised[] = [];
  const byHip: ByHip[] = [];
  // Where each raised wrist lands as keyed: after the solve and the set's `turn`.
  for (const job of raisedJobs) {
    const after: Pt[] = [];
    for (let i = job.sw.frames[0]; i <= job.sw.frames[1]; i++) {
      const a = posedPoint(job.anchor.points[0], i);
      const b = posedPoint(job.anchor.points[1], i);
      const w = job.wrist(i);
      after.push([(w[0] - (a[0] + b[0]) / 2) / job.rigEye, (w[1] - (a[1] + b[1]) / 2) / job.rigEye]);
    }
    const worst = (rig: readonly Pt[]): Pt => [Math.max(...rig.map((v, k) => Math.abs(v[0] - job.reference[k]![0]))), Math.max(...rig.map((v, k) => Math.abs(v[1] - job.reference[k]![1])))].map(r6) as Pt;
    const round = (vs: readonly Pt[]): Pt[] => vs.map((v) => [r6(v[0]), r6(v[1])]);
    const short: ReachShort[] = [];
    for (let k = 0; k < job.short.length;) {
      let m = k;
      while (m + 1 < job.short.length && job.short[m + 1]!.i === job.short[m]!.i + 1 && job.short[m + 1]!.how === job.short[k]!.how) m++;
      const fs = job.short.slice(k, m + 1).map((x) => x.shortfall);
      short.push({ frames: [job.short[k]!.i, job.short[m]!.i], how: job.short[k]!.how, shortfall: { max: r6(Math.max(...fs)), median: r6(median(fs)) } });
      k = m + 1;
    }
    const unit = { rig: r6(job.rigEye), reference: r6(job.refEye) };
    const entry = {
      set: job.sw.set,
      chain: job.chain.name,
      frames: job.sw.frames,
      seconds: secondsOf(job.sw.frames),
      reference: round(job.reference),
      placed: round(job.placed),
      before: round(job.before),
      after: round(after),
      worst: { before: worst(job.before), after: worst(after), placed: r6(Math.max(...after.map((v, k) => Math.hypot(v[0] - job.placed[k]![0], v[1] - job.placed[k]![1])))) },
      short,
      upperHeld: job.upperHeld,
      ...(job.saturated !== undefined ? { saturated: job.saturated } : {}),
      reach: { min: r6(Math.abs(job.l0 - job.l1)), max: r6(job.l0 + job.l1), farthest: r6(job.farthest) },
    };
    // The unit sits after `seconds`, as the report has always written it.
    const { set, chain, frames, seconds, ...body } = entry;
    if (job.anchor.kind === 'head') raised.push({ set, chain, frames, seconds, eyes: unit, ...body });
    else byHip.push({ set, chain, frames, seconds, hips: unit, ...body });
  }
  return { raised, byHip };
}
