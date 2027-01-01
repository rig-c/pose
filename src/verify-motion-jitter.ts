import type { RawBone } from '@rig-c/core/core';
import { isBody18, POINT_NAMES, VIRTUAL, type Body18 } from './joints.ts';
import type { Chain, JointMap } from './map-model.ts';
import type { Joint } from './pose-model.ts';
import { meanSecondDiff, wrap } from './retarget-angles.ts';
import { pictureAngle } from './retarget-geometry.ts';
import { pointOn } from './retarget-points.ts';
import type { Retarget } from './retarget-types.ts';
import { DEG } from './verify-stats.ts';
import { boneAt, checkPoses, dense, refuse } from './verify-motion-checks.ts';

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
  checkPoses(posed, 'JITTER');
  dense(frames, 'JITTER picture frames', posed.length);
  dense(map.chains, 'JITTER chains');
  dense(r.animation.tracks, 'JITTER tracks');
  if (!Number.isFinite(minScore) || minScore < 0) refuse(`JITTER minimum score is ${minScore}, expected a finite nonnegative score`);
  const dials = new Set([r.face?.yaw?.bone, r.face?.pitch?.bone, r.body?.yaw?.bone].filter((b): b is string => b !== undefined));
  const rotated = new Set<string>();
  for (const tr of r.animation.tracks) {
    if (tr.property !== 'rotate') continue;
    if (!Object.hasOwn(tr, 'bone') || typeof tr.bone !== 'string') refuse('JITTER rotate track has no bone, expected a named bone');
    rotated.add(tr.bone);
  }
  const pairs = new Map<string, { chain: Chain; joints: [string, string] }>();
  for (const c of map.chains) {
    dense(c.bones, `JITTER chain "${c.name}" bones`);
    dense(c.joints, `JITTER chain "${c.name}" joints`, c.bones.length + 1);
    if (!c.bones.length) refuse(`JITTER chain "${c.name}" needs at least one bone`);
    for (const j of c.joints) {
      if (!POINT_NAMES.includes(j)) refuse(`JITTER chain "${c.name}" names "${j}", expected a body or virtual point`);
    }
    c.bones.forEach((b, k) => {
      if (dials.has(b) || !rotated.has(b) || pairs.has(b)) return;
      pairs.set(b, { chain: c, joints: [c.joints[k]!, c.joints[k + 1]!] });
    });
  }
  const at = (i: number, j: string): [number, number] | null => {
    const frame = frames[i]!;
    const sources: readonly Body18[] = isBody18(j) ? [j] : VIRTUAL[j]!;
    for (const name of sources) {
      if (!Object.hasOwn(frame, name)) return null;
      const score = frame[name]?.score;
      if (score !== undefined && !Number.isFinite(score)) refuse(`JITTER point "${name}" frame ${i} has score ${score}, expected a finite score`);
    }
    const v = pointOn(frame, j, minScore);
    if (typeof v === 'string') return null;
    if (!Number.isFinite(v[0]) || !Number.isFinite(v[1])) refuse(`JITTER point "${j}" frame ${i} is [${v}], expected finite coordinates`);
    return v;
  };
  const pairAngle = (b: string, i: number): number | null => {
    const [j0, j1] = pairs.get(b)!.joints;
    const p0 = at(i, j0);
    const p1 = at(i, j1);
    if (p0 === null || p1 === null || (p0[0] === p1[0] && p0[1] === p1[1])) return null;
    if (!Number.isFinite(p1[0] - p0[0]) || !Number.isFinite(p1[1] - p0[1])) {
      refuse(`JITTER bone "${b}" frame ${i} has points [${p0}], [${p1}], expected a finite difference`);
    }
    return pictureAngle(p0, p1);
  };
  const out: JitterRow[] = [];
  for (const [b, { chain, joints }] of pairs) {
    let against: string | null = null;
    const first = boneAt(posed[0]!, b, 0);
    const seen = new Set([b]);
    for (let a = first.parent; a !== null; a = boneAt(posed[0]!, a, 0).parent) {
      if (seen.has(a)) refuse(`JITTER bone "${b}" repeats parent "${a}" on frame 0, expected an acyclic hierarchy`);
      seen.add(a);
      if (against === null && pairs.has(a)) against = a;
    }
    const rig: number[] = [];
    const pose: number[] = [];
    const good: boolean[] = [];
    for (const [i, bones] of posed.entries()) {
      const bone = boneAt(bones, b, i);
      if (bone.parent !== first.parent) refuse(`JITTER bone "${b}" frame ${i} has parent "${bone.parent}", expected "${first.parent}"`);
      const parent = bone.parent === null ? null : boneAt(bones, bone.parent, i);
      rig.push(localAngle(parent, bone, i));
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
function localAngle(p: RawBone | null, c: RawBone, i: number): number {
  let x = c.a, y = c.c;
  if (p !== null) {
    const det = p.a * p.d - p.b * p.c;
    if (!Number.isFinite(det) || det === 0) {
      refuse(`JITTER bone "${c.name}" frame ${i} parent "${p.name}" has determinant ${det}, expected a finite nonzero determinant`);
    }
    x = (p.d * c.a - p.b * c.c) / det;
    y = (-p.c * c.a + p.a * c.c) / det;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) refuse(`JITTER bone "${c.name}" frame ${i} has local x axis [${x},${y}], expected finite coordinates`);
  return Math.atan2(y, x) * DEG;
}

/** The `JITTER` line of one keyed bone (#236). */
export function jitterLine(j: JitterRow): string {
  const f = (v: number | null) => (v === null ? 'not measured' : `${v.toFixed(4)}°/f²`);
  const vs = j.against === null ? `the pair's angle` : `the pair's angle against "${j.against}"'s pair`;
  if (j.triples === 0) return `bone "${j.bone}" (chain "${j.chain}", ${j.joints[0]} → ${j.joints[1]}${j.reach ? ', reach' : ''}): not measured — no three consecutive frames on which the pose points of ${vs} are good`;
  const ratio = j.ratio === null ? (j.pair === 0 ? ' — the pair is still' : '') : ` (${j.ratio.toFixed(2)}×)`;
  return `bone "${j.bone}" (chain "${j.chain}", ${j.joints[0]} → ${j.joints[1]}${j.reach ? ', reach' : ''}): mean |Δ²| of the keyed local rotation as posed ${f(j.rig)} against ${vs} ${f(j.pair)}${ratio}, over ${j.triples} frame triple(s); a reading`;
}
