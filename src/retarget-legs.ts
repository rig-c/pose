import { type LegScale, type LegSegmentRatio, isLegSegment, legScaleOf, percentile, STRAIGHT_PERCENTILE } from './legs.ts';
import { TRAVEL_IN_PLACE } from './pose.ts';
import { readCamera } from './retarget-camera.ts';
import { dist2 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { checkedLegInput, finiteReading } from './retarget-legs-input.ts';
import { readLegSupport } from './retarget-legs-support.ts';
import { readTrunkScale } from './retarget-legs-trunk.ts';

export function measureLegs(prepared: RetargetInput) {
  const input = checkedLegInput(prepared);
  const { rest, map, opts, series, n, p } = input;
  // The legs (#47): each leg segment's scale, the supports and jumps, and with
  // --plant-feet the hip derived from the supporting foot — before the reaches,
  // which are aimed from where the hip is.
  const legScaleOn = opts.legScale !== undefined && opts.legScale !== 'off';
  const plantOn = opts.plantFeet === true;
  /**
   * #92, #242: the sequence declares itself in place. A property of the sequence, not of --plant-feet: every reading
   * below takes it with or without the flag — the supports (no step releases a foot), the camera-zoom normalisations
   * (#159, #163, #173: a loop has no zoom, and their rolling windows do not wrap), the trunk scale (#172) and the head
   * nod (no detrend window, no clamp). What only planting can do — the supporting foot following its own track and the
   * loop closed on the planted hip — stays under `plantOn`, and without it `openDrift` says what was not closed.
   */
  const inPlace = opts.travel === TRAVEL_IN_PLACE;
  const legScale: LegScale[] = [];
  const scales = new Map<string, number[]>();
  const { legs, feet, legPath, legTop, aimX } = readLegSupport(input, plantOn, legScaleOn, inPlace);
  const { continuousScale, rawFigureHeight, fixedCamera, poseScale, figureScale } = readCamera(input, feet, inPlace);
  for (const { frame, s, rawS } of figureScale.frames) {
    finiteReading(rawFigureHeight[frame]!, `figure height on frame ${frame}`);
    finiteReading(s, `figure scale on frame ${frame}`);
    finiteReading(rawS, `raw figure scale on frame ${frame}`);
  }
  finiteReading(figureScale.maxStep.step, `figure scale step on frame ${figureScale.maxStep.frame}`);

  // #237: every mapped leg segment's picture length ÷ straight, with or without --leg-scale: the
  // straight lengths --leg-scale scales against, so the minimum read here is the one it would clamp.
  const segments: LegSegmentRatio[] = [];
  {
    /** Without --leg-scale nothing is keyed: [1, 1] only lets `legScaleOf` read the ratio. */
    const limits: [number, number] = legScaleOn ? (opts.legScale as [number, number]) : [1, 1];
    const rawSegments: Array<{ chain: string; bone: string; joints: [string, string]; kind: string; lengths: number[]; ownStraight: number }> = [];
    for (const c of map.chains) {
      if (c.reach) continue;
      c.bones.forEach((b, k) => {
        const joints: [string, string] = [c.joints[k]!, c.joints[k + 1]!];
        if (!isLegSegment(joints[0], joints[1])) return;
        if (c.aim[k] !== 'x') {
          if (legScaleOn) p.add('LEGS_MAP', `--leg-scale scales chain "${c.name}" bone "${b}" (${joints[0]} → ${joints[1]}) along its own x axis, and the map aims it ${JSON.stringify(c.aim[k])}; a leg segment it scales must be aimed "x"`);
          segments.push({ chain: c.name, bone: b, joints, straight: null, ratio: null, why: `aimed ${JSON.stringify(c.aim[k])}, and --leg-scale scales a segment aimed "x"` });
          return;
        }
        const from = series.get(joints[0])!;
        const to = series.get(joints[1])!;
        const lengths = from.map((f, i) => finiteReading(dist2(f, to[i]!), `chain "${c.name}" bone "${b}" length on frame ${i}`));
        const ownStraight = percentile(lengths, STRAIGHT_PERCENTILE);
        if (!(ownStraight > 1e-6)) {
          if (legScaleOn) p.add('LEGS_MAP', `--leg-scale: chain "${c.name}" bone "${b}"'s segment ${joints[0]} → ${joints[1]} has a straight length (95th percentile) of ${ownStraight}px; there is nothing to scale against`);
          segments.push({ chain: c.name, bone: b, joints, straight: null, ratio: null, why: `its straight length (95th percentile) is ${ownStraight}px` });
          return;
        }
        rawSegments.push({ chain: c.name, bone: b, joints, kind: `${joints[0].slice(2)}:${joints[1].slice(2)}`, lengths, ownStraight });
        segments.push({ chain: c.name, bone: b, joints, straight: null, ratio: null });
      });
    }
    const straightByKind = new Map<string, number>();
    for (const seg of rawSegments) straightByKind.set(seg.kind, Math.max(straightByKind.get(seg.kind) ?? 0, seg.ownStraight));
    if (!inPlace && n > 25) {
      for (const seg of rawSegments) {
        seg.lengths = seg.lengths.map((l, i) => finiteReading(continuousScale[i]! > 1e-6 ? l / continuousScale[i]! : l,
          `bone "${seg.bone}" normalized length on frame ${i}`));
        seg.ownStraight = percentile(seg.lengths, STRAIGHT_PERCENTILE);
      }
      straightByKind.clear();
      for (const seg of rawSegments) straightByKind.set(seg.kind, Math.max(straightByKind.get(seg.kind) ?? 0, seg.ownStraight));
      const byChain = new Map<string, typeof rawSegments>();
      for (const seg of rawSegments) {
        const list = byChain.get(seg.chain) ?? [];
        list.push(seg);
        byChain.set(seg.chain, list);
      }
      const chainTotals = [...byChain.values()].filter(list => list.length >= 2).map(list =>
        list[0]!.lengths.map((_, i) => finiteReading(list.reduce((sum, seg) => sum + seg.lengths[i]!, 0),
          `chain "${list[0]!.chain}" length on frame ${i}`)));
      if (chainTotals.length > 0 && straightByKind.size >= 2) {
        let sumKindStraight = 0;
        for (const ks of straightByKind.values()) sumKindStraight += ks;
        finiteReading(sumKindStraight, 'sum of straight segment lengths');
        let maxChainTotal = 0;
        for (const tot of chainTotals) maxChainTotal = Math.max(maxChainTotal, percentile(tot, STRAIGHT_PERCENTILE));
        if (sumKindStraight > maxChainTotal && maxChainTotal > 1e-6) {
          const k = maxChainTotal / sumKindStraight;
          for (const [kind, ks] of straightByKind) straightByKind.set(kind, ks * k);
        }
      }
    }
    const rigLenByKind = new Map<string, number[]>();
    for (const seg of rawSegments) {
      const len = rest.get(seg.bone)!.length;
      if (len > 1e-6) {
        const list = rigLenByKind.get(seg.kind) ?? [];
        list.push(len);
        rigLenByKind.set(seg.kind, list);
      }
    }
    const rigShareOf = (seg: (typeof rawSegments)[number]): number => {
      const lens = rigLenByKind.get(seg.kind);
      const rigLen = rest.get(seg.bone)!.length;
      if (lens === undefined || lens.length < 2 || !(rigLen > 1e-6)) return 1;
      const sum = lens.reduce((a, b) => a + b, 0);
      // Keep ordinary rounding, using a running mean only if the sum overflowed.
      const meanRigLen = Number.isFinite(sum) ? sum / lens.length : lens.reduce((mean, len, i) => mean + (len - mean) / (i + 1), 0);
      return Math.abs(rigLen - meanRigLen) > 1e-3 * meanRigLen ? rigLen / meanRigLen : 1;
    };
    for (const seg of rawSegments) {
      const ls = legScaleOf(seg.lengths, limits, straightByKind.get(seg.kind)! * rigShareOf(seg));
      const row = segments.find((x) => x.bone === seg.bone)!;
      row.straight = ls.straight;
      row.ratio = ls.ratio;
      if (legScaleOn) {
        legScale.push({ chain: seg.chain, bone: seg.bone, joints: seg.joints, ...ls });
        scales.set(seg.bone, ls.scale);
      }
    }
  }
  if (legScaleOn && legScale.length === 0 && !p.any) p.add('LEGS_MAP', '--leg-scale scales the leg segments (two of one side\'s hip, knee and ankle), and the map aims none');
  const { trunkScaleBone, trunkScale } = readTrunkScale(input, feet, inPlace, rawFigureHeight, fixedCamera);
  if (opts.stance !== undefined && opts.stance !== 'off' && !plantOn) p.add('STANCE', `--stance ${opts.stance} plants the free foot beside the supporting one that --plant-feet holds, and --plant-feet is not given`);
  if (opts.floor !== undefined && !plantOn) p.add('FLOOR', `--floor ${opts.floor} is the floor --plant-feet plants every support span on, and --plant-feet is not given`);
  if (opts.floor !== undefined && !Number.isFinite(opts.floor)) p.add('FLOOR', `--floor is ${opts.floor}; it must be a finite world y`);
  return {
    legScaleOn, plantOn, inPlace, legs, feet, legPath, legTop, aimX, continuousScale, poseScale, figureScale,
    legScale, scales, segments, trunkScaleBone, trunkScale,
  };
}

export type LegMeasurements = ReturnType<typeof measureLegs>;
