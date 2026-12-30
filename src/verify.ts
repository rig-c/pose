/**
 * Whether the rig lands where the pose says, measured on the gated build by
 * rig-c's own poser — not by the arithmetic that wrote the keys.
 *
 * The retarget's key formula holds for a bone that inherits rotation from its
 * parent with unit scale and no shear, and no constraint pulling it. A rig
 * outside that (an IK constraint on an arm, a scaled parent) is not refused by
 * a guess about which rigs are safe; it is posed, and the distance between the
 * aim each bone reached and the aim the pose asked for is the verdict.
 */
import { poseRawAnimation, poseRawSetup, type CompiledDocument, type RawBone } from '@rig-c/core/core';
import { aimAngle, pointAt, type JointMap } from './map.ts';
import { type Retarget, wrap } from './retarget.ts';

export { type Shear, measureShear, type FeetReading, measureFeet, type JitterRow, measureJitter, jitterLine } from './verify-motion.ts';
export { type Range, type BounceMetric, type BounceSpan, POSTURE_DETREND_HALF_WINDOW } from './verify-stats.ts';
export { type Posture, measurePosture, postureLines } from './verify-posture.ts';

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

function checkTimes(times: readonly number[], animation: string): void {
  if (!times.length) throw new Error(`POSE_LANDS: "${animation}" has no frames`);
  for (const [i, t] of times.entries()) {
    if (!Number.isFinite(t) || (i > 0 && t <= times[i - 1]!)) {
      throw new Error(`POSE_LANDS: "${animation}" frame ${i} time is ${t}, expected finite, strictly increasing times`);
    }
  }
}

/** Every bone, world, on every key frame of the animation, by rig-c's poser. */
export function poseFrames(doc: CompiledDocument, animation: string, times: readonly number[]): Array<Map<string, RawBone>> {
  checkTimes(times, animation);
  const steps = times.slice(1).map((t, i) => t - times[i]!);
  // Pose 0 is the animation applied at t = 0 only under reset 'animation' (render's walk); under 'setup' it is the setup pose (rig-c src/core/track.ts).
  const poses = poseRawAnimation(doc, animation, steps, {}, 'animation');
  return poses.map((p) => new Map(p.bones.map((b) => [b.name, b])));
}

export function measureLanding(doc: CompiledDocument, animation: string, map: JointMap, r: Retarget, posed = poseFrames(doc, animation, r.times), support?: Record<'r' | 'l', ReadonlySet<number>>): Landing[] {
  checkTimes(r.times, animation);
  if (posed.length !== r.times.length) throw new Error(`POSE_LANDS: "${animation}" has ${posed.length} poses for ${r.times.length} frames, expected one per frame and at least one frame`);
  const out: Landing[] = [];
  const lengths = new Map(doc.bones.map((b) => [b.name, b.length ?? 0]));
  const faceBones = new Set([r.face?.yaw?.bone, r.face?.pitch?.bone, r.body?.yaw?.bone].filter((b): b is string => b !== undefined));
  const faceSliderTracks = new Set([r.face?.yaw?.sliderTrack, r.face?.pitch?.sliderTrack, r.body?.yaw?.sliderTrack].filter((s): s is string => s !== undefined));
  const isFaceSlider = (c: CompiledDocument['constraints'][number]): boolean =>
    c.record?.kind === 'slider' && ((c.record.bone !== null && faceBones.has(c.record.bone)) || faceSliderTracks.has(c.name));
  const hasFaceSliders = (faceBones.size > 0 || faceSliderTracks.size > 0) && doc.constraints.some(isFaceSlider);
  const hasScaleY = doc.animations.some((a) => a.name === animation && a.timelines.bones.some((b) => b.timelines.some((t) => t.kind === 'scaley')));
  const chainPosed = hasFaceSliders || hasScaleY
    ? poseFrames(
        {
          ...doc,
          constraints: doc.constraints.filter((c) => !isFaceSlider(c)),
          animations: hasScaleY
            ? doc.animations.map((a) =>
                a.name === animation
                  ? {
                      ...a,
                      timelines: {
                        ...a.timelines,
                        bones: a.timelines.bones.map((b) => ({ ...b, timelines: b.timelines.filter((t) => t.kind !== 'scaley') })),
                      },
                    }
                  : a,
              )
            : doc.animations,
        },
        animation,
        r.times,
      )
    : posed;
  function targetOf(bone: string) {
    const track = r.targets.get(bone);
    if (track?.length !== r.times.length) throw new Error(`POSE_LANDS: "${bone}" has ${track?.length ?? 0} targets for ${r.times.length} frames`);
    return track;
  }
  for (const c of map.chains) {
    c.bones.forEach((b, k) => {
      const aim = c.aim[k]!;
      const asked = targetOf(b);
      let worst = -1;
      let frame = 0;
      chainPosed.forEach((bones, i) => {
        const reached = aimAngle(bones, lengths, b, aim);
        const e = Math.abs(wrap(reached - asked[i]!));
        if (!Number.isFinite(e) || e > worst) {
          worst = Number.isFinite(e) ? e : Infinity;
          frame = i;
        }
      });
      out.push({ bone: b, worst, frame, kind: 'angle', tolerance: ANGLE_TOLERANCE });
    });
  }
  if (r.face !== null) {
    for (const axis of ['yaw', 'pitch'] as const) {
      const ax = r.face[axis];
      if (ax === undefined || ax.sliderTrack !== undefined) continue;
      const asked = targetOf(ax.bone);
      let worst = -1;
      let frame = 0;
      posed.forEach((bones, i) => {
        const reached = aimAngle(bones, lengths, ax.bone, 'x');
        const e = Math.abs(wrap(reached - asked[i]!));
        if (!Number.isFinite(e) || e > worst) {
          worst = Number.isFinite(e) ? e : Infinity;
          frame = i;
        }
      });
      out.push({ bone: ax.bone, worst, frame, kind: 'angle', tolerance: ANGLE_TOLERANCE });
    }
  }
  const setup = new Map(poseRawSetup(doc).bones.map((b) => [b.name, b]));
  for (const [b, asked] of r.scales) {
    const s0 = setup.get(b)!;
    const len0 = Math.hypot(s0.a, s0.c);
    let worst = -1;
    let frame = 0;
    posed.forEach((bones, i) => {
      const o = bones.get(b)!;
      const e = Math.abs(Math.hypot(o.a, o.c) / len0 - asked[i]!);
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
      const o = bones.get(r.origin!.bone)!;
      const [x, y] = r.origin!.at[i]!;
      const e = Math.hypot(o.worldX - x, o.worldY - y);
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
        const got = pointAt(bones, lengths, `${bone}:tip`)!;
        const want = r.ankles!.at[side][i]!;
        const e = Math.hypot(got[0] - want[0], got[1] - want[1]);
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

export function landed(l: Landing): boolean {
  return Number.isFinite(l.worst) && l.worst >= 0 && Number.isFinite(l.tolerance) && l.worst <= l.tolerance;
}

/** #408: independent final poser comparison, including both supplied shoulder rig points. */
export function measureShoulderLanding(doc: CompiledDocument, animation: string, times: readonly number[], expected: readonly { point: string; at: readonly [number, number][] }[]): { bone: string; frame: number; t: number; worst: number; tolerance: number } {
  if (!expected.length) throw new Error(`POSE_LANDS: "${animation}" needs at least one shoulder track`);
  for (const row of expected) {
    if (row.at.length !== times.length) throw new Error(`POSE_LANDS: "${row.point}" has ${row.at.length} targets for ${times.length} frames`);
  }
  const posed = poseFrames(doc, animation, times), lengths = new Map(doc.bones.map(b => [b.name, b.length ?? 0]));
  let out = { bone: expected[0]!.point, frame: 0, t: times[0]!, worst: 0, tolerance: ORIGIN_TOLERANCE };
  for (const row of expected) posed.forEach((bones, frame) => {
    const reached = pointAt(bones, lengths, row.point), asked = row.at[frame];
    const error = reached === null || asked === undefined ? Infinity : Math.hypot(reached[0] - asked[0], reached[1] - asked[1]);
    if (!Number.isFinite(error)) out = { ...out, bone: row.point, frame, t: times[frame]!, worst: Infinity };
    else if (error > out.worst) out = { ...out, bone: row.point, frame, t: times[frame]!, worst: error };
  });
  return out;
}

/** #437: compare against a separately posed neutral shoe at the same ankle.
 * X/Y targets are q times the neutral world axes (including existing leg shear),
 * in units of setup length. No inverse solve's result supplies these targets.
 */
export function measureDepthScaleLanding(doc: CompiledDocument, animation: string, times: readonly number[], rows: readonly import('./depthscale.ts').DepthScaleSide[], feet: Record<'r' | 'l', import('./depthscale.ts').DepthFoot>): Landing[] {
  checkTimes(times, animation);
  const names = new Set(Object.values(feet).map(f => f.bone));
  const neutral: CompiledDocument = { ...doc, animations: doc.animations.map(a => a.name !== animation ? a : { ...a, timelines: { ...a.timelines, bones: a.timelines.bones.map(b => !names.has(b.name) ? b : { ...b, timelines: b.timelines.filter(t => t.kind !== 'scalex' && t.kind !== 'scaley') }) } }) };
  const steps = times.slice(1).map((t,i) => t - times[i]!);
  const reset = 'animation' as const;
  const actual = poseRawAnimation(doc, animation, steps, {}, reset), baseline = poseRawAnimation(neutral, animation, steps, {}, reset);
  const setup = new Map(poseRawSetup(doc).bones.map(b => [b.name,b]));
  const out: Landing[] = [];
  for (const row of rows) {
    const f = feet[row.side], s0 = setup.get(f.bone)!;
    const measures = ['x', 'y', 'ankle', 'sole'] as const;
    for (const measure of measures) {
      let worst = -1, frame = 0;
      actual.forEach((pose,i) => {
        const b = pose.bones.find(b => b.name === f.bone)!, n = baseline[i]!.bones.find(b => b.name === f.bone)!, q = row.values[i]!;
        let error: number;
        if (measure === 'x') error = Math.abs(Math.hypot(b.a,b.c) - q * Math.hypot(n.a,n.c)) / Math.hypot(s0.a,s0.c);
        else if (measure === 'y') error = Math.abs(Math.hypot(b.b,b.d) - q * Math.hypot(n.b,n.d)) / Math.hypot(s0.b,s0.d);
        else if (measure === 'ankle') {
          const shin = pose.bones.find(b => b.name === f.parent)!;
          const length = doc.bones.find(b => b.name === f.parent)!.length ?? 0;
          error = Math.hypot(b.worldX - shin.worldX - shin.a * length, b.worldY - shin.worldY - shin.c * length);
        }
        else {
          const y = (p: typeof pose) => p.drawn.filter(d => f.slots.includes(d.slot)).flatMap(d => d.vertices.filter((_,k) => k % 2 === 1));
          const ys = y(pose), ns = y(baseline[i]!);
          error = ys.length === 0 && ns.length === 0 ? 0 : ys.length === 0 || ns.length === 0 ? Infinity : Math.abs(Math.min(...ys) - (n.worldY + q * (Math.min(...ns) - n.worldY)));
        }
        if (!Number.isFinite(error) || error > worst) { worst = Number.isFinite(error) ? error : Infinity; frame = i; }
      });
      out.push({ bone: `${f.bone}:${measure}`, kind: measure === 'x' || measure === 'y' ? 'scale' : 'foot', worst, frame, tolerance: measure === 'x' || measure === 'y' ? SCALE_TOLERANCE : ORIGIN_TOLERANCE });
    }
  }
  return out;
}
