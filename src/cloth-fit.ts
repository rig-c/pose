import { median, CLOTH } from './compare.ts';
import { Refusal, Problems } from './problems.ts';
import { readClothForFit, referenceWindows, scoreWindows } from './cloth-fit-windows.ts';
import { fitCandidates, selectFit, type EvaluatedCandidate } from './cloth-fit-candidates.ts';
import type { FitSkirtPhysicsOptions, ClothFitResult } from './cloth-types.ts';
import type { CompiledDocument, RawPose } from '@rig-c/core/core';
import { poseRawAnimationEach, physicsClockStep } from '@rig-c/core/core';
import type { JointMap } from './map.ts';
import { pointAt } from './map.ts';
import { discoverSkirtPhysics, SKIRT_PHYSICS_GRID } from './cloth-physics.ts';
import { checkPhysicsValues, FITTED_PHYSICS_PROPS } from './cloth-physics-values.ts';
import { hipOf, wrap } from './retarget.ts';
import { clothStepCount, checkClothPhysicsSteps, poseSkirtFrame } from './cloth-measure.ts';
import { countFoldedTriangles } from './cloth-folds.ts';
import { fitTimelines } from './cloth-fit-timelines.ts';
import { fitSetup, ownFitAttachments } from './cloth-fit-setup.ts';
import { measureSkirtTriangles } from './cloth-geometry.ts';

/**
 * Fit the skirt's physics constraints on `input` (animation `opts.animation`) against a reference
 * `rig-c-cloth-track/0` (`refText` from `refWhere`). Pure in-memory search over Candidate 0 (the rig's
 * own setup values) and `opts.grid ?? SKIRT_PHYSICS_GRID` using `poseRawAnimationEach(..., physicsClockStep)`.
 */
export function fitSkirtPhysics(
  input: CompiledDocument,
  map: JointMap,
  mapWhere: string,
  refText: string,
  refWhere: string,
  opts: FitSkirtPhysicsOptions,
): ClothFitResult {
  const ref = readClothForFit(refText, refWhere);
  const p = new Problems();
  const windows = opts.windows !== undefined && opts.windows.length > 0 ? opts.windows : ref.windows;
  if (!Array.isArray(windows)) {
    p.add('CLOTH_FIT_WINDOWS', `${refWhere}: windows must be an array of named time intervals`);
    p.throwIfAny();
  }
  if (windows.length === 0) {
    p.add(
      'CLOTH_FIT_WINDOWS',
      `--cloth-track ${refWhere} carries no "skirtSwing" windows and --cloth-windows was not given; pass --cloth-windows <t0-t1,...> or measure the reference track with rig-pose cloth --windows <t0-t1,...>`,
    );
  }
  const windowNames = new Set<string>();
  for (const [i, w] of windows.entries()) {
    if (!Object.hasOwn(windows, i) || w == null) {
      p.add('CLOTH_FIT_WINDOWS', `${refWhere}: window at index ${i} is missing; expected a named time interval`);
      continue;
    }
    const missing = ['name', 'from', 'to'].find(key => !Object.hasOwn(w, key));
    if (missing !== undefined || typeof w.name !== 'string') {
      p.add('CLOTH_FIT_WINDOWS', `${refWhere}: window at index ${i} lacks an explicit ${missing ?? 'string name'}; expected a named time interval`);
      continue;
    }
    if (w.name.trim() === '') {
      p.add('CLOTH_FIT_WINDOWS', `${refWhere}: window at index ${i} has a blank name; expected a non-empty name`);
      continue;
    }
    if (windowNames.has(w.name)) p.add('CLOTH_FIT_WINDOWS', `${refWhere}: window "${w.name}" occurs twice; each report window needs a unique name`);
    windowNames.add(w.name);
    if (!Number.isFinite(w.from) || !Number.isFinite(w.to) || w.from < 0 || w.to <= w.from) {
      p.add('CLOTH_FIT_WINDOWS', `${refWhere}: window "${w.name}" is ${w.from}–${w.to}s; expected finite times with 0 ≤ start < end`);
    }
  }
  p.throwIfAny();

  const doc = ownFitAttachments(input);
  const { slots: skirtSlots, constraints: discovered } = discoverSkirtPhysics(doc, map, opts.skirtSlots, opts.rigWhere);
  const hips = hipOf(map);
  if ('problem' in hips) {
    p.add('CLOTH_HIP', `${mapWhere}: ${hips.problem}`);
  }
  // The poser resolves each walk by name, so a duplicate would step the first clip twice.
  const animationNames = new Set<string>();
  for (const [i, a] of doc.animations.entries()) {
    if (!Object.hasOwn(doc.animations, i) || a == null) {
      p.add('CLOTH_ANIMATION', `${opts.rigWhere}: animation at index ${i} is missing; the fold check needs every animation`);
      continue;
    }
    if (animationNames.has(a.name)) p.add('CLOTH_ANIMATION', `${opts.rigWhere}: animation "${a.name}" occurs twice; the fold check needs unique animation names`);
    animationNames.add(a.name);
    if (a.name !== opts.animation && !(a.timelines.duration >= 0)) {
      p.add('CLOTH_ANIMATION', `animation "${a.name}" in ${opts.rigWhere} has duration ${a.timelines.duration} s; the fold check needs a non-negative duration`);
    }
  }
  const animIndex = doc.animations.findIndex((a) => a?.name === opts.animation);
  if (animIndex < 0) {
    const names = doc.animations.map((a) => a?.name);
    p.add('CLOTH_ANIMATION', `${opts.rigWhere} has no animation "${opts.animation}"; its animations are ${names.length === 0 ? 'none' : names.join(', ')}`);
  } else if (!(doc.animations[animIndex]!.timelines.duration > 0)) {
    p.add('CLOTH_ANIMATION', `animation "${opts.animation}" in ${opts.rigWhere} has duration ${doc.animations[animIndex]!.timelines.duration} s; a cloth fit needs a non-zero duration`);
  }
  p.throwIfAny();

  const anim = doc.animations[animIndex]!;
  const fps = ref.fps;
  const duration = anim.timelines.duration;
  const stepCount = clothStepCount(duration, fps, opts.animation, opts.rigWhere);
  const dt = 1 / fps;
  checkClothPhysicsSteps(doc, dt, opts.rigWhere);
  const nRig = stepCount + 1;
  const refWindows = referenceWindows(ref, windows, refWhere, opts.animation, duration, nRig);

  const slotSet = new Set(skirtSlots);
  const { setupSignsByAttachment, setupRelDegByBone } = fitSetup(doc, slotSet, discovered);
  const lengths = new Map(doc.bones.map((b) => [b.name, b.length ?? 0]));
  const [rSpec, lSpec] = (hips as { joints: [string, string]; points: [string, string] }).joints[0] === 'r_hip'
    ? (hips as { points: [string, string] }).points
    : [(hips as { points: [string, string] }).points[1], (hips as { points: [string, string] }).points[0]];

  // Build Candidate 0 (rig's own setup values) + grid candidates (1 .. grid.length).
  const candidateDefs = checkedCandidates(discovered, opts);
  const withTimelines = fitTimelines(doc, discovered, opts.rigWhere);
  const stepsByAnim = doc.animations.map((a, i) =>
    Array.from({ length: i === animIndex ? stepCount : clothStepCount(a.timelines.duration, fps, a.name, opts.rigWhere) }, () => dt),
  );

  let rigHipWidth = 0;
  let originX = 0;
  let hipSeries: number[] = [];
  let renStroke: number = CLOTH.stroke;

  const evaluated: EvaluatedCandidate[] = [];
  const skirtLabel = skirtSlots.join(', ');
  const bones = new Map<string, RawPose['bones'][number]>();
  const round5 = (v: number): number => {
    const r = Number(v.toFixed(5));
    return Object.is(r, -0) ? 0 : r;
  };

  for (const def of candidateDefs) {
    const docCandidate = withTimelines(def);
    const rawHipX: number[] = [];
    const rawHipW: number[] = [];
    const rawHemMidWorld: number[] = [];
    let foldFrames = 0;
    let worstTriangles = 0;
    let maxLinkDeg = 0;

    const checkPoseFolds = (pose: RawPose) => {
      let frameFolded = 0;
      for (const d of pose.drawn) {
        if (!slotSet.has(d.slot) || d.kind !== 'mesh') continue;
        const signs = setupSignsByAttachment.get(`${d.slot}\u0000${d.attachment}`);
        if (signs !== undefined) {
          frameFolded += countFoldedTriangles(d.vertices, d.triangles, signs);
        }
      }
      if (frameFolded > 0) {
        foldFrames++;
        if (frameFolded > worstTriangles) worstTriangles = frameFolded;
      }
    };

    // Step the fitted animation for scoring, link deflection, and fold checks:
    poseRawAnimationEach(
      docCandidate,
      opts.animation,
      stepsByAnim[animIndex]!,
      {},
      'animation',
      (pose, i) => {
        bones.clear();
        for (const bone of pose.bones) bones.set(bone.name, bone);
        if (def.candidate === 0) {
          const pr = pointAt(bones, lengths, rSpec);
          const pl = pointAt(bones, lengths, lSpec);
          if (pr === null || pl === null) {
            throw new Refusal([{ code: 'CLOTH_HIP', text: `frame ${i} (t=${(i / fps).toFixed(3)}s): hip point ${pr === null ? `"${rSpec}"` : `"${lSpec}"`} could not be posed` }]);
          }
          const x = 0.5 * (pr[0] + pl[0]);
          const width = Math.hypot(pl[0] - pr[0], pr[1] - pl[1]);
          if (!Number.isFinite(x) || !Number.isFinite(width)) {
            throw new Refusal([{ code: 'CLOTH_HIP', text: `frame ${i} (t=${i / fps}s): hip points "${rSpec}" and "${lSpec}" give midpoint x ${x} and width ${width}; required finite measurements` }]);
          }
          rawHipX.push(x);
          rawHipW.push(width);
        }

        checkPoseFolds(pose);

        // Measure max link deflection relative to parent bone.
        for (const { record } of discovered) {
          const b = bones.get(record.bone);
          if (b === undefined) continue;
          const parent = b.parent ? bones.get(b.parent) : undefined;
          const diffDeg = b.rotationX - (parent?.rotationX ?? 0);
          if (!Number.isFinite(diffDeg)) {
            throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${opts.rigWhere}, candidate #${def.candidate}, frame ${i}: bone "${record.bone}" has non-finite relative rotation ${diffDeg}°` }]);
          }
          const relDeg = wrap(diffDeg);
          const dev = Math.abs(wrap(relDeg - (setupRelDegByBone.get(record.bone) ?? 0)));
          if (dev > maxLinkDeg) maxLinkDeg = dev;
        }

        const { triangles, vertices } = poseSkirtFrame(pose, slotSet);
        const m = measureSkirtTriangles(triangles, vertices, 'lower', `${opts.rigWhere}, candidate #${def.candidate}, frame ${i} (t=${i / fps}s), slot(s) ${skirtLabel}`);
        if (m === null) {
          throw new Refusal([{ code: 'CLOTH_EMPTY_FRAME', text: `frame ${i} (t=${(i / fps).toFixed(3)}s): slot(s) ${skirtSlots.map((s) => `"${s}"`).join(', ')} drew no vertices` }]);
        }
        rawHemMidWorld.push(0.5 * (m.hemL + m.hemR));
      },
      physicsClockStep,
    );

    // Also step every other animation in `doc.animations` (such as `idle`) with the candidate physics
    // so the fold-free filter covers every animation that `emitPhysicsTracks` writes the winner onto.
    for (let idx = 0; idx < docCandidate.animations.length; idx++) {
      if (idx === animIndex) continue;
      const otherAnim = docCandidate.animations[idx]!;
      poseRawAnimationEach(
        docCandidate,
        otherAnim.name,
        stepsByAnim[idx]!,
        {},
        'animation',
        (pose) => {
          checkPoseFolds(pose);
        },
        physicsClockStep,
      );
    }

    if (def.candidate === 0) {
      const validWidths = rawHipW.filter((w) => Number.isFinite(w) && w > 0);
      if (validWidths.length === 0) {
        throw new Refusal([{ code: 'CLOTH_HIP', text: `${opts.rigWhere} has no positive hip width across ${rawHipW.length} frame(s)` }]);
      }
      rigHipWidth = median(validWidths);
      originX = median(rawHipX);
      if (!Number.isFinite(rigHipWidth) || !Number.isFinite(originX)) {
        throw new Refusal([{ code: 'CLOTH_HIP', text: `${opts.rigWhere}: median hip width ${rigHipWidth}, median hip x ${originX}; required finite normalization values` }]);
      }
      hipSeries = rawHipX.map((x) => round5((x - originX) / rigHipWidth));
      renStroke =
        ref.unit === 'picture px' && opts.retargetScale !== undefined && opts.retargetScale !== null
          ? (CLOTH.stroke * ref.hipWidth * opts.retargetScale) / rigHipWidth
          : CLOTH.stroke;
      if (!Number.isFinite(renStroke) || renStroke <= 0) {
        throw new Refusal([{ code: 'CLOTH_HIP', text: `${refWhere}: hip width ${ref.hipWidth}px at scale ${opts.retargetScale} and rig hip width ${rigHipWidth} give a stroke threshold of ${renStroke}; required a positive finite threshold` }]);
      }
    }

    const hemSeries = rawHemMidWorld.map((x) => round5((x - originX) / rigHipWidth));
    const badFrame = hemSeries.findIndex((hem, i) => !Number.isFinite(hem) || !Number.isFinite(hipSeries[i]));
    if (badFrame >= 0) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${opts.rigWhere}, candidate #${def.candidate}, frame ${badFrame}: normalized hip x ${hipSeries[badFrame]} and hem x ${hemSeries[badFrame]}; required finite coordinates` }]);
    }
    const { totalScore, passes, checks, winReports } = scoreWindows(
      refWindows, hipSeries, hemSeries, renStroke, `${opts.rigWhere}, candidate #${def.candidate}`,
    );

    if (!Number.isFinite(totalScore)) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${opts.rigWhere}, candidate #${def.candidate}: total score ${totalScore} over ${checks} checks; ranking requires a finite score` }]);
    }

    evaluated.push({
      def,
      score: checks > 0 ? totalScore / checks : 0,
      passes,
      checks,
      maxLinkDeg,
      folds: { frames: foldFrames, worstTriangles },
      windows: winReports,
    });
  }

  return selectFit(evaluated, opts, doc, skirtSlots, stepsByAnim);
}

/** Check the links this rig uses before fitCandidates copies their values into plain records. */
function checkedCandidates(
  discovered: ReturnType<typeof discoverSkirtPhysics>['constraints'], opts: FitSkirtPhysicsOptions,
) {
  const p = new Problems();
  const grid = opts.grid ?? SKIRT_PHYSICS_GRID;
  if (!Array.isArray(grid)) {
    p.add('CLOTH_FIT_CONSTRAINTS', `${opts.rigWhere}: physics grid must be an array`);
    p.throwIfAny();
  }
  const links = new Set<'root' | 'lower'>(discovered.map(d => d.link === 0 ? 'root' : 'lower'));
  for (let i = 0; i < grid.length; i++) {
    const entry = grid[i];
    if (!Object.hasOwn(grid, i) || entry == null) {
      p.add('CLOTH_FIT_CONSTRAINTS', `${opts.rigWhere}: candidate #${i + 1} is missing; expected a physics grid entry`);
      continue;
    }
    if (!Object.hasOwn(entry, 'family')) {
      p.add('CLOTH_FIT_CONSTRAINTS', `${opts.rigWhere}: candidate #${i + 1} lacks its own family value`);
      continue;
    }
    if (entry.family !== 'cone' && entry.family !== 'uniform' && entry.family !== 'taper') {
      p.add('CLOTH_FIT_CONSTRAINTS', `${opts.rigWhere}: candidate #${i + 1} has family ${JSON.stringify(entry.family)}; expected "cone", "uniform", or "taper"`);
      continue;
    }
    for (const link of links) {
      const params = entry[link];
      if (!Object.hasOwn(entry, link) || params == null) {
        p.add('CLOTH_FIT_CONSTRAINTS', `${opts.rigWhere}: candidate #${i + 1} lacks its own ${link} parameters`);
        continue;
      }
      for (const key of FITTED_PHYSICS_PROPS) {
        if (!Object.hasOwn(params, key)) p.add('CLOTH_FIT_CONSTRAINTS', `${opts.rigWhere}: candidate #${i + 1} ${link} lacks its own ${key} value`);
      }
    }
  }
  p.throwIfAny();
  const candidateDefs = fitCandidates(discovered, grid);
  // Discovery checked the setup. Apply the motion writer's float32 rules to the grid too.
  for (const def of candidateDefs) {
    if (def.candidate !== 0) checkPhysicsValues(p, `${opts.rigWhere}, candidate #${def.candidate}`, def.constraints);
  }
  p.throwIfAny();
  return candidateDefs;
}
