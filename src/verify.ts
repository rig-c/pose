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
import { pointAt, type JointMap } from './map.ts';
import type { Retarget } from './retarget.ts';
import { type Landing, ORIGIN_TOLERANCE, SCALE_TOLERANCE, landingRows, refuseLanding } from './verify-landing.ts';

export { type Landing, ANGLE_TOLERANCE, ORIGIN_TOLERANCE, SCALE_TOLERANCE, FOOT_TOLERANCE_PER_UNIT } from './verify-landing.ts';

export { type Shear, measureShear, type FeetReading, measureFeet, type JitterRow, measureJitter, jitterLine } from './verify-motion.ts';
export { type Range, type BounceMetric, type BounceSpan, POSTURE_DETREND_HALF_WINDOW } from './verify-stats.ts';
export { type Posture, measurePosture } from './verify-posture.ts';
export { postureLines } from './verify-posture-lines.ts';

function checkTimes(times: readonly number[], animation: string): void {
  if (!times.length) refuseLanding(`"${animation}" has no frames`);
  for (const [i, t] of times.entries()) {
    if (!Object.hasOwn(times, i) || !Number.isFinite(t) || (i > 0 && t <= times[i - 1]!)) {
      refuseLanding(`"${animation}" frame ${i} time is ${t}, expected finite, strictly increasing times`);
    }
    if (i > 0 && !Number.isFinite(t - times[i - 1]!)) {
      refuseLanding(`"${animation}" frame ${i} step from ${times[i - 1]} to ${t} overflows, expected a finite interval`);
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
  if (posed.length !== r.times.length) refuseLanding(`"${animation}" has ${posed.length} poses for ${r.times.length} frames, expected one per frame and at least one frame`);
  for (let i = 0; i < posed.length; i++) {
    if (!Object.hasOwn(posed, i) || posed[i] === undefined) refuseLanding(`"${animation}" frame ${i} has no pose, expected one per frame`);
  }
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
  return landingRows(doc, map, r, posed, chainPosed, support);
}

export function landed(l: Landing): boolean {
  return Number.isFinite(l.worst) && l.worst >= 0 && Number.isFinite(l.tolerance) && l.worst <= l.tolerance;
}

/** #408: independent final poser comparison, including both supplied shoulder rig points. */
export function measureShoulderLanding(doc: CompiledDocument, animation: string, times: readonly number[], expected: readonly { point: string; at: readonly [number, number][] }[]): { bone: string; frame: number; t: number; worst: number; tolerance: number } {
  if (!expected.length) refuseLanding(`"${animation}" needs at least one shoulder track`);
  for (const row of expected) {
    if (row.at.length !== times.length) refuseLanding(`"${row.point}" has ${row.at.length} targets for ${times.length} frames`);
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
