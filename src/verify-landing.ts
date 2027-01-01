import { poseRawSetup, type CompiledDocument, type RawBone } from '@rig-c/core/core';
import { pointAt, type JointMap } from './map.ts';
import { Refusal } from './problems.ts';
import { type Retarget, wrap } from './retarget.ts';
import { measuredAim } from './verify-aim.ts';

export interface Landing {
  bone: string;
  /** The largest |reached − asked| over the frames: degrees (an aim), world units (an origin, an ankle), or a fraction of the setup length (a scale). */
  worst: number;
  frame: number;
  /** `scale`: the bone's world x axis against its setup length times the leg scale asked (#47); `foot`: the ankle (the leg's last bone's tip) against where the keys put it. */
  kind: 'angle' | 'origin' | 'scale' | 'foot';
  /** The tolerance it is held to. */
  tolerance: number;
  /**
   * A `foot` split by `--reduce-keep-planted` (#251): `support`, the frames its side supports
   * (each support span kept dense); `off-support`, the rest. Absent: every frame, one row.
   */
  on?: 'support' | 'off-support';
}

/**
 * Tolerances, from what the writer does to a value: a rotate key is rounded to
 * 0.001° and a chain accumulates one rounding per link, rig-c stores numbers as
 * float32 (≈ 1e-5° at these magnitudes), and a key time is stored float32
 * rounded down; 0.01° and 0.01 world units sit an order above that sum for
 * chains up to ten links.
 */
export const ANGLE_TOLERANCE = 0.01;
export const ORIGIN_TOLERANCE = 0.01;
/**
 * A scale key is rounded to 1e-6 and a bone under a scaled bone takes its
 * parent's rounding too; rig-c stores float32 (≈ 6e-8 relative). 1e-4 sits
 * two orders above that.
 */
export const SCALE_TOLERANCE = 1e-4;
/**
 * An ankle sits at the end of a lever as long as the leg: each keyed rotation
 * on the way (the hip, the thigh, the shin; rounded to 0.001°, ±8.7e-6 rad)
 * moves it by up to 8.7e-6 × its setup distance from the hip's origin, so three
 * move it ≤ 2.6e-5 × that. The tolerance is the origin's plus 1e-4 × that
 * distance, about four times the sum (0.06 units on a 520-unit leg).
 */
export const FOOT_TOLERANCE_PER_UNIT = 1e-4;

export function refuseLanding(text: string): never {
  throw new Refusal([{ code: 'POSE_LANDS', text }]);
}

type Poses = Array<Map<string, RawBone>>;

/** Measure chain aims on the isolated pose and all other channels on the final pose. */
export function landingRows(
  doc: CompiledDocument, map: JointMap, r: Retarget, posed: Poses, chainPosed: Poses,
  support?: Record<'r' | 'l', ReadonlySet<number>>,
): Landing[] {
  const out: Landing[] = [];
  const lengths = new Map(doc.bones.map((b) => [b.name, b.length ?? 0]));
  function angle(bone: string, aim: string, frames: Poses): void {
    const asked = r.targets.get(bone);
    if (asked?.length !== r.times.length) refuseLanding(`"${bone}" has ${asked?.length ?? 0} targets for ${r.times.length} frames`);
    let worst = -1;
    let frame = 0;
    frames.forEach((bones, i) => {
      const reached = measuredAim(bones, lengths, bone, aim);
      const e = Math.abs(wrap(reached - asked[i]!));
      if (!Number.isFinite(e) || e > worst) {
        worst = Number.isFinite(e) ? e : Infinity;
        frame = i;
      }
    });
    out.push({ bone, worst, frame, kind: 'angle', tolerance: ANGLE_TOLERANCE });
  }
  for (const c of map.chains) {
    c.bones.forEach((bone, k) => angle(bone, c.aim[k]!, chainPosed));
  }
  if (r.face !== null) {
    for (const axis of ['yaw', 'pitch'] as const) {
      const ax = r.face[axis];
      if (ax !== undefined && ax.sliderTrack === undefined) angle(ax.bone, 'x', posed);
    }
  }
  const setup = new Map(poseRawSetup(doc).bones.map((b) => [b.name, b]));
  for (const [b, asked] of r.scales) {
    const s0 = setup.get(b)!;
    const len0 = Math.hypot(s0.a, s0.c);
    let worst = -1;
    let frame = 0;
    posed.forEach((bones, i) => {
      const o = bones.get(b);
      const e = o === undefined || !Number.isFinite(len0) ? Infinity : Math.abs(Math.hypot(o.a, o.c) / len0 - asked[i]!);
      if (!Number.isFinite(e) || e > worst) {
        worst = Number.isFinite(e) ? e : Infinity;
        frame = i;
      }
    });
    out.push({ bone: b, worst, frame, kind: 'scale', tolerance: SCALE_TOLERANCE });
  }
  if (r.origin !== null) {
    let worst = -1;
    let frame = 0;
    posed.forEach((bones, i) => {
      const o = bones.get(r.origin!.bone);
      const want = r.origin!.at[i];
      const e = o === undefined || want === undefined ? Infinity : Math.hypot(o.worldX - want[0], o.worldY - want[1]);
      if (!Number.isFinite(e) || e > worst) {
        worst = Number.isFinite(e) ? e : Infinity;
        frame = i;
      }
    });
    out.push({ bone: r.origin.bone, worst, frame, kind: 'origin', tolerance: ORIGIN_TOLERANCE });
  }
  if (r.ankles !== null) {
    const top = r.origin?.bone;
    for (const side of ['r', 'l'] as const) {
      const bone = r.ankles.bones[side];
      const s0 = setup.get(bone)!;
      const tip0: [number, number] = [s0.worldX + s0.a * (lengths.get(bone) ?? 0), s0.worldY + s0.c * (lengths.get(bone) ?? 0)];
      const h0 = top === undefined ? null : setup.get(top)!;
      const lever = h0 === null ? Math.hypot(tip0[0], tip0[1]) : Math.hypot(tip0[0] - h0.worldX, tip0[1] - h0.worldY);
      const tolerance = ORIGIN_TOLERANCE + FOOT_TOLERANCE_PER_UNIT * lever;
      const rows = support === undefined ? [{ on: undefined, worst: -1, frame: 0, n: 0 }] : (['support', 'off-support'] as const).map((on) => ({ on, worst: -1, frame: 0, n: 0 }));
      posed.forEach((bones, i) => {
        const got = pointAt(bones, lengths, `${bone}:tip`);
        const want = r.ankles!.at[side][i];
        const e = got === null || want === undefined ? Infinity : Math.hypot(got[0] - want[0], got[1] - want[1]);
        const row = support === undefined ? rows[0]! : rows[support[side].has(i) ? 0 : 1]!;
        row.n++;
        if (!Number.isFinite(e) || e > row.worst) {
          row.worst = Number.isFinite(e) ? e : Infinity;
          row.frame = i;
        }
      });
      for (const x of rows) {
        if (x.n === 0) continue;
        out.push({ bone: `${bone}:tip`, worst: x.worst, frame: x.frame, kind: 'foot', tolerance, ...(x.on === undefined ? {} : { on: x.on }) });
      }
    }
  }
  return out;
}
