import type { CompiledDocument, RawPose } from '@rig-c/core/core';
import { physicsClockStep, readModel, poseRawAnimationEach } from '@rig-c/core/core';
import { Refusal, Problems } from './problems.ts';
import { resolve, join, basename } from 'node:path';
import { existsSync, statSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { readBuild, resolveRig, baseMotionOf, gate, restOf, slotsOf } from './rigc.ts';
import { tmpdir } from 'node:os';
import type { Pt, ClothPlant, ClothTrackDocument, ClothSwingWindow, RawFrame } from './cloth-types.ts';
import type { JointMap } from './map.ts';
import { resolveMap, pointAt } from './map.ts';
import type { ClothWindow } from './compare.ts';
import { median } from './compare.ts';
import type { Hold } from './retarget.ts';
import { hipOf, wrap } from './retarget.ts';
import { DEG, buildClothTrack } from './cloth-track.ts';
import { measureSkirtTriangles, measureSkirtPlate } from './cloth-geometry.ts';
import type { PoseSequence } from './pose.ts';
import { personTrack } from './pose.ts';
import type { Plate } from '@rig-c/core/plate';

// The array includes the initial pose as well as each advance.
const MAX_CLOTH_STEPS = 2 ** 32 - 2;

export function clothStepCount(duration: number, fps: number, animation: string, where: string): number {
  const dt = 1 / fps;
  const count = duration === 0 ? 0 : Math.max(1, Math.round(duration * fps));
  if (!(dt > 0 && Number.isFinite(physicsClockStep(dt))) || !Number.isFinite(count) || count > MAX_CLOTH_STEPS) {
    throw new Refusal([{ code: 'CLOTH_STEP', text: `${where}, animation "${animation}": ${duration}s at ${fps} fps gives dt ${dt}s and ${count} steps; required a positive finite physics clock step and at most ${MAX_CLOTH_STEPS} steps` }]);
  }
  return count;
}

export function checkClothPhysicsSteps(doc: CompiledDocument, dt: number, where: string): void {
  const names = new Set<string>();
  const p = new Problems();
  for (const { record } of doc.constraints) {
    if (record?.kind !== 'physics') continue;
    if (names.has(record.name)) p.add('CLOTH_FIT_CONSTRAINTS', `${where}: physics constraint "${record.name}" is declared twice; cloth requires a unique name for each physics state`);
    names.add(record.name);
    // Core advances by repeated subtraction. A positive step can still
    // round away completely at the scale of the sample clock.
    const elapsed = physicsClockStep(dt);
    if (!(Number.isFinite(record.step) && record.step > 0 && elapsed - record.step < elapsed)) {
      p.add('CLOTH_STEP', `${where}: physics constraint "${record.name}" on "${record.bone}" has fixed step ${record.step}s for sample dt ${dt}s; required a positive finite fixed step that decreases the remaining time ${elapsed}s`);
    } else {
      const decay = record.damping ** (60 * record.step);
      if (!Number.isFinite(decay)) {
        p.add('CLOTH_STEP', `${where}: physics constraint "${record.name}" on "${record.bone}" has damping ${record.damping} and fixed step ${record.step}s, giving per-step decay ${decay}; required a finite decay`);
      }
    }
  }
  p.throwIfAny();
}

/** Load a compiled `CompiledDocument` from `--rig`: a `.model.json`, a build directory holding `skeleton.model.json`, or a `rig.json` / directory built in a scratch directory. */
export function loadCompiledRig(rigPath: string, p: Problems): { doc: CompiledDocument; cleanup: (() => void) | null } {
  const resolved = resolve(rigPath);
  if (!existsSync(resolved)) {
    p.add('ARG_PATH', `--rig ${rigPath} does not exist`);
    p.throwIfAny();
  }
  const st = statSync(resolved);
  if (st.isFile() && resolved.endsWith('.model.json')) {
    return { doc: readModel(readFileSync(resolved, 'utf8'), resolved), cleanup: null };
  }
  if (st.isDirectory() && existsSync(join(resolved, 'skeleton.model.json')) && !existsSync(join(resolved, 'rig.json'))) {
    return { doc: readBuild(resolved), cleanup: null };
  }
  const input = resolveRig(rigPath, undefined);
  const motion = baseMotionOf(input);
  const scratch = mkdtempSync(join(tmpdir(), 'rig-pose-cloth-'));
  const g = gate(input.rig, motion, scratch, 'spine');
  if (!g.green) {
    rmSync(scratch, { recursive: true, force: true });
    throw new Refusal([{ code: 'RIG_GATE_BASE', text: `rigc build refused ${rigPath}: ${g.fails.join('; ') || g.run.out.trim()}` }]);
  }
  return { doc: readBuild(g.build), cleanup: () => rmSync(scratch, { recursive: true, force: true }) };
}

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

/**
 * Hold a joint's missing/unplaced frames in camera-normalised space from the nearest good frame
 * (last good, or first good before it), recording each held span, then apply each frame's own camera transform.
 */
function holdJointTrack(
  seq: PoseSequence,
  track: ReturnType<typeof personTrack>,
  joint: 'r_hip' | 'l_hip',
): { at: Pt[]; holds: Hold[] } | null {
  const raw: Array<Pt | string> = track.map((joints) => {
    const j = joints[joint];
    if (j === undefined || j.state === 'missing') return 'missing';
    if (j.at === undefined) return `${j.state} without a position`;
    return [j.at[0], j.at[1]];
  });
  const firstGood = raw.findIndex((x): x is Pt => typeof x !== 'string');
  if (firstGood < 0) return null;
  let last = firstGood;
  let span: Hold | null = null;
  const holds: Hold[] = [];
  const normAt: Pt[] = [];
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]!;
    if (typeof v !== 'string') {
      normAt.push(v);
      last = i;
      span = null;
      continue;
    }
    normAt.push(raw[last]! as Pt);
    if (span !== null && span.source === last && span.why === v) span.to = i;
    else {
      span = { point: joint, from: i, to: i, source: last, why: v };
      holds.push(span);
    }
  }
  const at: Pt[] = normAt.map((pt, i) => {
    const cam = seq.camera?.[i];
    return cam === undefined ? [pt[0], pt[1]] : [cam.s * pt[0] + cam.tx, cam.s * pt[1] + cam.ty];
  });
  return { at, holds };
}

/** Measure a cloth track from isolated skirt PNG frames and a pose sequence (Mode 2). */
export function measureFramesCloth(
  plates: ReadonlyArray<{ name: string; plate: Plate }>,
  seq: PoseSequence,
  poseWhere: string,
  framesWhere: string,
  opts: { person?: string; alphaMin: number; windows?: readonly ClothWindow[]; plant?: ClothPlant },
): { doc: ClothTrackDocument; windows: ClothSwingWindow[]; holds: Hold[] } {
  const p = new Problems();
  const track = personTrack(seq, opts.person, poseWhere);
  const n = seq.frames.length;
  if (plates.length !== n) {
    p.add('CLOTH_FRAMES', `--frames ${framesWhere} holds ${plates.length} PNG file(s) and ${poseWhere} ${n} frame(s); the frames are read one PNG per sequence frame, in file-name order`);
    p.throwIfAny();
  }
  const rHips = holdJointTrack(seq, track, 'r_hip');
  const lHips = holdJointTrack(seq, track, 'l_hip');
  if (rHips === null || lHips === null) {
    p.add('CLOTH_HIP', `${poseWhere}: ${rHips === null && lHips === null ? '"r_hip" and "l_hip" have positions' : rHips === null ? '"r_hip" has a position' : '"l_hip" has a position'} on no frame`);
    p.throwIfAny();
  }
  const holds: Hold[] = [...rHips!.holds, ...lHips!.holds];

  const rawFrames: RawFrame[] = [];
  plates.forEach(({ name, plate }, i) => {
    const t = seq.frames[i]!.t;
    if (plate.width !== seq.width || plate.height !== seq.height) {
      p.add('CLOTH_FRAMES', `${name} (frame ${i}) is ${plate.width}×${plate.height} and ${poseWhere} is ${seq.width}×${seq.height}; the joints are in the frames' pixels`);
      return;
    }
    const m = measureSkirtPlate(plate, opts.alphaMin, opts.plant?.half);
    if (m === null) {
      p.add('CLOTH_EMPTY_FRAME', `${name} (frame ${i}, t=${t.toFixed(3)}s) has no pixel with alpha ≥ ${opts.alphaMin} (or colour distance ≥ ${opts.alphaMin} from an opaque border background)`);
      return;
    }
    const rHip = rHips!.at[i]!;
    const lHip = lHips!.at[i]!;
    const hipX = 0.5 * (rHip[0] + lHip[0]);
    const hipY = 0.5 * (rHip[1] + lHip[1]);
    const hipW = Math.hypot(lHip[0] - rHip[0], lHip[1] - rHip[1]);
    const tiltDeg = wrap(Math.atan2(-(lHip[1] - rHip[1]), lHip[0] - rHip[0]) * DEG);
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

  const times = seq.frames.map((f) => f.t);
  const dts = times.slice(1).map((t, i) => t - times[i]!);
  const fps = dts.length === 0 ? 24 : Number((1 / median(dts)).toFixed(3));

  const built = buildClothTrack(
    rawFrames,
    {
      subject: basename(framesWhere),
      method: `png-alpha-silhouette(alpha>=${opts.alphaMin})`,
      source: framesWhere,
      fps,
      unit: 'picture px',
    },
    opts.windows,
    p,
    opts.plant,
  );
  return { ...built, holds };
}
