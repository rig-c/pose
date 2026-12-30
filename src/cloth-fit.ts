import type { ClothWindow } from './compare.ts';
import { readCloth, median, CLOTH, clothFigures, BARS } from './compare.ts';
import { parseJson, Refusal, isObject, Problems } from './problems.ts';
import type {
  SkirtPhysicsLinkParams, FitSkirtPhysicsOptions, ClothFitResult, FittedPhysicsConstraint,
  CorePhysicsTimeline, ClothFitWindowReport, Pt, ClothFitReport,
} from './cloth-types.ts';
import type { CompiledDocument, RawPose } from '@rig-c/core/core';
import { poseRawSetup, poseRawAnimationEach, physicsClockStep } from '@rig-c/core/core';
import type { JointMap } from './map.ts';
import { pointAt } from './map.ts';
import { discoverSkirtPhysics, SKIRT_PHYSICS_GRID, FITTED_PHYSICS_PROPS } from './cloth-physics.ts';
import { hipOf, wrap } from './retarget.ts';
import { clothStepCount, checkClothPhysicsSteps, poseSkirtFrame } from './cloth-measure.ts';
import { checkClothFigures } from './cloth-track.ts';
import { meshSetupSigns, countFoldedTriangles } from './cloth-folds.ts';
import { measureSkirtTriangles } from './cloth-geometry.ts';

/** Read a reference `rig-c-cloth-track/0` along with its `fps` and any `skirtSwing` window ranges. */
function readClothForFit(
  text: string,
  where: string,
): ReturnType<typeof readCloth> & { fps: number; dts: number[]; windows: ClothWindow[] } {
  const base = readCloth(text, where);
  const raw = parseJson(text, where, 'CLOTH_JSON') as Record<string, unknown>;
  const dts = base.times.slice(1).map((t, i) => t - base.times[i]!);
  const badDt = dts.findIndex((dt) => !(Number.isFinite(dt) && dt > 0));
  if (badDt >= 0) {
    throw new Refusal([{ code: 'CLOTH_FIT_WINDOWS', text: `${where}: frames ${badDt} and ${badDt + 1} have times ${base.times[badDt]}s and ${base.times[badDt + 1]}s; required a positive finite interval` }]);
  }
  const fpsRaw = typeof raw.fps === 'number' && Number.isFinite(raw.fps) && raw.fps > 0 ? raw.fps : dts.length === 0 ? 24 : Number((1 / median(dts)).toFixed(3));
  const windows: ClothWindow[] = [];
  if (isObject(raw.skirtSwing)) {
    for (const [name, entry] of Object.entries(raw.skirtSwing)) {
      if (
        isObject(entry) &&
        Array.isArray(entry.t) &&
        entry.t.length === 2 &&
        typeof entry.t[0] === 'number' &&
        typeof entry.t[1] === 'number' &&
        Number.isFinite(entry.t[0]) &&
        Number.isFinite(entry.t[1]) &&
        entry.t[0] >= 0 &&
        entry.t[1] > entry.t[0]
      ) {
        windows.push({ name, from: entry.t[0], to: entry.t[1] });
      }
    }
  }
  return { ...base, fps: fpsRaw, dts, windows };
}

/** Format a link parameter set for `CLOTH` stdout lines. */
function formatLinkParams(p: SkirtPhysicsLinkParams): string {
  return `inertia=${p.inertia}, strength=${p.strength}, damping=${p.damping}, mass=${p.mass}, mix=${p.mix}`;
}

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
  const nRef = ref.times.length;
  const fpsRef = ref.dts.length === 0 ? ref.fps : 1 / median(ref.dts);
  const frameOfRef = (t: number) => Math.min(nRef, Math.max(0, Math.round((t - (ref.times[0] ?? 0)) * fpsRef)));
  const frameOfRig = (t: number) => Math.min(nRig, Math.max(0, Math.round(t * fps)));

  const refWindows: Array<{
    name: string;
    from: number;
    to: number;
    f0Ref: number;
    f1Ref: number;
    f0Rig: number;
    f1Rig: number;
    lag: number;
    swingRatio: number;
    overshoot: number;
  }> = [];

  for (const w of windows) {
    const f0Ref = frameOfRef(w.from);
    const f1Ref = frameOfRef(w.to);
    const f0Rig = frameOfRig(w.from);
    const f1Rig = frameOfRig(w.to);
    if (f1Ref - f0Ref <= CLOTH.lagTo) {
      p.add(
        'CLOTH_FIT_WINDOWS',
        `window ${w.name} (${w.from}–${w.to} s) is frames ${f0Ref}–${f1Ref - 1} of the ${nRef} in ${refWhere}, ${Math.max(0, f1Ref - f0Ref)} frame(s); the lag search reaches ${CLOTH.lagTo} frames, so a window needs more than ${CLOTH.lagTo}`,
      );
      continue;
    }
    if (f1Rig - f0Rig <= CLOTH.lagTo) {
      p.add(
        'CLOTH_FIT_WINDOWS',
        `window ${w.name} (${w.from}–${w.to} s) is frames ${f0Rig}–${f1Rig - 1} of the ${nRig} on animation "${opts.animation}" (${duration.toFixed(3)} s at ${fps} fps), ${Math.max(0, f1Rig - f0Rig)} frame(s); the lag search reaches ${CLOTH.lagTo} frames, so a window needs more than ${CLOTH.lagTo}`,
      );
      continue;
    }
    const fig = clothFigures(ref.hip, ref.hem, f0Ref, f1Ref, CLOTH.stroke);
    checkClothFigures(fig, `${refWhere}, window ${w.name} (${w.from}–${w.to}s)`);
    if (fig.swingRatio === null || !(fig.swingRatio > 0) || fig.overshoot === null) {
      p.add(
        'CLOTH_FIT_WINDOWS',
        `window ${w.name} (${w.from}–${w.to} s) in ${refWhere} has ${fig.strokes} reference hip stroke(s) ≥ ${CLOTH.stroke} hip widths (swingRatio ${fig.swingRatio ?? 'null'}, overshoot ${fig.overshoot ?? 'null'}); fitting requires at least one reference hip stroke per window`,
      );
      continue;
    }
    refWindows.push({
      name: w.name,
      from: w.from,
      to: w.to,
      f0Ref,
      f1Ref,
      f0Rig,
      f1Rig,
      lag: fig.lag,
      swingRatio: fig.swingRatio,
      overshoot: fig.overshoot,
    });
  }
  p.throwIfAny();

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
  const candidateDefs: Array<{
    candidate: number;
    family: 'rig' | 'cone' | 'uniform' | 'taper';
    rootSummary: SkirtPhysicsLinkParams;
    lowerSummary: SkirtPhysicsLinkParams;
    constraints: FittedPhysicsConstraint[];
  }> = [];

  const rigConstraints: FittedPhysicsConstraint[] = discovered.map(({ record, link }) => ({
    name: record.name,
    bone: record.bone,
    link,
    inertia: Number(record.inertia.toFixed(5)),
    strength: Number(record.strength.toFixed(5)),
    damping: Number(record.damping.toFixed(5)),
    mass: Number((1 / record.massInverse).toFixed(5)),
    mix: Number(record.mix.toFixed(5)),
  }));
  const rigRoot = rigConstraints.find((c) => c.link === 0) ?? rigConstraints[0]!;
  const rigLower = rigConstraints.find((c) => c.link >= 1) ?? rigRoot;
  candidateDefs.push({
    candidate: 0,
    family: 'rig',
    rootSummary: { inertia: rigRoot.inertia, strength: rigRoot.strength, damping: rigRoot.damping, mass: rigRoot.mass, mix: rigRoot.mix },
    lowerSummary: { inertia: rigLower.inertia, strength: rigLower.strength, damping: rigLower.damping, mass: rigLower.mass, mix: rigLower.mix },
    constraints: rigConstraints,
  });

  grid.forEach((entry, idx) => {
    candidateDefs.push({
      candidate: idx + 1,
      family: entry.family,
      rootSummary: entry.root,
      lowerSummary: entry.lower,
      constraints: discovered.map(({ record, link }) => {
        const params = link === 0 ? entry.root : entry.lower;
        return {
          name: record.name,
          bone: record.bone,
          link,
          inertia: params.inertia,
          strength: params.strength,
          damping: params.damping,
          mass: params.mass,
          mix: params.mix,
        };
      }),
    });
  });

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

  interface EvaluatedCandidate {
    def: (typeof candidateDefs)[number];
    score: number;
    passes: number;
    checks: number;
    maxLinkDeg: number;
    folds: { frames: number; worstTriangles: number };
    windows: Record<string, ClothFitWindowReport>;
  }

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
    }

    const hemSeries = rawHemMidWorld.map((x) => Number(((x - originX) / rigHipWidth).toFixed(5)));
    const badFrame = hemSeries.findIndex((hem, i) => !Number.isFinite(hem) || !Number.isFinite(hipSeries[i]));
    if (badFrame >= 0) {
      throw new Refusal([{ code: 'CLOTH_GEOMETRY', text: `${opts.rigWhere}, candidate #${def.candidate}, frame ${badFrame}: normalized hip x ${hipSeries[badFrame]} and hem x ${hemSeries[badFrame]}; required finite coordinates` }]);
    }
    let totalScore = 0;
    let passes = 0;
    const checks = 3 * refWindows.length;
    const winReports: Record<string, ClothFitWindowReport> = {};

    for (const rw of refWindows) {
      const fig = clothFigures(hipSeries, hemSeries, rw.f0Rig, rw.f1Rig, renStroke);
      checkClothFigures(fig, `${opts.rigWhere}, candidate #${def.candidate}, window ${rw.name} (${rw.from}–${rw.to}s)`);
      const lagBand: [number, number] = [
        Number((rw.lag - BARS.clothLag).toFixed(5)),
        Number((rw.lag + BARS.clothLag).toFixed(5)),
      ];
      const swingBand: [number, number] = [
        Number((rw.swingRatio * (1 - BARS.clothSwing)).toFixed(5)),
        Number((rw.swingRatio * (1 + BARS.clothSwing)).toFixed(5)),
      ];
      const overshootBand: [number, number] = [
        Number(Math.max(0, rw.overshoot - BARS.clothOvershoot).toFixed(5)),
        Number((rw.overshoot + BARS.clothOvershoot).toFixed(5)),
      ];
      const fittedSwing = fig.swingRatio ?? 0;
      const fittedOvershoot = fig.overshoot ?? 0;
      const hasStrokes = fig.swingRatio !== null && fig.overshoot !== null;
      const passLag = Math.abs(fig.lag - rw.lag) <= BARS.clothLag + 1e-9;
      const passSwing = hasStrokes && Math.abs(fittedSwing - rw.swingRatio) <= BARS.clothSwing * rw.swingRatio + 1e-9;
      const passOvershoot = hasStrokes && fittedOvershoot >= overshootBand[0] - 1e-9 && fittedOvershoot <= overshootBand[1] + 1e-9;
      if (passLag) passes++;
      if (passSwing) passes++;
      if (passOvershoot) passes++;

      const lagTerm = Math.abs(fig.lag - rw.lag) / BARS.clothLag;
      const swingTerm = hasStrokes ? Math.abs(fittedSwing - rw.swingRatio) / (BARS.clothSwing * rw.swingRatio) : 1e6;
      const overshootTerm = hasStrokes ? Math.abs(fittedOvershoot - rw.overshoot) / BARS.clothOvershoot : 1e6;
      totalScore += lagTerm + swingTerm + overshootTerm;

      winReports[rw.name] = {
        t: [rw.from, rw.to],
        frames: [rw.f0Rig, rw.f1Rig - 1],
        reference: {
          lag: Number(rw.lag.toFixed(5)),
          swingRatio: Number(rw.swingRatio.toFixed(5)),
          overshoot: Number(rw.overshoot.toFixed(5)),
        },
        fitted: {
          lag: Number(fig.lag.toFixed(5)),
          swingRatio: Number(fittedSwing.toFixed(5)),
          overshoot: Number(fittedOvershoot.toFixed(5)),
        },
        bands: {
          lag: lagBand,
          swingRatio: swingBand,
          overshoot: overshootBand,
        },
        pass: {
          lag: passLag,
          swingRatio: passSwing,
          overshoot: passOvershoot,
        },
      };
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

  const foldFreeList = evaluated.filter((c) => c.folds.frames === 0);
  const eligible = opts.plant?.ignoreFolds === true ? evaluated : foldFreeList;
  if (eligible.length === 0) {
    const leastFolded = [...evaluated].sort(
      (a, b) =>
        a.folds.frames - b.folds.frames ||
        a.folds.worstTriangles - b.folds.worstTriangles ||
        a.def.candidate - b.def.candidate,
    )[0]!;
    const totalSteppedFrames = stepsByAnim.reduce((s, st) => s + st.length + 1, 0);
    const animLabels = doc.animations.map((a) => `"${a.name}"`).join(', ');
    throw new Refusal([
      {
        code: 'CLOTH_FIT_FOLDS',
        text: `every candidate of ${evaluated.length} folded slot(s) ${skirtSlots.map((s) => `"${s}"`).join(', ')} across animation(s) ${animLabels} (fewest: candidate #${leastFolded.def.candidate} (${leastFolded.def.family}) folded on ${leastFolded.folds.frames} of ${totalSteppedFrames} stepped frame(s), worst frame ${leastFolded.folds.worstTriangles} triangle(s)); adjust the skirt mesh weights or rest pose before fitting`,
      },
    ]);
  }

  const chosen = [...eligible].sort((a, b) => {
    if (Math.abs(a.score - b.score) > 1e-12) return a.score - b.score;
    if (a.passes !== b.passes) return b.passes - a.passes;
    if (Math.abs(a.maxLinkDeg - b.maxLinkDeg) > 1e-9) return a.maxLinkDeg - b.maxLinkDeg;
    return a.def.candidate - b.def.candidate;
  })[0]!;

  const constraintsMap: ClothFitReport['constraints'] = Object.fromEntries(
    chosen.def.constraints.map((c) => [
      c.name,
      {
        bone: c.bone,
        link: c.link,
        inertia: c.inertia,
        strength: c.strength,
        damping: c.damping,
        mass: c.mass,
        mix: c.mix,
      },
    ]),
  );

  const report: ClothFitReport = {
    slots: skirtSlots,
    constraints: constraintsMap,
    family: chosen.def.family,
    candidate: chosen.def.candidate,
    evaluated: evaluated.length,
    foldFree: foldFreeList.length,
    score: Number(chosen.score.toFixed(5)),
    passes: chosen.passes,
    checks: chosen.checks,
    maxLinkDeg: Number(chosen.maxLinkDeg.toFixed(3)),
    folds: chosen.folds,
    windows: chosen.windows,
  };

  const hasLower = chosen.def.constraints.some((c) => c.link >= 1);
  const paramSummary = hasLower
    ? `root ${formatLinkParams(chosen.def.rootSummary)}; lower ${formatLinkParams(chosen.def.lowerSummary)}`
    : formatLinkParams(chosen.def.rootSummary);
  const cNames = chosen.def.constraints.map((c) => c.name);
  const cLabel = cNames.length <= 2 ? cNames.join(', ') : `${cNames[0]} .. ${cNames[cNames.length - 1]}`;
  const lines: string[] = [
    `CLOTH  fit slot(s) ${skirtSlots.join(', ')} (${cNames.length} constraint(s): ${cLabel}) over ${evaluated.length} candidate(s) (${foldFreeList.length} fold-free): picked #${chosen.def.candidate} (${chosen.def.family}: ${paramSummary}) — score ${chosen.score.toFixed(3)} (${chosen.passes}/${chosen.checks} in band), max link turn ${chosen.maxLinkDeg.toFixed(1)}°, ${chosen.folds.frames} fold frame(s)`,
  ];
  for (const [wName, w] of Object.entries(chosen.windows)) {
    lines.push(
      `CLOTH  window ${wName} ${w.t[0]}–${w.t[1]}s: lag ${w.fitted.lag.toFixed(2)}f vs ref ${w.reference.lag.toFixed(2)}f [${w.bands.lag[0].toFixed(2)}, ${w.bands.lag[1].toFixed(2)}] ${w.pass.lag ? 'pass' : 'MISS'}, swingRatio ${w.fitted.swingRatio.toFixed(3)} vs ref ${w.reference.swingRatio.toFixed(3)} [${w.bands.swingRatio[0].toFixed(3)}, ${w.bands.swingRatio[1].toFixed(3)}] ${w.pass.swingRatio ? 'pass' : 'MISS'}, overshoot ${w.fitted.overshoot.toFixed(3)} vs ref ${w.reference.overshoot.toFixed(3)} [${w.bands.overshoot[0].toFixed(3)}, ${w.bands.overshoot[1].toFixed(3)}] ${w.pass.overshoot ? 'pass' : 'MISS'}`,
    );
  }

  return { report, constraints: chosen.def.constraints, lines };
}
