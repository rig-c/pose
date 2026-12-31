import type { CompiledDocument, RawPose } from '@rig-c/core/core';
import { physicsClockStep, poseRawAnimationEach } from '@rig-c/core/core';
import { Problems } from './problems.ts';
import { basename } from 'node:path';
import { restOf, slotsOf } from './rigc.ts';
import type { Pt, ClothPlant, ClothTrackDocument, ClothSwingWindow, RawFrame } from './cloth-types.ts';
import type { JointMap } from './map.ts';
import { resolveMap, pointAt } from './map.ts';
import type { ClothWindow } from './compare.ts';
import { hipOf, wrap } from './retarget.ts';
import { DEG, buildClothTrack } from './cloth-track.ts';
import { measureSkirtTriangles } from './cloth-geometry.ts';
import { clothStepCount, checkClothPhysicsSteps } from './cloth-clock.ts';

/** Pose one frame's skirt slots into y-down triangles and vertices. */
export function poseSkirtFrame(pose: RawPose, slotSet: ReadonlySet<string>): { triangles: Array<[Pt, Pt, Pt]>; vertices: Pt[] } {
  const triangles: Array<[Pt, Pt, Pt]> = [];
  const vertices: Pt[] = [];
  for (const d of pose.drawn) {
    if (!slotSet.has(d.slot)) continue;
    const pts: Pt[] = [];
    for (let k = 0; k + 1 < d.vertices.length; k += 2) {
      const pt: Pt = [d.vertices[k]!, -d.vertices[k + 1]!];
      pts.push(pt);
      vertices.push(pt);
    }
    for (let k = 0; k + 2 < d.triangles.length; k += 3) {
      const a = pts[d.triangles[k]!];
      const b = pts[d.triangles[k + 1]!];
      const c = pts[d.triangles[k + 2]!];
      if (a !== undefined && b !== undefined && c !== undefined) triangles.push([a, b, c]);
    }
  }
  return { triangles, vertices };
}

/** Measure a cloth track from a compiled rig or rig directory (Mode 1). */
export function measureRigCloth(
  doc: CompiledDocument,
  map: JointMap,
  mapWhere: string,
  opts: { rigWhere: string; animation: string; skirtSlots: readonly string[]; fps: number; windows?: readonly ClothWindow[]; plant?: ClothPlant },
): { doc: ClothTrackDocument; windows: ClothSwingWindow[] } {
  const p = new Problems();
  const rest = restOf(doc);
  const slots = slotsOf(doc);
  resolveMap(map, rest, mapWhere, slots);

  const hips = hipOf(map);
  if ('problem' in hips) {
    p.add('CLOTH_HIP', `${mapWhere}: ${hips.problem}`);
  }
  const declaredSlots = doc.slots.map((s) => s.name);
  const missingSlots = opts.skirtSlots.filter((s) => !declaredSlots.includes(s));
  if (missingSlots.length > 0) {
    p.add('CLOTH_SLOT', `--skirt-slots names ${missingSlots.map((s) => `"${s}"`).join(', ')}, which ${opts.rigWhere} does not have; its slots are ${declaredSlots.length === 0 ? 'none' : declaredSlots.join(', ')}`);
  }
  const anim = doc.animations.find((a) => a.name === opts.animation);
  if (anim === undefined) {
    const names = doc.animations.map((a) => a.name);
    p.add('CLOTH_ANIMATION', `${opts.rigWhere} has no animation "${opts.animation}"; its animations are ${names.length === 0 ? 'none' : names.join(', ')}`);
  } else if (!(anim.timelines.duration > 0)) {
    p.add('CLOTH_ANIMATION', `animation "${opts.animation}" in ${opts.rigWhere} has duration ${anim.timelines.duration} s; a cloth track needs a non-zero duration`);
  }
  p.throwIfAny();

  const duration = anim!.timelines.duration;
  const stepCount = clothStepCount(duration, opts.fps, opts.animation, opts.rigWhere);
  const dt = 1 / opts.fps;
  checkClothPhysicsSteps(doc, dt, opts.rigWhere);
  const steps = Array.from({ length: stepCount }, () => dt);
  const poses: RawPose[] = [];
  poseRawAnimationEach(doc, opts.animation, steps, {}, 'animation', (pose) => poses.push(pose), opts.plant?.clock ?? physicsClockStep);
  const lengths = new Map(doc.bones.map((b) => [b.name, b.length ?? 0]));
  const slotSet = new Set(opts.skirtSlots);
  const [rSpec, lSpec] = (hips as { joints: [string, string]; points: [string, string] }).joints[0] === 'r_hip'
    ? (hips as { points: [string, string] }).points
    : [(hips as { points: [string, string] }).points[1], (hips as { points: [string, string] }).points[0]];

  const rawFrames: RawFrame[] = [];
  poses.forEach((pose, i) => {
    const t = i / opts.fps;
    const bones = new Map(pose.bones.map((b) => [b.name, b]));
    const pr = pointAt(bones, lengths, rSpec);
    const pl = pointAt(bones, lengths, lSpec);
    if (pr === null || pl === null) {
      p.add('CLOTH_HIP', `frame ${i} (t=${t.toFixed(3)}s): hip point ${pr === null ? `"${rSpec}"` : `"${lSpec}"`} could not be posed`);
      return;
    }
    // Convert Spine y-up world coordinates to y-down.
    const rHip: Pt = [pr[0], -pr[1]];
    const lHip: Pt = [pl[0], -pl[1]];
    const hipX = 0.5 * (rHip[0] + lHip[0]);
    const hipY = 0.5 * (rHip[1] + lHip[1]);
    const hipW = Math.hypot(lHip[0] - rHip[0], lHip[1] - rHip[1]);
    const tiltDeg = wrap(Math.atan2(-(lHip[1] - rHip[1]), lHip[0] - rHip[0]) * DEG);

    const { triangles, vertices } = poseSkirtFrame(pose, slotSet);
    const m = measureSkirtTriangles(triangles, vertices, opts.plant?.half, `${opts.rigWhere}, frame ${i} (t=${t}s), slot(s) ${opts.skirtSlots.join(', ')}`);
    if (m === null) {
      p.add('CLOTH_EMPTY_FRAME', `frame ${i} (t=${t.toFixed(3)}s): slot(s) ${opts.skirtSlots.map((s) => `"${s}"`).join(', ')} drew no vertices`);
      return;
    }
    rawFrames.push({
      i,
      t,
      hipX,
      hipY,
      hipW,
      tiltDeg,
      hemL: m.hemL,
      hemR: m.hemR,
      hemLY: m.hemLY,
      hemRY: m.hemRY,
      hemBandCx: m.hemBandCx,
      skirtCx: m.skirtCx,
      skirtTop: m.skirtTop,
      skirtBottom: m.skirtBottom,
    });
  });
  p.throwIfAny();

  return buildClothTrack(
    rawFrames,
    {
      subject: `${basename(opts.rigWhere)}:${opts.animation}`,
      method: `rigc-core-posed-slots(${opts.skirtSlots.join(',')})`,
      source: opts.rigWhere,
      fps: opts.fps,
      unit: 'rig world units',
    },
    opts.windows,
    p,
    opts.plant,
  );
}
