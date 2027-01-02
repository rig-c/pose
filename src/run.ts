/**
 * `rig-pose retarget`, end to end: read, gate the rig as it is, retarget (the
 * switches and the range clamp included), gate it with the animation in,
 * measure where the rig landed, read the folds (and which no switch covers),
 * and write — only when every check passed.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { shadeLimit } from './depthshade.ts';
import { trackLabel } from './idle.ts';
import type { Stance } from './legs.ts';
import { madeLine } from './outdir.ts';
import { Refusal } from './problems.ts';
import { PROVENANCE_FILE } from './provenance.ts';
import { writeReport } from './report.ts';
import { buildInto, gate } from './rigc.ts';
import { scalePairWarning } from './scalepair.ts';
import { measureDepthScaleLanding, measureLanding, poseFrames } from './verify.ts';
import { replaceBuild } from './run-build.ts';
import { assertFiniteCameraScale } from './run-camera.ts';
import { describeFace, describeRun, describeSequence, runLog, segmentClause } from './run-diagnostics.ts';
import { describeFeet, legBonesOf, shiftText, type StanceUnit } from './run-feet.ts';
import { gateMotion } from './run-gate.ts';
import { assertReportInputs, readRunInputs, unreadMotionHint, unreadMotionLine } from './run-inputs.ts';
import { measureBuild } from './run-measure.ts';
import { resolveDrawOrder } from './run-order.ts';
import { resolvedOptions, writeOutputs } from './run-output.ts';
import { assertRunPaths, checkGatedPaths, refreshBuildDirs } from './run-paths.ts';
import { describeRetarget } from './run-readings.ts';
import { reduceTracks } from './run-reduce.ts';
import { scaleFitLines, shearRemedy } from './run-remedies.ts';
import { readRender, readRenderDomain } from './run-render.ts';
import { bodyReport, buildRecord, contactReport, feetReport, orderReport, stanceReport } from './run-report-fields.ts';
import { solvePose } from './run-solve.ts';
import { formatStance } from './run-stance.ts';
import { gateLine, summaryLines } from './run-summary.ts';
import { ankleDriftLine, describeReduction, footReduce, heldLine, holdParents, legTolerance, supportFrames, type AnkleDrift } from './run-tolerances.ts';
import { composeTracks } from './run-tracks.ts';
import type { RetargetArgs, RunResult } from './run-types.ts';

// Keep the command's original entry points explicit. Stage helpers stay internal.
export { lineOf } from './problems.ts';
export { segmentClause } from './run-diagnostics.ts';
export { cameraLine } from './run-camera.ts';
export {
  blendLines, floorLine, legScaleLine, legScaleNoClamp, openTravelLine, segmentLine,
  setupLegs, signalLines, stanceUnitLine, supportScaleLine, travelLine, type StanceUnit,
} from './run-feet.ts';
export {
  assertReportInputs, defaultReportPath, notCleaned, readReportInput,
  unreadMotionHint, unreadMotionLine, type ReportInputSnapshot,
} from './run-inputs.ts';
export { gateLine, posedFeetLines, summaryLines, type SummaryInput } from './run-summary.ts';
export {
  ankleDriftLine, chainsText, footReduce, heldLine, holdParents, legTolerance,
  reduceTolerances, unsmoothedLine, type AnkleDrift, type ReduceHeld,
} from './run-tolerances.ts';
export type { RetargetArgs, RunResult } from './run-types.ts';
export { scaleFitLines, shearRemedy } from './run-remedies.ts';

export function runRetarget(a: RetargetArgs, log: (line: string) => void): RunResult {
  if (a.depthShadeChains !== undefined && a.depthShade === undefined) throw new Refusal([{ code: 'DEPTH_SHADE_CHAINS', text: '--depth-shade-chains needs --depth-shade' }]);
  if (a.depthShade !== undefined) shadeLimit(a.depthShade);
  const { lines, output, tell, say } = runLog(a, log);
  const inputs = readRunInputs(a);
  assertRunPaths(inputs);
  const {
    report, makeDirs, input, base, fragment, rigSnapshot, mapSnapshot, poseSnapshot,
    map, shadeSelection, seq, frames, shoulder, depthScale, contactKeysSnapshot,
  } = inputs;
  let { reduceOf } = inputs;
  const recheckInputs = () => {
    assertReportInputs([rigSnapshot,mapSnapshot,poseSnapshot]);
    if (shoulder !== null) assertReportInputs(shoulder.snapshots);
  };

  const scratch = mkdtempSync(join(tmpdir(), 'rig-pose-'));
  try {
    // The rig as it stands, through the gate, so the rest pose is rig-c's reading of a green build.
    const g0 = gate(input.rig, base, join(scratch, 'base'), a.profile, a.images);
    if (!g0.green) {
      throw new Refusal([{ code: 'RIG_GATE_BASE', text: `${input.rig} with ${input.motion ?? 'no motion spec'} is red under rigc build --profile ${a.profile} before any animation is added (exit ${g0.run.status})${unreadMotionHint(a.rig, input.motion)}` }, ...g0.fails.map((f) => ({ code: 'RIGC', text: f }))]);
    }
    const solved = solvePose(inputs, g0.build);
    const { rigc, rest, depthFeet, r } = solved;
    if (a.camera !== undefined) {
      assertFiniteCameraScale(a.camera, r.figureScale.frames, seq.camera);
    }
    describeRun(inputs, solved, tell, say);
    // #250: the gate was green without it, so nothing else would say the rig's own animations are not in --out.
    const unread = unreadMotionLine(a.rig, input.motion);
    if (unread !== null) tell(`  MOTION ${unread}`);
    describeSequence(inputs, say);
    if (r.scale !== null) {
      const fit = r.scaleFit === null ? [] : scaleFitLines(r.scale.factor, r.scaleFit);
      say(`  SCALE  ${r.scale.factor.toFixed(5)} rig units per picture px (rig ${r.scale.rig.toFixed(2)} / pose median ${r.scale.pose.toFixed(2)})${r.scaleFit === null ? '' : `; ${segmentClause(r.scaleFit)}`}`);
      for (const l of fit) say(`  SCALE  ${l}`);
      const pairWarning = scalePairWarning(rest, map, frames, a.minScore);
      if (pairWarning !== null) tell(`  ${pairWarning}`);
    }
    describeRetarget(inputs, r, output, say);
    const order = resolveDrawOrder(inputs, solved, say);
    const { layers, drawOrder } = order;
    describeFeet(r, seq, map, rest, say);
    if (r.stance !== null) for (const l of stanceLines(r.stance, r.times, r.feet === null || r.legStraight === null ? undefined : { legLength: r.feet.legLength, straight: r.legStraight, rigLeg: r.rigLeg })) say(`  STANCE ${l}`);
    describeFace(inputs, r, say);

    // #320: a mapped bone above a planted or aimed chain --reduce names is held to that chain's tolerance when its own is looser.
    const held = reduceOf === null || a.reduceChains === undefined ? [] : holdParents(map, rest, new Set(r.targets.keys()), a.reduceChains, reduceOf, r.ankles === null ? [] : [r.ankles.bones.r, r.ankles.bones.l]);
    if (held.length > 0) {
      const first = reduceOf!;
      reduceOf = (bone) => held.find((h) => h.bone === bone)?.to ?? first(bone);
      for (const h of held) say(`  REDUCE ${heldLine(h)}`);
    }
    // --reduce (#32): the dense keys thinned top-down, before anything reads the tracks.
    const reduced = a.reduce === undefined ? null : a.reduceChains === undefined ? reduceTracks(r, map, rest, a.reduce, a.reduceHip, a.reduceKeepPlanted === true) : reduceTracks(r, map, rest, a.reduce, a.reduceHip, a.reduceKeepPlanted === true, reduceOf!);
    if (reduced !== null) describeReduction(a, r, reduced, held, reduceOf!, say);

    const tracks = composeTracks(inputs, solved, drawOrder, say);
    const { groups, shade, reconstruction, idle } = tracks;
    const gated = gateMotion(inputs, solved, tracks, scratch, tell, say);
    const { motion, g1, doc, shoulderReport, clothFit } = gated;
    const gateText = gateLine(a.profile, g1.summary);
    say(`  GATE   ${gateText}`);
    const posed = poseFrames(doc, a.name, r.times);
    // A reduced track is held to the dense target plus its tolerance (#32); an ankle, to what the
    // reduced bones above it may move it by (#94, `footReduce`). A scale keeps its own: it is reduced within half of it.
    // #240: each ankle's allowance is computed once, here, and both the LAND tolerance and the drift line read it.
    const drift: AnkleDrift[] = [];
    // #251: with --reduce-keep-planted, each ankle is held apart on its support frames, which were kept dense.
    const support = a.reduce !== undefined && a.reduceKeepPlanted === true && r.feet !== null ? supportFrames(r.feet.supports) : undefined;
    const landings = measureLanding(doc, a.name, map, r, posed, support).map((l) => {
      if (a.reduce === undefined) return l;
      const requireFiniteTolerance = (value: number, detail: string): number => {
        if (!Number.isFinite(value)) {
          throw new Refusal([{ code: 'REDUCE_TOLERANCE', text: `bone "${l.bone}" has non-finite landing tolerance ${detail}` }]);
        }
        return value;
      };
      // #283: a chain's own tolerance is added as the run's is; the sum is rounded only under a per-chain --reduce.
      if (l.kind === 'angle') {
        const nextTol = a.reduceChains === undefined ? l.tolerance + a.reduce : Number((l.tolerance + reduceOf!(l.bone)).toPrecision(12));
        return { ...l, tolerance: requireFiniteTolerance(nextTol, `${l.tolerance} + angle reduce`) };
      }
      if (l.kind === 'origin' && a.reduceHip !== undefined) {
        return { ...l, tolerance: requireFiniteTolerance(l.tolerance + a.reduceHip, `${l.tolerance} + ${a.reduceHip}`) };
      }
      if (l.kind !== 'foot') return l;
      const ankle = l.bone.replace(/:tip$/, '');
      const prior = drift.find((d) => d.bone === l.bone);
      const by = prior?.reduce ?? footReduce(rest, r, ankle, a.reduce, a.reduceHip, a.reduceChains === undefined ? undefined : reduceOf!);
      // #251: on its support frames every mapped bone from the hip down was kept at its target, so only the hip's tolerance moves it.
      const hip = a.reduceHip ?? 0;
      const totalTol = requireFiniteTolerance(l.tolerance + by, `${l.tolerance} + ${by}`);
      if (prior === undefined) {
        const lb = legBonesOf(map);
        const side = lb?.r.ankle === ankle ? 'r' : lb?.l.ankle === ankle ? 'l' : null;
        const legs = (u: number) => {
          if (side === null || r.rigLeg === null || !Number.isFinite(u) || !Number.isFinite(r.rigLeg[side]) || r.rigLeg[side] <= 0) return null;
          const q = u / r.rigLeg[side];
          return Number.isFinite(q) ? q : null;
        };
        const heldUnits = support === undefined || side === null || support[side].size === 0 ? null : requireFiniteTolerance(l.tolerance + hip, `${l.tolerance} + ${hip}`);
        const held = support === undefined ? {} : { support: heldUnits === null ? null : { reduce: hip, units: heldUnits, legLengths: legs(heldUnits) } };
        // #283: under a per-chain --reduce, the tolerance its leg was reduced within.
        const leg = a.reduceChains === undefined ? {} : { legTolerance: legTolerance(rest, r, ankle, reduceOf!) };
        drift.push({ bone: l.bone, side, plant: l.tolerance, reduce: by, units: l.tolerance + by, legLengths: legs(totalTol), ...held, ...leg });
      }
      const chosen = l.on === 'support' ? requireFiniteTolerance(l.tolerance + hip, `${l.tolerance} + ${hip}`) : totalTol;
      return { ...l, tolerance: chosen };
    });
    // The dense depth tracks are appended after reduction. Their landings
    // keep their own tolerances regardless of the spelling of a mapped bone.
    if (depthScale !== null && depthFeet !== null) {
      landings.push(...measureDepthScaleLanding(doc, a.name, r.times, depthScale, depthFeet));
    }
    const { jitter, posture, feetReading, shear } = measureBuild(inputs, solved, tracks, gated, posed, landings, say);
    for (const x of shear) say(`  SHEAR  bone "${x.bone}": art sheared up to ${x.shear.toFixed(2)}° (frame ${x.frame}); world x axis ${x.x[0].toFixed(3)} … ${x.x[1].toFixed(3)}, y axis ${x.y[0].toFixed(3)} … ${x.y[1].toFixed(3)} of setup — a scaled bone, or one under it; a reading${shearRemedy(x, rest, shear)}`);

    const { f, uncovered, seamRead } = readRender(inputs, solved, gated, scratch, say);

    // #240: what --reduce allowed each ankle, at the end of the run, from the same figure the LAND check applied.
    for (const d of drift) say(`  REDUCE ${ankleDriftLine(d)}`);

    recheckInputs();
    const options = resolvedOptions(inputs);
    const reportText = writeReport({
        spec: 'rig-pose-report/1',
        ...(shoulderReport === null ? {} : { shoulderLift: shoulderReport }),
        ...(clothFit === null ? {} : { clothFit: clothFit.report }),
        rigc,
        rig: input.name,
        animation: a.name,
        frames: seq.frames.length,
        duration: r.animation.duration,
        cleaned: seq.cleaned,
        options,
        scale: r.scale,
        scaleFit: r.scaleFit,
        holds: r.holds,
        short: r.short,
        endOn: r.endOn,
        bends: r.bends,
        flips: r.flips,
        gate: g1.summary,
        landings,
        jitter,
        posture,
        folds: f.meshes,
        seams: seamRead.seams,
        seamPairs: seamRead.seamPairs,
        switches: r.switches,
        switchRuns: r.switchRuns,
        // Only when the map binds a set (#360): a map without one writes the report it always has.
        ...(r.switchBinds.length > 0 ? { switchBinds: r.switchBinds } : {}),
        uncovered,
        turns: r.turns,
        reach: r.reach,
        // Only when the map has a reach chain (#282): a map without one writes the report it always has.
        ...(r.reachOrigin.length > 0 ? { reachOrigin: r.reachOrigin } : {}),
        range: r.range,
        artRange: r.artRange,
        raised: r.raised,
        // Only when a set declares `place` (#93): a map without one writes the report it always has.
        ...(map.alternates.some((x) => x.place !== undefined && x.place !== null) ? { byHip: r.byHip } : {}),
        ...(r.face === null
          ? {}
          : {
              face: {
                ears: r.face.ears,
                read: { yaw: r.face.read.yaw, pitch: r.face.read.pitch },
                ...(r.face.yaw === undefined ? {} : { yaw: { bone: r.face.yaw.bone, limits: r.face.yaw.limits, knee: r.face.yaw.knee, read: r.face.yaw.read, mapped: r.face.yaw.mapped, scale: r.face.yaw.scale, corr: r.face.yaw.corr } }),
                ...(r.face.pitch === undefined ? {} : { pitch: { bone: r.face.pitch.bone, limits: r.face.pitch.limits, knee: r.face.pitch.knee, read: r.face.pitch.read, mapped: r.face.pitch.mapped, scale: r.face.pitch.scale, corr: r.face.pitch.corr } }),
                ...(r.face.sets === undefined ? {} : { sets: r.face.sets }),
              },
            }),
        body: bodyReport(r.body),
        ...(depthScale === null || depthFeet === null ? {} : { depthScale: depthScale.map(({ values: _values, ...row }) => ({ ...row, bone: depthFeet[row.side].bone })) }),
        ...(shade === null ? {} : { depthShade: { k: a.depthShade, selection: shadeSelection, reconstruction, limbs: shade } }),
        legScale: r.legScale.map(({ scale: _scale, asked: _asked, picture: _picture, ...rest }) => rest),
        pivot: r.pivot,
        pelvis: r.pelvis,
        // Only when the sequence carries depth (#281): a sequence without it writes the report it always has.
        ...(layers !== null ? { layers: layers.map((l, frame) => ({ frame, order: l.order, depth: l.depth })) } : {}),
        // Only with --draw-order depth (#304). A key's `t` here is its frame's time, the report's clock (#214); the
        // motion's key is written half a frame before it (#325).
        ...(drawOrder === null ? {} : { drawOrder: orderReport(inputs, r, order) }),
        // Only with --contact-keys (#303).
        ...(r.feet?.contactKeys !== undefined && contactKeysSnapshot !== null ? { contactKeys: contactReport(inputs, r) } : {}),
        stance: stanceReport(r),
        feet: feetReport(r, feetReading),
        shear,
        idleDropped: idle === null ? null : idle.dropped,
        idleKeptOut: idle === null ? null : idle.keptOut,
        merged: fragment.map((tr) => ({ track: trackLabel(tr, groups), keys: tr.keys.length })),
        reduce: reduced === null ? null : { tolerance: a.reduce, ...(a.reduceChains === undefined ? {} : { chains: a.reduceChains }), ...(held.length === 0 ? {} : { held }), ...(reduced.unsmoothed === undefined ? {} : { unsmoothed: reduced.unsmoothed }), hipTolerance: a.reduceHip ?? null, rows: reduced.rows, ankleDrift: drift },
      }, map, { frameTimes: r.times }, readRenderDomain(f, seamRead.frames, doc.slots.length > 0, a.name), {rig:rigSnapshot.identity,map:mapSnapshot.identity,pose:poseSnapshot.identity});
    checkGatedPaths(inputs, g1.build, doc.pages, f.frames);
    if (a.build !== undefined) {
      // Built again where it will live, not copied: rigc's page paths are relative to the build (#18).
      replaceBuild(resolve(a.build), (out) => {
        const kept = buildInto(input.rig, join(dirname(g1.build), 'motion.json'), out, a.profile, undefined, a.images);
        if (!kept.green) throw new Refusal([{ code: 'RIG_GATE', text: `rigc build into --build ${a.build} is red where the same build was green in scratch (exit ${kept.run.status}); nothing written` }, ...kept.fails.map((x) => ({ code: 'RIGC', text: x }))]);
        // The kept build reads the rig again; its bytes must still match the report.
        recheckInputs();
        writeFileSync(join(out, PROVENANCE_FILE), buildRecord(inputs, rigc.version, options, reconstruction));
        refreshBuildDirs(inputs);
      });
      say(`  RECORD ${PROVENANCE_FILE} written beside the build (reference: ${a.reference ?? 'none given'})`);
    } else recheckInputs();
    for (const [dir, flags] of makeDirs) {
      mkdirSync(dir, { recursive: true });
      tell(madeLine(dir, flags));
    }
    const previous = writeOutputs(inputs, solved, gated, f, reportText);

    if (output === 'summary') for (const l of summaryLines({ gate: gateText, feet: feetReading, stance: r.stance, jitter, landings, times: r.times })) tell(`  ${l}`);
    if (a.camera !== undefined) tell(`  wrote ${a.camera} — camera track (${r.figureScale.frames.length} frames)`);
    tell(reportLine(report, a.report === undefined, previous));
    tell(`  wrote ${a.out} — animations: ${Object.keys(motion.animations).join(', ')}`);
    return { lines, written: true };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The STANCE lines (#60): one per run of planted-both, lifted or (#114) below
 * frames, with the tolerance and the stretch keyed; one per run a stretch was
 * capped.
 */
export function stanceLines(st: Stance, times: readonly number[], unit?: StanceUnit): string[] {
  // #237: what the tolerance is in px and in LEG-SCALE's straight length, and that "kept" is true only where no clamp moved the ankle.
  const kept = (r: Stance['runs'][number]): string => {
    if (r.moved === undefined) return "the pose's height kept";
    const all = r.frames[1] - r.frames[0] + 1;
    const head = r.moved.count === all ? `the pose's height not kept on any of its ${all} frame(s)` : `the pose's height kept on ${all - r.moved.count} of its ${all} frame(s)`;
    return `${head}; on ${r.moved.count} (frames ${r.moved.frames.map(spanOf).join(', ')}) --leg-scale's clamps moved the free ankle off it, ${shiftText(r.moved, unit, "the pose's")}`;
  };
  return formatStance(st, times, unit, kept);
}

const spanOf = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);

/** rig-c/pose#239: the report's `wrote` line — whether it was the default, and the mtime of the report it replaced. */
export function reportLine(report: string, byDefault: boolean, previous: Date | null): string {
  return `  wrote ${report} — the run's report (rig-pose-report/1)${byDefault ? ', beside --out by default; name another path with --report' : ''}${previous === null ? '' : `; it replaced the report there last written ${previous.toISOString()}`}`;
}
