import { poseRawSetup, type CompiledDocument, type RawBone } from '@rig-c/core/core';
import { type Body18 } from './joints.ts';
import { pointAt, type Chain, type JointMap } from './map.ts';
import { type Joint } from './pose.ts';
import { type Retarget, meanSecondDiff, pictureAngle, pointOn, wrap } from './retarget.ts';
import { DEG, rangeOf, medianOf } from './verify-stats.ts';

/**
 * How a scaled bone, or a bone under one, has its art distorted: the angle
 * between its world x and y axes less 90° (shear), and each world axis's length
 * against setup (a foot under a scaled shin is squashed along the shin). A
 * reading, not a gate: rig-c's `scalex` on a bone reaches every bone below it.
 */
export interface Shear {
  bone: string;
  /** Worst |angle(x, y) − 90°|, degrees, and its frame. */
  shear: number;
  frame: number;
  /** The world x and y axes' lengths over setup's: lowest and highest over the frames. */
  x: [number, number];
  y: [number, number];
}

export function measureShear(doc: CompiledDocument, posed: Array<Map<string, RawBone>>, scaled: Iterable<string>): Shear[] {
  const setup = new Map(poseRawSetup(doc).bones.map((b) => [b.name, b]));
  const under = new Set<string>(scaled);
  for (const b of doc.bones) if (b.parent !== undefined && b.parent !== null && under.has(b.parent)) under.add(b.name);
  const out: Shear[] = [];
  for (const b of doc.bones) {
    if (!under.has(b.name)) continue;
    const s0 = setup.get(b.name)!;
    const x0 = Math.hypot(s0.a, s0.c);
    const y0 = Math.hypot(s0.b, s0.d);
    let shear = -1;
    let frame = 0;
    const xs: number[] = [];
    const ys: number[] = [];
    posed.forEach((bones, i) => {
      const o = bones.get(b.name)!;
      const e = Math.abs(wrap((Math.atan2(o.d, o.b) - Math.atan2(o.c, o.a)) * (180 / Math.PI) - 90));
      if (e > shear) {
        shear = e;
        frame = i;
      }
      xs.push(Math.hypot(o.a, o.c) / x0);
      ys.push(Math.hypot(o.b, o.d) / y0);
    });
    const rx = rangeOf(xs);
    const ry = rangeOf(ys);
    out.push({ bone: b.name, shear, frame, x: [rx.min, rx.max], y: [ry.min, ry.max] });
  }
  return out;
}

/**
 * The feet on the posed build (#43, #47), outside the jumps read off the
 * reference: the lowest ankle's vertical range, and per support span, the
 * supporting ankle's vertical range and horizontal drift — in world units and
 * in that side's leg length (the median, over the frames, of its thigh's origin
 * to its ankle).
 */
export interface FeetReading {
  legLength: { r: number; l: number };
  /** The lowest ankle's world y range over the frames outside jumps. */
  lowest: { range: number; legs: number; frames: number };
  /** Per support span: the supporting ankle's ranges outside jumps. */
  plants: Array<{ side: 'r' | 'l'; frames: [number, number]; vertical: number; horizontal: number; verticalLegs: number; horizontalLegs: number }>;
}

export function measureFeet(posed: Array<Map<string, RawBone>>, lengths: ReadonlyMap<string, number>, r: Retarget, legs: { r: { root: string; ankle: string }; l: { root: string; ankle: string } }): FeetReading | null {
  if (r.feet === null) return null;
  const tip = (bones: Map<string, RawBone>, side: 'r' | 'l') => pointAt(bones, lengths, `${legs[side].ankle}:tip`)!;
  const legLength = { r: 0, l: 0 };
  for (const side of ['r', 'l'] as const) {
    legLength[side] = medianOf(posed.map((bones) => {
      const a = tip(bones, side);
      const o = bones.get(legs[side].root)!;
      return Math.hypot(a[0] - o.worldX, a[1] - o.worldY);
    }));
  }
  const jump = new Set<number>();
  for (const [a, b] of r.feet.jumps) for (let i = a; i <= b; i++) jump.add(i);
  const ys: number[] = [];
  posed.forEach((bones, i) => {
    if (jump.has(i)) return;
    ys.push(Math.min(tip(bones, 'r')[1], tip(bones, 'l')[1]));
  });
  const lr = rangeOf(ys);
  const mean = (legLength.r + legLength.l) / 2;
  const plants = r.feet.supports.map((s) => {
    const xs: number[] = [];
    const yy: number[] = [];
    for (let i = s.frames[0]; i <= s.frames[1]; i++) {
      const a = tip(posed[i]!, s.side);
      xs.push(a[0]);
      yy.push(a[1]);
    }
    const v = rangeOf(yy).range;
    const h = rangeOf(xs).range;
    return { side: s.side, frames: s.frames, vertical: v, horizontal: h, verticalLegs: v / legLength[s.side], horizontalLegs: h / legLength[s.side] };
  });
  return { legLength, lowest: { range: lr.range, legs: lr.range / mean, frames: ys.length }, plants };
}

/**
 * One keyed bone's jitter against its map pair's (rig-c/pose#236): the mean
 * |second difference| of its local rotation as rig-c's poser posed the gated
 * build — its world matrix in its parent's axes, P⁻¹C, so a rotate key's value
 * up to a constant — against the same figure of its pair's picture angle, less
 * the pair of the nearest keyed bone above it (as the rig's local rotation is
 * against its parent). Both are read on the same triples: three consecutive
 * frames on which every pose point the two pairs need is good.
 */
export interface JitterRow {
  bone: string;
  chain: string;
  joints: [string, string];
  /** The nearest keyed bone above it, whose pair the pose's local angle is read against; null at the top. */
  against: string | null;
  /** °/frame², rounded to 1e-4; null when no triple was read. */
  rig: number | null;
  pair: number | null;
  /** rig ÷ pair; null when either is unread or the pair is still (its figure rounds to 0). */
  ratio: number | null;
  triples: number;
  /** Whether the bone is aimed by a `reach` chain. */
  reach: boolean;
}

/** #236: a JITTER row for every bone a chain keys with a rotate track, in map order (a face or body dial bone excepted: its key drives a slider, not a pair). */
export function measureJitter(posed: ReadonlyArray<ReadonlyMap<string, RawBone>>, map: JointMap, r: Retarget, frames: ReadonlyArray<Partial<Record<Body18, Joint>>>, minScore: number): JitterRow[] {
  const dials = new Set([r.face?.yaw?.bone, r.face?.pitch?.bone, r.body?.yaw?.bone].filter((b): b is string => b !== undefined));
  const rotated = new Set(r.animation.tracks.filter((tr) => 'bone' in tr && tr.property === 'rotate').map((tr) => ('bone' in tr ? tr.bone : '')));
  const pairs = new Map<string, { chain: Chain; joints: [string, string] }>();
  for (const c of map.chains) {
    c.bones.forEach((b, k) => {
      if (k + 1 >= c.joints.length || dials.has(b) || !rotated.has(b) || pairs.has(b)) return;
      pairs.set(b, { chain: c, joints: [c.joints[k]!, c.joints[k + 1]!] });
    });
  }
  const n = Math.min(posed.length, frames.length);
  const at = (i: number, j: string): [number, number] | null => {
    const v = pointOn(frames[i]!, j, minScore);
    return typeof v === 'string' ? null : v;
  };
  const pairAngle = (b: string, i: number): number | null => {
    const [j0, j1] = pairs.get(b)!.joints;
    const p0 = at(i, j0);
    const p1 = at(i, j1);
    return p0 === null || p1 === null || (p0[0] === p1[0] && p0[1] === p1[1]) ? null : pictureAngle(p0, p1);
  };
  const out: JitterRow[] = [];
  for (const [b, { chain, joints }] of pairs) {
    let against: string | null = null;
    const first = posed[0]?.get(b);
    for (let a = first?.parent ?? null; a !== null; a = posed[0]!.get(a)?.parent ?? null) {
      if (pairs.has(a)) {
        against = a;
        break;
      }
    }
    const rig: number[] = [];
    const pose: number[] = [];
    const good: boolean[] = [];
    for (let i = 0; i < n; i++) {
      const bone = posed[i]!.get(b)!;
      const parent = bone.parent === null ? undefined : posed[i]!.get(bone.parent);
      rig.push(parent === undefined ? Math.atan2(bone.c, bone.a) * DEG : localAngle(parent, bone));
      const own = pairAngle(b, i);
      const up = against === null ? 0 : pairAngle(against, i);
      good.push(own !== null && up !== null);
      pose.push(own === null || up === null ? 0 : wrap(own - up));
    }
    const ok = (i: number) => good[i] === true;
    const jr = meanSecondDiff([rig], ok);
    const jp = meanSecondDiff([pose], ok);
    const r4 = (v: number | null) => (v === null ? null : Math.round(v * 10000) / 10000);
    out.push({
      bone: b,
      chain: chain.name,
      joints,
      against,
      rig: r4(jr.value),
      pair: r4(jp.value),
      // A pair whose figure rounds to 0 is still: a ratio over its float noise would name nothing.
      ratio: jr.value === null || jp.value === null || r4(jp.value) === 0 ? null : Number((jr.value / jp.value).toFixed(3)),
      triples: jr.triples,
      reach: chain.reach,
    });
  }
  return out;
}

/** A bone's rotation in its parent's axes, degrees: the angle of P⁻¹C's x axis. */
function localAngle(p: RawBone, c: RawBone): number {
  const det = p.a * p.d - p.b * p.c;
  if (det === 0) return Math.atan2(c.c, c.a) * DEG;
  const la = (p.d * c.a - p.b * c.c) / det;
  const lc = (-p.c * c.a + p.a * c.c) / det;
  return Math.atan2(lc, la) * DEG;
}

/** The `JITTER` line of one keyed bone (#236). */
export function jitterLine(j: JitterRow): string {
  const f = (v: number | null) => (v === null ? 'not measured' : `${v.toFixed(4)}°/f²`);
  const vs = j.against === null ? `the pair's angle` : `the pair's angle against "${j.against}"'s pair`;
  if (j.triples === 0) return `bone "${j.bone}" (chain "${j.chain}", ${j.joints[0]} → ${j.joints[1]}${j.reach ? ', reach' : ''}): not measured — no three consecutive frames on which the pose points of ${vs} are good`;
  const ratio = j.ratio === null ? (j.pair === 0 ? ' — the pair is still' : '') : ` (${j.ratio.toFixed(2)}×)`;
  return `bone "${j.bone}" (chain "${j.chain}", ${j.joints[0]} → ${j.joints[1]}${j.reach ? ', reach' : ''}): mean |Δ²| of the keyed local rotation as posed ${f(j.rig)} against ${vs} ${f(j.pair)}${ratio}, over ${j.triples} frame triple(s); a reading`;
}
