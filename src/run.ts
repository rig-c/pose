/**
 * `rig-pose retarget`, end to end: read, gate the rig as it is, retarget (the
 * switches and the range clamp included), gate it with the animation in,
 * measure where the rig landed, read the folds (and which no switch covers),
 * and write — only when every check passed.
 */
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { shadeLimit } from './depthshade.ts';
import { trackLabel } from './idle.ts';
import type { Stance } from './legs.ts';
import type { JointMap, Rest } from './map.ts';
import { madeLine } from './outdir.ts';
import { Refusal } from './problems.ts';
import { PROVENANCE_FILE } from './provenance.ts';
import { reduceScale, SCALE_REDUCE, smoothTrunk, type Reduced, type ReduceRow } from './reduce.ts';
import { reportRenderDomain, writeReport } from './report.ts';
import type { retarget, ScaleBand, ScaleFit } from './retarget.ts';
import { buildInto, gate } from './rigc.ts';
import { scalePairWarning } from './scalepair.ts';
import { measureDepthScaleLanding, measureLanding, poseFrames } from './verify.ts';
import { reductionBoundaries, supportBatches } from './run-boundaries.ts';
import { reduceDenseTracks } from './run-dense.ts';
import { describeFace, describeRun, describeSequence, runLog, segmentClause } from './run-diagnostics.ts';
import { describeFeet, legBonesOf, shiftText, type StanceUnit } from './run-feet.ts';
import { gateMotion } from './run-gate.ts';
import { assertReportInputs, readRunInputs, unreadMotionHint, unreadMotionLine } from './run-inputs.ts';
import { measureBuild } from './run-measure.ts';
import { resolveDrawOrder } from './run-order.ts';
import { resolvedOptions, writeOutputs } from './run-output.ts';
import { assertRunPaths, checkGatedPaths, refreshBuildDirs } from './run-paths.ts';
import { describeRetarget } from './run-readings.ts';
import { readRender } from './run-render.ts';
import { bodyReport, buildRecord, contactReport, feetReport, orderReport, stanceReport } from './run-report-fields.ts';
import { indexTracks, reduceScaledTracks } from './run-scaled-tracks.ts';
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
      for (const [i, figure] of r.figureScale.frames.entries()) {
        const cameraScale = seq.camera?.[i]?.s ?? 1;
        const videoScale = figure.s * cameraScale;
        if (!Number.isFinite(videoScale)) {
          throw new Refusal([{ code: 'POSE_CAMERA', text: `--camera ${a.camera} frame ${i}: videoS is ${videoScale} (figure scale ${figure.s} × camera scale ${cameraScale}); expected a finite product` }]);
        }
      }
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
      // #283: a chain's own tolerance is added as the run's is; the sum is rounded only under a per-chain --reduce.
      if (l.kind === 'angle') return { ...l, tolerance: a.reduceChains === undefined ? l.tolerance + a.reduce : Number((l.tolerance + reduceOf!(l.bone)).toPrecision(12)) };
      if (l.kind === 'origin' && a.reduceHip !== undefined) return { ...l, tolerance: l.tolerance + a.reduceHip };
      if (l.kind !== 'foot') return l;
      const ankle = l.bone.replace(/:tip$/, '');
      const prior = drift.find((d) => d.bone === l.bone);
      const by = prior?.reduce ?? footReduce(rest, r, ankle, a.reduce, a.reduceHip, a.reduceChains === undefined ? undefined : reduceOf!);
      // #251: on its support frames every mapped bone from the hip down was kept at its target, so only the hip's tolerance moves it.
      const hip = a.reduceHip ?? 0;
      if (prior === undefined) {
        const lb = legBonesOf(map);
        const side = lb?.r.ankle === ankle ? 'r' : lb?.l.ankle === ankle ? 'l' : null;
        const legs = (u: number) => (side === null || r.rigLeg === null ? null : u / r.rigLeg[side]);
        const held = support === undefined ? {} : { support: side === null || support[side].size === 0 ? null : { reduce: hip, units: l.tolerance + hip, legLengths: legs(l.tolerance + hip) } };
        // #283: under a per-chain --reduce, the tolerance its leg was reduced within.
        const leg = a.reduceChains === undefined ? {} : { legTolerance: legTolerance(rest, r, ankle, reduceOf!) };
        drift.push({ bone: l.bone, side, plant: l.tolerance, reduce: by, units: l.tolerance + by, legLengths: legs(l.tolerance + by), ...held, ...leg });
      }
      return { ...l, tolerance: l.tolerance + (l.on === 'support' ? hip : by) };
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
      }, map, { frameTimes: r.times }, f.meshes !== null && doc.slots.length > 0 ? reportRenderDomain(JSON.parse(readFileSync(join(f.frames, '..', 'frames.json'), 'utf8')), a.name) : seamRead.frames === null ? null : reportRenderDomain(seamRead.frames, a.name), {rig:rigSnapshot.identity,map:mapSnapshot.identity,pose:poseSnapshot.identity});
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

/** Keep the previous build recoverable until the replacement and its record are ready. */
function replaceBuild(out: string, write: (out: string) => void): void {
  const backup = lstatSync(out, { throwIfNoEntry: false }) === undefined
    ? null
    : mkdtempSync(join(dirname(out), '.rig-pose-build-'));
  const prior = backup === null ? null : join(backup, 'previous');
  if (backup !== null) {
    try {
      renameSync(out, prior!);
    } catch (error) {
      rmSync(backup, { recursive: true, force: true });
      throw error;
    }
  }
  try {
    write(out);
  } catch (error) {
    // On a first build, retain the green model as evidence of what the gate
    // consumed if the inputs changed. It has no provenance record or report.
    if (prior === null && error instanceof Refusal && error.problems.some(p => p.code === 'REPORT_INPUTS_CHANGED')) throw error;
    try {
      rmSync(out, { recursive: true, force: true });
      if (prior !== null) renameSync(prior, out);
    } catch (restoreError) {
      const original = error instanceof Refusal ? error.problems : [{ code: 'RIG_BUILD', text: String(error) }];
      throw new Refusal([...original, { code: 'ARG_PATH', text: `--build ${out}: could not roll back the failed build${prior === null ? '' : `; the previous build is at ${prior}`}: ${String(restoreError)}` }]);
    }
    if (backup !== null) rmSync(backup, { recursive: true, force: true });
    throw error;
  }
  if (backup !== null) rmSync(backup, { recursive: true, force: true });
}

/**
 * The retarget's rotate tracks (and with a hip tolerance, its translate) thinned
 * in place (#32), on the final keys: the plant, the one floor, the stretches and
 * the in-place closure all live inside `retarget`, so they are done (#94). Kept
 * regardless, per bone: the frames either side of each switch boundary on the
 * chains it changes, and the edges of every FLIP spread, SHORT span and RANGE
 * run on it (the first and last frame the reducer keeps).
 *
 * With `keepPlanted` (#251): every frame of each support span, on every mapped
 * bone from the hip down to that side's ankle — kept frames are keyed at their
 * target, so the planted ankle lands as dense there, but for the hip's own
 * tolerance.
 *
 * With scaled bones (`--leg-scale`, the stretches; #94): a scaled bone's
 * `scalex` is thinned within `SCALE_REDUCE`, and a mapped bone under a scaled
 * bone — keyed through its parent's posed matrix (legs.ts) — is re-solved
 * through its parent as reduced and thinned with its error read as the world
 * aim and length it lands on (`reduceUnderScale`). With none, this is #32's
 * reduction, unchanged.
 */
function reduceTracks(r: ReturnType<typeof retarget>, map: JointMap, rest: Rest, tolerance: number, hipTolerance: number | undefined, keepPlanted: boolean, tolOf: (bone: string) => number = () => tolerance): Reduced {
  const n = r.times.length;
  const { keep, add } = reductionBoundaries(r, map);
  const mapped = new Set(r.targets.keys());
  if (keepPlanted && r.feet !== null && r.ankles !== null) {
    for (const s of r.feet.supports) {
      for (const frames of supportBatches(s.frames)) {
        for (let b: string | null = r.ankles.bones[s.side]; b !== null; b = rest.get(b)!.parent) {
          if (mapped.has(b)) add(b, ...frames);
          if (b === r.origin?.bone) break;
        }
      }
    }
  }
  const tracks = indexTracks(r, rest, mapped);
  const { rotate, scalex, under } = tracks;
  // #283: a bone whose chain --reduce names carries its own tolerance; every other takes the run's.
  const own = (b: string): { tolerance?: number } => (tolOf(b) === tolerance ? {} : { tolerance: tolOf(b) });
  const { bones, out } = reduceDenseTracks(r, rest, tracks, keep, tolerance, hipTolerance, own);
  if (scalex.size === 0) return out;

  // #116: smooth the trunk-and-head chain within the stated tolerance while keeping limb landings and jitter within 0.04.
  const trunkBones = new Set(
    map.chains
      .filter((c) => c.bones.length === 1 && !(c.joints.includes('r_hip') && c.joints.includes('l_hip')))
      .map((c) => c.bones[0]!),
  );
  smoothTrunk(r.times, bones, tolerance, out, trunkBones);
  for (const [bone, keys] of out.rotate) rotate.get(bone)!.keys = keys;

  // #94: the scales of the bones the key formula holds for, then the bones under a scaled bone, parents first.
  const rows = new Map<string, ReduceRow>();
  for (const row of out.rows) if (row.kind === 'angle') rows.set(`rotate ${row.bone}`, row);
  const scaleAt = new Map<string, number[]>();
  const keepOf = (b: string) => keep.get(b) ?? new Set<number>();
  for (const [bone, tr] of scalex) {
    if (under(bone)) continue;
    const red = reduceScale(r.times, bone, r.scales.get(bone) ?? tr.keys.map((k) => k.v[0]!), keepOf(bone), SCALE_REDUCE);
    tr.keys = red.keys;
    scaleAt.set(bone, red.at);
    rows.set(`scalex ${bone}`, red.row);
  }
  return reduceScaledTracks({ r, rest, mapped, tracks, n, tolerance, own, keepOf, out, scaleAt, rows });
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

/**
 * The SCALE reading's remedy lines (rig-c/pose#240): the scale segment's median
 * against its 95th percentile, the legs' and hips' bands beside the factor (and
 * the line naming a factor outside both), and the hip's travel, pose beside rig.
 */
export function scaleFitLines(factor: number, f: ScaleFit): string[] {
  const out: string[] = [];
  const sg = f.segment;
  const band = (b: ScaleBand) => `${b.lo.toFixed(5)}–${b.hi.toFixed(5)}`;
  const within = (w: boolean) => (w ? 'within' : 'outside');
  const leg = f.leg === null ? 'leg not read (needs both legs)' : `leg ${band(f.leg.band)} (${within(f.leg.within)})`;
  const hip = f.hip === null ? 'hip not read (needs both legs and both hips)' : `hip ${band(f.hip.band)} (${within(f.hip.within)})`;
  out.push(`bands, rig ÷ picture at its 95th percentile – median: ${leg}, ${hip}; scale.factor ${factor.toFixed(5)} (within: rig ÷ factor inside the picture's lengths ± 1 px)`);
  if (f.outside === true) {
    out.push(`outside both bands: scale.factor ${factor.toFixed(5)} sizes the figure as neither its legs nor its hips do — "translate" "scale" ${sg.joints[0]} → ${sg.joints[1]} is proportioned unlike the rig; a pair on the legs or hips reads inside a band`);
  }
  const t = f.travel;
  const per = (v: { legs: [number, number] | null; hips: [number, number] | null }, k: 0 | 1) => `${v.legs === null ? '' : ` = ${v.legs[k].toFixed(3)} legs`}${v.hips === null ? '' : ` = ${v.hips[k].toFixed(3)} hips`}`;
  out.push(`hip travel (${t.joint} → bone "${t.bone}"), range: pose x ${t.pose.x.toFixed(2)}px${per(t.pose, 0)}, y ${t.pose.y.toFixed(2)}px${per(t.pose, 1)}; rig x ${t.rig.x.toFixed(2)}${per(t.rig, 0)}, y ${t.rig.y.toFixed(2)}${per(t.rig, 1)}`);
  return out;
}

/**
 * The SHEAR line's remedy clause (rig-c/pose#240): where the shear comes from
 * and the rig spec's `inherit` setting that removes it. Nothing on a shear that
 * prints as 0.00°, the line's own precision.
 */
export function shearRemedy(x: { bone: string; shear: number }, rest: Rest, measured: ReadonlyArray<{ bone: string }>): string {
  if (x.shear.toFixed(2) === '0.00') return '';
  const b = rest.get(x.bone);
  if (b === undefined) return '';
  const inherit = b.inherit ?? 'normal';
  const parent = b.parent;
  const carried = parent !== null && measured.some((m) => m.bone === parent);
  if (inherit === 'normal' && carried) {
    return `; it inherits "normal" from scaled "${parent}" — "inherit": "noScale" on bone "${x.bone}" in the rig spec unshears its art and still turns it with "${parent}" ("onlyTranslation" also stops the turn)`;
  }
  if (inherit !== 'normal') return `; bone "${x.bone}" inherits "${inherit}", so the shear is not carried from "${parent ?? 'its parent'}"`;
  return `; its parent ${parent === null ? 'is none' : `"${parent}" is not scaled`}, so the shear is not carried from above`;
}
