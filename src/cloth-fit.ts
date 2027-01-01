import { median, CLOTH } from './compare.ts';
import { Refusal, Problems } from './problems.ts';
import { readClothForFit, referenceWindows, scoreWindows } from './cloth-fit-windows.ts';
import { fitCandidates, selectFit, type EvaluatedCandidate } from './cloth-fit-candidates.ts';
import type { FitSkirtPhysicsOptions, ClothFitResult, CorePhysicsTimeline, Pt } from './cloth-types.ts';
import type { CompiledDocument, RawPose } from '@rig-c/core/core';
import { poseRawSetup, poseRawAnimationEach, physicsClockStep } from '@rig-c/core/core';
import type { JointMap } from './map.ts';
import { pointAt } from './map.ts';
import { discoverSkirtPhysics, SKIRT_PHYSICS_GRID, FITTED_PHYSICS_PROPS } from './cloth-physics.ts';
import { hipOf, wrap } from './retarget.ts';
import { clothStepCount, checkClothPhysicsSteps, poseSkirtFrame } from './cloth-measure.ts';
import { meshSetupSigns, countFoldedTriangles } from './cloth-folds.ts';
import { measureSkirtTriangles } from './cloth-geometry.ts';

/**
 * Fit the skirt's physics constraints on `doc` (animation `opts.animation`) against a reference
 * `rig-c-cloth-track/0` (`refText` from `refWhere`). Pure in-memory search over Candidate 0 (the rig's
 * own setup values) and `opts.grid ?? SKIRT_PHYSICS_GRID` using `poseRawAnimationEach(..., physicsClockStep)`.
 */
export function fitSkirtPhysics(
  doc: CompiledDocument,
  map: JointMap,
  mapWhere: string,
  refText: string,
  refWhere: string,
  opts: FitSkirtPhysicsOptions,
): ClothFitResult {
  const ref = readClothForFit(refText, refWhere);
  const p = new Problems();
  const windows = opts.windows !== undefined && opts.windows.length > 0 ? [...opts.windows] : ref.windows;
  if (windows.length === 0) {
    p.add(
      'CLOTH_FIT_WINDOWS',
      `--cloth-track ${refWhere} carries no "skirtSwing" windows and --cloth-windows was not given; pass --cloth-windows <t0-t1,...> or measure the reference track with rig-pose cloth --windows <t0-t1,...>`,
    );
    p.throwIfAny();
  }

  const { slots: skirtSlots, constraints: discovered } = discoverSkirtPhysics(doc, map, opts.skirtSlots, opts.rigWhere);
  const hips = hipOf(map);
  if ('problem' in hips) {
    p.add('CLOTH_HIP', `${mapWhere}: ${hips.problem}`);
  }
  const animIndex = doc.animations.findIndex((a) => a.name === opts.animation);
  if (animIndex < 0) {
    const names = doc.animations.map((a) => a.name);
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
  const steps = Array.from({ length: stepCount }, () => dt);
  const nRig = stepCount + 1;
  const refWindows = referenceWindows(ref, windows, refWhere, opts.animation, duration, nRig);

  // Setup pose for fold orientation signs (read from the setup rest pose for every mesh attachment on the
  // skirt slots, even when a slot shows another attachment or null at setup, matching rig-c's rest table)
  // and initial relative bone angles.
  const setupPose = poseRawSetup(doc);
  const slotSet = new Set(skirtSlots);
  const setupSignsByAttachment = new Map<string, Int8Array>();
  for (const d of setupPose.drawn) {
    if (!slotSet.has(d.slot) || d.kind !== 'mesh') continue;
    setupSignsByAttachment.set(`${d.slot}\u0000${d.attachment}`, meshSetupSigns(d.vertices, d.triangles, d.uvs));
  }
  for (const slot of skirtSlots) {
    const attNames = new Set<string>();
    for (const skin of doc.skins) {
      const perSlot = skin.attachments[slot];
      if (perSlot === undefined) continue;
      for (const [attName, att] of Object.entries(perSlot)) {
        const g = att.geometry;
        if (g !== undefined && (g.kind === 'mesh' || g.kind === 'linkedmesh')) {
          attNames.add(attName);
        }
      }
    }
    for (const attName of attNames) {
      const key = `${slot}\u0000${attName}`;
      if (setupSignsByAttachment.has(key)) continue;
      const restPose = poseRawSetup({
        ...doc,
        slots: doc.slots.map((s) => (s.name === slot ? { ...s, setup: attName } : s)),
      });
      const d = restPose.drawn.find((x) => x.slot === slot && x.attachment === attName && x.kind === 'mesh');
      if (d !== undefined) {
        setupSignsByAttachment.set(key, meshSetupSigns(d.vertices, d.triangles, d.uvs));
      }
    }
  }
  const setupBones = new Map(setupPose.bones.map((b) => [b.name, b]));
  const setupRelDegByBone = new Map<string, number>();
  for (const { record } of discovered) {
    const b = setupBones.get(record.bone);
    const parent = b?.parent ? setupBones.get(b.parent) : undefined;
    setupRelDegByBone.set(record.bone, b === undefined ? 0 : wrap(b.rotationX - (parent?.rotationX ?? 0)));
  }

  const lengths = new Map(doc.bones.map((b) => [b.name, b.length ?? 0]));
  const [rSpec, lSpec] = (hips as { joints: [string, string]; points: [string, string] }).joints[0] === 'r_hip'
    ? (hips as { points: [string, string] }).points
    : [(hips as { points: [string, string] }).points[1], (hips as { points: [string, string] }).points[0]];

  // Build Candidate 0 (rig's own setup values) + grid candidates (1 .. grid.length).
  const grid = opts.grid ?? SKIRT_PHYSICS_GRID;
  const candidateDefs = fitCandidates(discovered, grid);

  const fittedNames = new Set(discovered.map((d) => d.record.name));
  // Keep every existing physics timeline except the five fitted properties on the fitted constraints,
  // matching `emitPhysicsTracks` (so `wind`, `gravity`, `reset`, and other constraints stay in place).
  const isFittedTimeline = (tl: CorePhysicsTimeline): boolean =>
    tl.name !== null && fittedNames.has(tl.name) && (FITTED_PHYSICS_PROPS as readonly string[]).includes(tl.kind);
  const keptPhysByAnim = doc.animations.map((a) => (a.constraints.physicsKeyed ?? []).filter((tl) => !isFittedTimeline(tl)));
  const stepsByAnim = doc.animations.map((a) =>
    Array.from({ length: clothStepCount(a.timelines.duration, fps, a.name, opts.rigWhere) }, () => dt),
  );

  let rigHipWidth = 0;
  let originX = 0;
  let hipSeries: number[] = [];
  let renStroke: number = CLOTH.stroke;

  const evaluated: EvaluatedCandidate[] = [];

  for (const def of candidateDefs) {
    const candidatePhysTimelines: CorePhysicsTimeline[] = def.constraints.flatMap((c) =>
      FITTED_PHYSICS_PROPS.map((kind) => ({
        name: c.name,
        kind,
        keys: [{ time: 0, values: [Math.fround(c[kind])], stated: { time: 0, values: [c[kind]] }, curve: 'linear' as const }],
      })),
    );
    const docCandidate: CompiledDocument = {
      ...doc,
      animations: doc.animations.map((a, idx) => {
        const physTimelines = [...keptPhysByAnim[idx]!, ...candidatePhysTimelines];
        return {
          ...a,
          constraints: {
            ...a.constraints,
            physics: physTimelines.length,
            physicsKeyed: physTimelines,
          },
        };
      }),
    };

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
      steps,
      {},
      'animation',
      (pose, i) => {
        const bones = new Map(pose.bones.map((b) => [b.name, b]));
        if (def.candidate === 0) {
          const pr = pointAt(bones, lengths, rSpec);
          const pl = pointAt(bones, lengths, lSpec);
          if (pr === null || pl === null) {
            throw new Refusal([{ code: 'CLOTH_HIP', text: `frame ${i} (t=${(i / fps).toFixed(3)}s): hip point ${pr === null ? `"${rSpec}"` : `"${lSpec}"`} could not be posed` }]);
          }
          const rHip: Pt = [pr[0], -pr[1]];
          const lHip: Pt = [pl[0], -pl[1]];
          const x = 0.5 * (rHip[0] + lHip[0]);
          const width = Math.hypot(lHip[0] - rHip[0], lHip[1] - rHip[1]);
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
          const relDeg = wrap(b.rotationX - (parent?.rotationX ?? 0));
          const dev = Math.abs(wrap(relDeg - (setupRelDegByBone.get(record.bone) ?? 0)));
          if (dev > maxLinkDeg) maxLinkDeg = dev;
        }

        const { triangles, vertices } = poseSkirtFrame(pose, slotSet);
        const m = measureSkirtTriangles(triangles, vertices, 'lower', `${opts.rigWhere}, candidate #${def.candidate}, frame ${i} (t=${i / fps}s), slot(s) ${skirtSlots.join(', ')}`);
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
      hipSeries = rawHipX.map((x) => Number(((x - originX) / rigHipWidth).toFixed(5)));
      renStroke =
        ref.unit === 'picture px' && opts.retargetScale !== undefined && opts.retargetScale !== null
          ? (CLOTH.stroke * ref.hipWidth * opts.retargetScale) / rigHipWidth
          : CLOTH.stroke;
      if (!Number.isFinite(renStroke) || renStroke <= 0) {
        throw new Refusal([{ code: 'CLOTH_HIP', text: `${refWhere}: hip width ${ref.hipWidth}px at scale ${opts.retargetScale} and rig hip width ${rigHipWidth} give a stroke threshold of ${renStroke}; required a positive finite threshold` }]);
      }
    }

    const hemSeries = rawHemMidWorld.map((x) => Number(((x - originX) / rigHipWidth).toFixed(5)));
    const badFrame = hemSeries.findIndex((hem, i) => !Number.isFinite(hem) || !Number.isFinite(hipSeries[i]));
    if (badFrame >= 0) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${opts.rigWhere}, candidate #${def.candidate}, frame ${badFrame}: normalized hip x ${hipSeries[badFrame]} and hem x ${hemSeries[badFrame]}; required finite coordinates` }]);
    }
    const { totalScore, passes, checks, winReports } = scoreWindows(
      refWindows, hipSeries, hemSeries, renStroke, `${opts.rigWhere}, candidate #${def.candidate}`,
    );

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
