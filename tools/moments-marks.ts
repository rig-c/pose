import type { Chain, JointMap, Rest } from '../src/map.ts';
import type { personTrack } from '../src/pose.ts';
import type { Problems } from '../src/problems.ts';
import { CROSS_PAST, DEPTH_RATIO, FACE_UNITS, HAND_SCORE, MEET_GAP, TURN_RATIO, r4, type Reason } from './moments-criteria.ts';
import { dist, groupOfChain, median, pointOn, referenceLength, rigSegment, type Group } from './moments-geometry.ts';
import type { readWholeBody } from './moments-inputs.ts';

const HAND_BASE = { r_hand: 112, l_hand: 91 } as const;

interface FrameMark {
  value: number;
}

interface Segment {
  chain: Chain;
  bone: string;
  part: string;
  group: Group;
  limb: boolean;
  rigLen: number;
  lens: number[];
  refFrame: number;
  refLen: number;
  ratio: number[];
}

interface PoseInput {
  frames: ReturnType<typeof personTrack>;
  n: number;
  map: JointMap;
  rest: Rest;
  S: number;
  minScore: number;
  wb: ReturnType<typeof readWholeBody> | null;
  chain: (name: string) => Chain | undefined;
}

/** Missing observations stay NaN. A measured length must yield a finite ratio. */
export function depthRatios(lens: readonly number[], bone: string, p: Problems) {
  const ref = referenceLength(lens, bone, p);
  if (ref === null) return null;
  const ratio = lens.map((l) => l / ref[0]);
  const bad = ratio.findIndex((v, i) => !Number.isNaN(lens[i]) && !Number.isFinite(v));
  if (bad >= 0) {
    p.add('MOMENTS_DEPTH', `bone "${bone}" on frame ${bad} has length ${lens[bad]}px against ${ref[0]}px; depth needs a finite ratio`);
    return null;
  }
  return { ref, ratio };
}

/** Mark pose criteria first. The fold and error readings share the same frame and missing-data records. */
export function markPose(input: PoseInput, p: Problems) {
  const { frames, n, map, rest, S, minScore, wb, chain } = input;
  const marks = new Map<string, Map<number, FrameMark>>();
  const groupsOf = new Map<string, Group[]>();
  const keyOf = (r: Reason, part: string) => `${r}\u0000${part}`;
  const mark = (r: Reason, part: string, groups: Group[], i: number, value: number) => {
    const k = keyOf(r, part);
    if (!marks.has(k)) {
      marks.set(k, new Map());
      groupsOf.set(k, groups);
    }
    marks.get(k)!.set(i, { value });
  };
  const unmeasured = new Map<string, number>();
  const miss = (what: string) => unmeasured.set(what, (unmeasured.get(what) ?? 0) + 1);
  const at = (i: number, name: string) => pointOn(frames[i]!, name, minScore);
  const medianOver = (f: (i: number) => number | null) => {
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const v = f(i);
      if (v !== null) xs.push(v);
    }
    return median(xs);
  };

  // The dancer's own units, over the whole dance.
  const faceUnit = medianOver((i) => {
    const a = at(i, 'nose');
    const b = at(i, 'neck');
    return a === null || b === null ? null : dist(a, b);
  });
  const shoulderW = medianOver((i) => {
    const a = at(i, 'r_shoulder');
    const b = at(i, 'l_shoulder');
    return a === null || b === null ? null : dist(a, b);
  });

  // TURN (unchanged from v1)
  const turnFrame0: Record<string, number> = {};
  const pairs = [
    { part: 'shoulders', a: chain('arm_r')!, b: chain('arm_l')! },
    { part: 'hips', a: chain('leg_r')!, b: chain('leg_l')! },
  ];
  for (const { part, a, b } of pairs) {
    const ra = rest.get(a.bones[0]!)!;
    const rb = rest.get(b.bones[0]!)!;
    const rigW = Math.hypot(rb.worldX - ra.worldX, rb.worldY - ra.worldY);
    const restSide = Math.sign(rb.worldX - ra.worldX);
    for (let i = 0; i < n; i++) {
      const pa = at(i, a.joints[0]!);
      const pb = at(i, b.joints[0]!);
      if (pa === null || pb === null) {
        miss(`turn ${part}`);
        continue;
      }
      const ratio = (dist(pa, pb) * S) / rigW;
      const reversed = Math.sign(pb[0] - pa[0]) === -restSide;
      if (i === 0) turnFrame0[part] = r4(ratio);
      // A reversed frame carries its ratio negated, so the moment can count them.
      if (ratio < TURN_RATIO || reversed) mark('turn', part, ['torso/head'], i, reversed ? -ratio : ratio);
    }
  }

  // DEPTH: each segment against its own median-length frame.
  const segments: Segment[] = [];
  for (const c of map.chains) {
    c.bones.forEach((bone, k) => {
      const lens: number[] = [];
      for (let i = 0; i < n; i++) {
        const pa = at(i, c.joints[k]!);
        const pb = at(i, c.joints[k + 1]!);
        lens.push(pa === null || pb === null ? NaN : dist(pa, pb));
      }
      const depth = depthRatios(lens, bone, p);
      if (depth === null) return;
      const { ref, ratio } = depth;
      const group = groupOfChain(c);
      segments.push({
        chain: c,
        bone,
        part: `${bone} (${c.joints[k]} → ${c.joints[k + 1]})`,
        group,
        limb: group !== 'torso/head',
        rigLen: rigSegment(rest, bone, c.aim[k]!),
        lens,
        refFrame: ref[1],
        refLen: ref[0],
        ratio,
      });
    });
  }
  p.throwIfAny();
  for (const s of segments) {
    s.ratio.forEach((r, i) => {
      if (Number.isNaN(r)) miss(`depth ${s.bone}`);
      else if (r < DEPTH_RATIO) mark('depth', s.part, [s.group], i, r);
    });
  }

  // ORDER
  const sideSign = Math.sign(rest.get(chain('arm_l')!.bones[0]!)!.worldX - rest.get(chain('arm_r')!.bones[0]!)!.worldX);
  for (let i = 0; i < n; i++) {
    const nose = at(i, 'nose');
    const mid = at(i, 'mid_shoulder');
    const rs = at(i, 'r_shoulder');
    const ls = at(i, 'l_shoulder');
    const wr = at(i, 'r_wrist');
    const wl = at(i, 'l_wrist');
    for (const side of ['r', 'l'] as const) {
      const w = side === 'r' ? wr : wl;
      const arm: Group = side === 'r' ? 'right arm' : 'left arm';
      if (w === null || nose === null) miss(`order ${side}_wrist face`);
      else {
        const d = dist(w, nose) / faceUnit;
        if (d <= FACE_UNITS) mark('order', `${side}_wrist over the face`, [arm, 'torso/head'], i, d);
      }
      if (w === null || mid === null) miss(`order ${side}_wrist across`);
      else {
        // Toward the other side: the subject's left for the right wrist, and the mirror.
        const past = ((side === 'r' ? 1 : -1) * sideSign * (w[0] - mid[0])) / shoulderW;
        if (past > CROSS_PAST) mark('order', `${side}_wrist across the torso`, [arm, 'torso/head'], i, past);
      }
    }
    if (wr === null || wl === null || rs === null || ls === null) miss('order hands meet');
    else {
      const low = Math.max(rs[1], ls[1]);
      const gap = dist(wr, wl) / shoulderW;
      if (wr[1] > low && wl[1] > low && gap < MEET_GAP) mark('order', 'hands meeting in front of the body', ['right arm', 'left arm'], i, gap);
    }
  }

  // HAND (candidate)
  if (wb !== null) {
    for (const [hand, base] of Object.entries(HAND_BASE)) {
      const side = hand[0]!;
      for (let i = 0; i < n; i++) {
        const w = at(i, `${side}_wrist`);
        const s = at(i, `${side}_shoulder`);
        let score = 0;
        for (let k = 0; k < 21; k++) score += wb.frames[i]![base + k]![2];
        score /= 21;
        if (w === null || s === null) {
          miss(`hand ${hand}`);
          continue;
        }
        if (w[1] < s[1] && score >= HAND_SCORE) mark('hand', `${hand} shape visible (candidate)`, [side === 'r' ? 'right arm' : 'left arm'], i, score);
      }
    }
  }

  return { marks, groupsOf, mark, unmeasured, miss, at, faceUnit, shoulderW, turnFrame0, segments };
}

export type PoseMarks = ReturnType<typeof markPose>;
