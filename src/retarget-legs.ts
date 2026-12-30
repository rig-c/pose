import { contactKeysOf } from './contacts.ts';
import {
  type Feet, type LegScale, type LegSegmentRatio, type Side, isLegSegment, legScaleOf, legsOf, pathFrom,
  percentile, rootOf, SIDES, STRAIGHT_PERCENTILE, supportsOf,
} from './legs.ts';
import { descends } from './map.ts';
import { TRAVEL_IN_PLACE } from './pose.ts';
import { readCamera } from './retarget-camera.ts';
import { r6, dist2 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { median } from './retarget-scale.ts';

export function measureLegs(input: RetargetInput) {
  const { rest, map, opts, t, series, heldPt, n, keyTimes, secondsOf, p } = input;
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
  let feet: Feet | null = null;
  let legs: ReturnType<typeof legsOf> | null = null;
  let legPath: string[] | null = null;
  let legTop: string | null = null;
  const aimX = new Map<string, boolean>();
  for (const c of map.chains) c.bones.forEach((b, k) => aimX.set(b, c.aim[k] === 'x'));
  {
    const why = plantOn ? '--plant-feet' : legScaleOn ? '--leg-scale' : 'reading the feet';
    legs = legsOf(map, why);
    if ('problems' in legs) {
      if (plantOn || legScaleOn) for (const x of legs.problems) p.add('LEGS_MAP', x);
    } else {
      const L = legs.legs;
      const top = t !== null && SIDES.every((s) => L[s].ankleBone === t.bone || descends(rest, L[s].ankleBone, t.bone)) ? t.bone : rootOf(rest, L.r.ankleBone);
      if (plantOn && (t === null || top !== t.bone)) p.add('LEGS_MAP', t === null ? '--plant-feet places the hip, and the map has no "translate"' : `--plant-feet places the translated bone "${t.bone}", and the legs' last bones (${L.r.ankleBone}, ${L.l.ankleBone}) do not both descend from it`);
      const path = pathFrom(rest, top, [L.r.ankleBone, L.l.ankleBone]);
      if (path === null || rootOf(rest, L.l.ankleBone) !== rootOf(rest, L.r.ankleBone)) {
        if (plantOn || legScaleOn) p.add('LEGS_MAP', `the legs' last bones ${L.r.ankleBone} and ${L.l.ankleBone} do not hang from one bone`);
      } else {
        legPath = path;
        legTop = top;
      }
      const hipOf = (s: Side) => series.get(`${s}_hip`);
      const ankleOf = (s: Side) => series.get(`${s}_ankle`);
      const hr = hipOf('r'), hl = hipOf('l'), ar = ankleOf('r'), al = ankleOf('l');
      if (hr !== undefined && hl !== undefined && ar !== undefined && al !== undefined) feet = supportsOf({ r: ar, l: al }, { r: hr, l: hl }, keyTimes, secondsOf, inPlace, plantOn); // #113: planted, the support is read from the lower ankle
      else if (plantOn) p.add('LEGS_MAP', `--plant-feet reads both hips and both ankles from the pose; the map's chains use ${['r_hip', 'l_hip', 'r_ankle', 'l_ankle'].filter((j) => !series.has(j)).join(', ')} nowhere`);
    }
  }
  // rig-c/pose#303: the contact keys decide last, over every reading above; with no support read they have nothing to decide, so they are refused.
  if (opts.contactKeys !== undefined) {
    if (feet !== null) feet = contactKeysOf(feet, opts.contactKeys);
    else p.add('CONTACT_KEYS', `--contact-keys sets which foot supports, and no support is read: ${legs !== null && 'problems' in legs ? legs.problems.join('; ') : `the map's chains use ${['r_hip', 'l_hip', 'r_ankle', 'l_ankle'].filter((j) => !series.has(j)).join(', ')} nowhere`}`);
  }

  const { continuousScale, rawFigureHeight, fixedCamera, poseScale, figureScale } = readCamera(input, feet, inPlace);

  let trunkScaleBone: string | null = null;
  let trunkScale: number[] | null = null;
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
        const lengths = from.map((f, i) => Math.hypot(to[i]![0] - f[0], to[i]![1] - f[1]));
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
        seg.lengths = seg.lengths.map((l, i) => (continuousScale[i]! > 1e-6 ? l / continuousScale[i]! : l));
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
      const chainTotals = [...byChain.values()].filter((list) => list.length >= 2).map((list) => list[0]!.lengths.map((_, i) => list.reduce((s, seg) => s + seg.lengths[i]!, 0)));
      if (chainTotals.length > 0 && straightByKind.size >= 2) {
        let sumKindStraight = 0;
        for (const ks of straightByKind.values()) sumKindStraight += ks;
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
      const len = rest.get(seg.bone)?.length ?? 0;
      if (len > 1e-6) {
        const list = rigLenByKind.get(seg.kind) ?? [];
        list.push(len);
        rigLenByKind.set(seg.kind, list);
      }
    }
    const rigShareOf = (seg: (typeof rawSegments)[number]): number => {
      const lens = rigLenByKind.get(seg.kind);
      const rigLen = rest.get(seg.bone)?.length ?? 0;
      if (lens === undefined || lens.length < 2 || !(rigLen > 1e-6)) return 1;
      const meanRigLen = lens.reduce((a, b) => a + b, 0) / lens.length;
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
  if (legScaleOn) {
    const limits = opts.legScale as [number, number];
    if (legScale.length === 0 && !p.any) p.add('LEGS_MAP', '--leg-scale scales the leg segments (two of one side\'s hip, knee and ankle), and the map aims none');
    const isTrunkPair = (a: string, b: string): boolean => (a === 'mid_hip' && (b === 'neck' || b === 'mid_shoulder')) || (b === 'mid_hip' && (a === 'neck' || a === 'mid_shoulder'));
    const trunkChain = map.chains.find((c) => c.bones.length === 1 && isTrunkPair(c.joints[0]!, c.joints[1]!));
    if (!inPlace && trunkChain !== undefined && !p.any) {
      const tb = trunkChain.bones[0]!;
      const from = series.get(trunkChain.joints[0]!)!;
      const to = series.get(trunkChain.joints[1]!)!;
      const rawT = from.map((f, i) => dist2(f, to[i]!));
      const frameScale = (i: number): number => (!inPlace && n > 25 && rawFigureHeight[0]! > 1e-6 && rawFigureHeight[i]! > 1e-6 ? rawFigureHeight[i]! / rawFigureHeight[0]! : 1);
      const normT = rawT.map((l, i) => l / frameScale(i));
      const standingT = median(normT);
      if (standingT > 1e-6) {
        const rawRatio = normT.map((l) => l / standingT);
        const re = heldPt('r_eye');
        const le = heldPt('l_eye');
        let effRatio = rawRatio;
        if (re !== null && le !== null) {
          const mh = series.get('mid_hip') ?? from;
          const rawEH = mh.map((h, i) => dist2(h, [(re[i]![0] + le[i]![0]) / 2, (re[i]![1] + le[i]![1]) / 2]));
          const normEH = rawEH.map((l, i) => l / frameScale(i));
          const standingEH = median(normEH);
          if (standingEH > 1e-6) {
            effRatio = rawRatio.map((r, i) => (r > 1 ? Math.min(r, Math.max(1, normEH[i]! / standingEH)) : r));
          }
        }
        const minR = Math.max(0.5, Math.min(...effRatio));
        const supFloor = Math.min(limits[0], minR);
        const sy = effRatio.map((r, i) => {
          const supported = plantOn && feet !== null && (feet.support[i] !== null || feet.tracked?.some((tr) => i >= tr.frames[0] && i <= tr.frames[1]) === true);
          const lo = supported ? supFloor : limits[0];
          return Math.min(Math.max(r, lo), limits[1]);
        });
        if ((fixedCamera || (n <= 160 && minR < 0.9)) && effRatio.some((v) => Math.abs(v - 1) > 0.04) && sy.some((v) => Math.abs(r6(v) - 1) > 0)) {
          trunkScaleBone = tb;
          trunkScale = sy;
        }
      }
    }
  }
  if (opts.stance !== undefined && opts.stance !== 'off' && !plantOn) p.add('STANCE', `--stance ${opts.stance} plants the free foot beside the supporting one that --plant-feet holds, and --plant-feet is not given`);
  if (opts.floor !== undefined && !plantOn) p.add('FLOOR', `--floor ${opts.floor} is the floor --plant-feet plants every support span on, and --plant-feet is not given`);
  if (opts.floor !== undefined && !Number.isFinite(opts.floor)) p.add('FLOOR', `--floor is ${opts.floor}; it must be a finite world y`);
  return {
    legScaleOn, plantOn, inPlace, legs, feet, legPath, legTop, aimX, continuousScale, poseScale, figureScale,
    legScale, scales, segments, trunkScaleBone, trunkScale,
  };
}

export type LegMeasurements = ReturnType<typeof measureLegs>;
