import { poseRawAnimation, type CompiledDocument } from '@rig-c/core/core';
import type { JointMap, Rest } from '../src/map.ts';
import { Refusal } from '../src/problems.ts';
import { r4 } from './moments-criteria.ts';
import { dist, groupOfChain, median, rigSegment, tipOf, type Pt } from './moments-geometry.ts';
import type { PoseMarks } from './moments-marks.ts';

export interface ErrStat {
  joint: string;
  max: number;
  max_frame: number;
  median: number;
  above_rest_max: number;
  above_rest_median: number;
}

interface ErrorInput {
  doc: CompiledDocument;
  animation: string;
  map: JointMap;
  rest: Rest;
  times: readonly number[];
  n: number;
  S: number;
}

export function limbErrors(input: ErrorInput, readings: PoseMarks) {
  const { doc, animation, map, rest, times, n, S } = input;
  const { segments, at, miss } = readings;
  // ERROR, and the most rest-like frame.
  const limbSegs = segments.filter((s) => s.limb);
  let restFrame = -1;
  let restDev = Infinity;
  for (let i = 0; i < n; i++) {
    const devs = limbSegs.map((s) => Math.abs(s.ratio[i]! - 1));
    if (devs.some((d) => Number.isNaN(d))) continue;
    const dev = Math.max(...devs);
    if (dev < restDev) {
      restDev = dev;
      restFrame = i;
    }
  }
  if (restFrame < 0) throw new Refusal([{ code: 'MOMENTS_REST', text: 'no frame has every limb segment measured; the most rest-like frame cannot be chosen' }]);
  const steps = times.slice(1).map((t, i) => t - times[i]!);
  const poses = poseRawAnimation(doc, animation, steps, {}, 'animation');
  if (poses.length !== n) throw new Refusal([{ code: 'MOMENTS_POSES', text: `rig-c posed ${poses.length} frames of "${animation}"; the pose has ${n}` }]);
  const tr = map.translate!;
  const hipRest = rest.get(tr.bone)!;
  const anchor = at(0, tr.joint);
  if (anchor === null) throw new Refusal([{ code: 'MOMENTS_ANCHOR', text: `"${tr.joint}" is not good on frame 0; ERROR maps the pose into the rig's world from it` }]);
  const limbChains = map.chains.filter((c) => groupOfChain(c) !== 'torso/head');
  const errs = new Map<string, number[]>();
  for (const c of limbChains) {
    const end = c.joints[c.joints.length - 1]!;
    const limbLen = c.bones.reduce((s, b, k) => s + rigSegment(rest, b, c.aim[k]!), 0);
    const series: number[] = [];
    poses.forEach((pose, i) => {
      const P = at(i, end);
      if (P === null) {
        series.push(NaN);
        miss(`error ${end}`);
        return;
      }
      const want: Pt = [hipRest.worldX + S * (P[0] - anchor[0]), hipRest.worldY - S * (P[1] - anchor[1])];
      const got = tipOf(new Map(pose.bones.map((b) => [b.name, b])), rest, c);
      series.push(dist(got, want) / limbLen);
    });
    errs.set(end, series);
  }
  const errRest = new Map([...errs.entries()].map(([j, s]) => [j, s[restFrame]!]));
  const errStats = (from: number, to: number): ErrStat[] =>
    [...errs.entries()].map(([joint, s]) => {
      let max = -Infinity;
      let maxFrame = from;
      const xs: number[] = [];
      for (let i = from; i <= to; i++) {
        const v = s[i]!;
        if (Number.isNaN(v)) continue;
        xs.push(v);
        if (v > max) {
          max = v;
          maxFrame = i;
        }
      }
      const base = errRest.get(joint)!;
      return { joint, max: r4(max), max_frame: maxFrame, median: r4(median(xs)), above_rest_max: r4(max - base), above_rest_median: r4(median(xs) - base) };
    });
  return { restFrame, restDev, errRest, errStats };
}
