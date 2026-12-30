/**
 * `rig-pose retarget`, end to end: read, gate the rig as it is, retarget (the
 * switches and the range clamp included), gate it with the animation in,
 * measure where the rig landed, read the folds (and which no switch covers),
 * and write — only when every check passed.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { cleanLine, cleanSummaryLine } from './clean.ts';
import { shadeLimit } from './depthshade.ts';
import { bodyLine, faceLine } from './face.ts';
import { trackLabel } from './idle.ts';
import { groupsReport } from './layout.ts';
import type { Stance } from './legs.ts';
import type { JointMap, Rest } from './map.ts';
import { madeLine } from './outdir.ts';
import { Refusal } from './problems.ts';
import { PROVENANCE_FILE, provenanceText } from './provenance.ts';
import { M2_IDENTITY, mulM2, reduceKeys, reduceScale, reduceUnderScale, SCALE_REDUCE, setupLocal, smoothTrunk, type M2, type ReduceBone, type Reduced, type ReduceRow, type UnderBone } from './reduce.ts';
import { reportRenderDomain, writeReport } from './report.ts';
import { nodLine, type retarget, type MotionTrack, type ScaleBand, type ScaleFit } from './retarget.ts';
import { buildInto, gate } from './rigc.ts';
import { scalePairWarning } from './scalepair.ts';
import { measureDepthScaleLanding, measureLanding, poseFrames } from './verify.ts';
import { cameraLine, writeCamera } from './run-camera.ts';
import { boundText, describeFeet, legBonesOf, legRangeLine, pxPair, shiftText, stanceUnitLine, type StanceUnit } from './run-feet.ts';
import { gateMotion } from './run-gate.ts';
import { assertReportInputs, readRunInputs, unreadMotionHint, unreadMotionLine } from './run-inputs.ts';
import { measureBuild } from './run-measure.ts';
import { resolveDrawOrder } from './run-order.ts';
import { describeRetarget } from './run-readings.ts';
import { readRender } from './run-render.ts';
import { solvePose } from './run-solve.ts';
import { gateLine, summaryLines } from './run-summary.ts';
import { ankleDriftLine, chainsText, describeReduction, footReduce, heldLine, holdParents, legTolerance, supportFrames, type AnkleDrift } from './run-tolerances.ts';
import { composeTracks } from './run-tracks.ts';
import type { RetargetArgs, RunResult } from './run-types.ts';

// Keep the command's original entry points explicit. Stage helpers stay internal.
export { lineOf } from './problems.ts';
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
  const lines: string[] = [];
  const output = a.output ?? 'default';
  /** A line every mode prints: the run line, the summary lines, the `wrote` lines. */
  const tell = (l: string) => {
    lines.push(l);
    log(l);
  };
  /** A line of the full output: default and --verbose print it; --summary does not. */
  const say = (l: string) => {
    if (output !== 'summary') tell(l);
  };
  const inputs = readRunInputs(a);
  const {
    report, makeDirs, input, base, idleName, fragment, rigSnapshot, mapSnapshot, poseSnapshot,
    map, shadeSelection, seq, frames, layout, contactKeysSnapshot, shoulder, depthScale, times,
  } = inputs;
  let { reduceOf } = inputs;

  const scratch = mkdtempSync(join(tmpdir(), 'rig-pose-'));
  try {
    // The rig as it stands, through the gate, so the rest pose is rig-c's reading of a green build.
    const g0 = gate(input.rig, base, join(scratch, 'base'), a.profile, a.images);
    if (!g0.green) {
      throw new Refusal([{ code: 'RIG_GATE_BASE', text: `${input.rig} with ${input.motion ?? 'no motion spec'} is red under rigc build --profile ${a.profile} before any animation is added (exit ${g0.run.status})${unreadMotionHint(a.rig, input.motion)}` }, ...g0.fails.map((f) => ({ code: 'RIGC', text: f }))]);
    }
    const solved = solvePose(inputs, g0.build);
    const { rigc, rest, depthFeet, r } = solved;
    tell(`rig-pose retarget: ${seq.frames.length} frame(s), ${r.animation.duration.toFixed(3)}s, onto "${input.name}" as "${a.name}" — ${r.animation.tracks.length} track(s); min-score ${a.minScore}, flip ${a.flip === 'off' ? 'off' : `${a.flip}°`}, short ${a.short}, bends ${a.bends} (tolerance ${a.bendTolerance}°)${a.legScale !== undefined && a.legScale !== 'off' ? `, leg-scale ${a.legScale[0]}–${a.legScale[1]}` : ''}${a.plantFeet === true ? ', plant-feet' : ''}${a.stance !== undefined && a.stance !== 'off' ? `, stance ${a.stance}` : ''}${a.raisedByHead === true ? ', raised-by-head' : ''}${a.carryIdle === true ? ', carry-idle' : ''}${a.merge !== undefined ? `, merge ${a.merge}` : ''}${a.clothTrackFile !== undefined ? `, cloth-track ${a.clothTrackFile}` : ''}${a.reduce !== undefined ? `, reduce ${a.reduce}°${chainsText(a.reduceChains)}${a.reduceHip !== undefined ? ` (hip ${a.reduceHip} units)` : ''}${a.reduceKeepPlanted === true ? ', planted legs kept dense' : ''}` : ''}`);
    say(`  RIGC   rig-c ${rigc.version} (${rigc.entry}) gates and poses this run`);
    // #250: the gate was green without it, so nothing else would say the rig's own animations are not in --out.
    const unread = unreadMotionLine(a.rig, input.motion);
    if (unread !== null) tell(`  MOTION ${unread}`);
    say(`  CLEAN  ${output === 'verbose' ? cleanLine(seq.cleaned!) : cleanSummaryLine(seq.cleaned!)}`);
    if (a.smoothAlias !== undefined) say(`  SMOOTH --smooth is carried by clean; ignored (given ${a.smoothAlias}; this sequence was cleaned with legs ${seq.cleaned!.params.legs}, rest ${seq.cleaned!.params.rest})`);
    if (seq.camera !== undefined) say(`  CAMERA ${cameraLine(seq.camera, times, seq.cameraSource)}`);
    else if (a.plantFeet === true) say('  CAMERA none in the sequence: --plant-feet reads the picture as a fixed camera, so a zoom or a pan in the video moves the floor with it and the floor may step with the picture (tools/scan.py reads the camera, rig-c/pose#63)');
    if (r.scale !== null) {
      const fit = r.scaleFit === null ? [] : scaleFitLines(r.scale.factor, r.scaleFit);
      say(`  SCALE  ${r.scale.factor.toFixed(5)} rig units per picture px (rig ${r.scale.rig.toFixed(2)} / pose median ${r.scale.pose.toFixed(2)})${r.scaleFit === null ? '' : `; ${segmentClause(r.scaleFit)}`}`);
      for (const l of fit) say(`  SCALE  ${l}`);
      const pairWarning = scalePairWarning(rest, map, frames, a.minScore);
      if (pairWarning !== null) tell(`  ${pairWarning}`);
    }
    describeRetarget(inputs, r, output, say);
    const { layers, drawOrder, layoutGroups, authoredOrder } = resolveDrawOrder(inputs, solved, say);
    describeFeet(r, seq, map, rest, say);
    if (r.stance !== null) for (const l of stanceLines(r.stance, r.times, r.feet === null || r.legStraight === null ? undefined : { legLength: r.feet.legLength, straight: r.legStraight, rigLeg: r.rigLeg })) say(`  STANCE ${l}`);
    const nod = nodLine(r.headNod, r.nodSkipped, map.face?.pitch !== undefined);
    if (nod !== null) say(`  NOD    ${nod}`);
    if (r.face !== null) say(`  FACE   ${faceLine(r.face)}`);
    if (r.body !== null) say(`  BODY   ${bodyLine(r.body)}`);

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
    const landings = [...measureLanding(doc, a.name, map, r, posed, support), ...(depthScale === null || depthFeet === null ? [] : measureDepthScaleLanding(doc, a.name, r.times, depthScale, depthFeet))].map((l) => {
      if (a.reduce === undefined || (depthFeet !== null && Object.values(depthFeet).some(f => l.bone.startsWith(`${f.bone}:`)))) return l;
      // #283: a chain's own tolerance is added as the run's is; the sum is rounded only under a per-chain --reduce.
      if (l.kind === 'angle') return { ...l, tolerance: a.reduceChains === undefined ? l.tolerance + a.reduce : Number((l.tolerance + reduceOf!(l.bone)).toPrecision(12)) };
      if (l.kind === 'origin' && a.reduceHip !== undefined) return { ...l, tolerance: l.tolerance + a.reduceHip };
      if (l.kind !== 'foot') return l;
      const ankle = l.bone.replace(/:tip$/, '');
      const by = footReduce(rest, r, ankle, a.reduce, a.reduceHip, a.reduceChains === undefined ? undefined : reduceOf!);
      // #251: on its support frames every mapped bone from the hip down was kept at its target, so only the hip's tolerance moves it.
      const hip = a.reduceHip ?? 0;
      if (!drift.some((d) => d.bone === l.bone)) {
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
    const { jitter, posture, feetReading, shear } = measureBuild(inputs, solved, tracks, gated, posed, landings, say);
    for (const x of shear) say(`  SHEAR  bone "${x.bone}": art sheared up to ${x.shear.toFixed(2)}° (frame ${x.frame}); world x axis ${x.x[0].toFixed(3)} … ${x.x[1].toFixed(3)}, y axis ${x.y[0].toFixed(3)} … ${x.y[1].toFixed(3)} of setup — a scaled bone, or one under it; a reading${shearRemedy(x, rest, shear)}`);

    const { f, uncovered, seamRead } = readRender(inputs, solved, gated, scratch, say);

    // #240: what --reduce allowed each ankle, at the end of the run, from the same figure the LAND check applied.
    for (const d of drift) say(`  REDUCE ${ankleDriftLine(d)}`);

    assertReportInputs([rigSnapshot,mapSnapshot,poseSnapshot]);
    if (shoulder !== null) assertReportInputs(shoulder.snapshots);
    // Every retarget option as resolved: the report's `options`, and with the name the build record's `flags` (#270).
    const options = { ...(shoulder === null ? {} : { shoulderLift: a.shoulderLiftFile }), minScore: a.minScore, flip: a.flip, short: a.short, bends: a.bends, bendTolerance: a.bendTolerance, switchTolerance: a.switchTolerance, switchMin: a.switchMin, switchAt: a.switchAt, profile: a.profile, legScale: a.legScale ?? 'off', ...(a.depthScale === undefined ? {} : { depthScale: a.depthScale }), ...(a.depthShade === undefined ? {} : { depthShade: a.depthShade, depthShadeChains: shadeSelection!.chains }), plantFeet: a.plantFeet === true, stance: a.stance ?? 'off', floor: a.floor ?? null, raisedByHead: a.raisedByHead === true, idle: idleName, carryIdle: a.carryIdle === true, merge: a.merge ?? null, reduce: a.reduce ?? 'off', ...(a.reduceChains === undefined ? {} : { reduceChains: a.reduceChains }), reduceHip: a.reduceHip ?? 'off', ...(a.reduceKeepPlanted === true ? { reduceKeepPlanted: true } : {}), ...(a.drawOrder !== undefined ? { drawOrder: a.drawOrder } : {}), ...(a.contactKeysFile !== undefined ? { contactKeys: a.contactKeysFile } : {}), ...(a.clothTrackFile !== undefined ? { clothTrack: a.clothTrackFile } : {}), ...(a.clothWindows !== undefined ? { clothWindows: a.clothWindows.map((w) => `${w.from}-${w.to}`).join(',') } : {}), ...(a.skirtSlots !== undefined ? { skirtSlots: a.skirtSlots } : {}) };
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
        body: r.body === null
          ? null
          : {
              standing: r.body.standing,
              read: { yaw: r.body.read.yaw, opening: r.body.read.opening },
              over45: r.body.over45,
              framesOver45: r.body.framesOver45,
              ...(r.body.yaw === undefined ? {} : { yaw: { bone: r.body.yaw.bone, limits: r.body.yaw.limits, knee: r.body.yaw.knee, read: r.body.yaw.read, mapped: r.body.yaw.mapped, scale: r.body.yaw.scale, corr: r.body.yaw.corr } }),
              ...(r.body.sets === undefined ? {} : { sets: r.body.sets }),
            },
        ...(depthScale === null || depthFeet === null ? {} : { depthScale: depthScale.map(({ values: _values, ...row }) => ({ ...row, bone: depthFeet[row.side].bone })) }),
        ...(shade === null ? {} : { depthShade: { k: a.depthShade, selection: shadeSelection, reconstruction, limbs: shade } }),
        legScale: r.legScale.map(({ scale: _scale, asked: _asked, picture: _picture, ...rest }) => rest),
        pivot: r.pivot,
        pelvis: r.pelvis,
        // Only when the sequence carries depth (#281): a sequence without it writes the report it always has.
        ...(layers !== null ? { layers: layers.map((l, frame) => ({ frame, order: l.order, depth: l.depth })) } : {}),
        // Only with --draw-order depth (#304). A key's `t` here is its frame's time, the report's clock (#214); the
        // motion's key is written half a frame before it (#325).
        ...(drawOrder !== null ? { drawOrder: { source: authoredOrder.swings.length === 0 ? 'depth' : a.drawOrder === 'depth' ? 'depth+authored' : 'authored', ...(authoredOrder.swings.length === 0 ? {} : { authored: authoredOrder.swings }), pairs: drawOrder.pairs, keys: drawOrder.keys.map((k) => ({ ...k, t: r.times[k.frame]! })), spans: drawOrder.spans, gaps: drawOrder.gaps ?? [], ...(layoutGroups !== null ? groupsReport(layout, layoutGroups) : {}) } } : {}),
        // Only with --contact-keys (#303).
        ...(r.feet?.contactKeys !== undefined && contactKeysSnapshot !== null ? { contactKeys: { path: a.contactKeysFile, sha256: createHash('sha256').update(contactKeysSnapshot).digest('hex'), keys: r.feet.contactKeys.keys.length, from: r.feet.contactKeys.from, changed: r.feet.contactKeys.changed, kept: r.feet.contactKeys.kept, unreached: r.feet.contactKeys.unreached } } : {}),
        stance: r.stance === null ? null : { tolerance: r.stance.tolerance, release: r.stance.release, minSeconds: r.stance.minSeconds, bounds: r.stance.bounds, ...(r.stance.range === undefined ? {} : { range: r.stance.range }), runs: r.stance.runs, over: r.stance.over },
        feet: r.feet === null ? null : { planted: r.planted, legLength: r.feet.legLength, straight: r.legStraight, rigLeg: r.rigLeg, segments: r.segments, supports: r.feet.supports, jumps: r.feet.jumps, steps: r.feet.steps, changes: r.feet.changes, ...(r.feet.lowered === undefined ? {} : { lowered: r.feet.lowered }), ...(r.feet.tracked === undefined ? {} : { tracked: r.feet.tracked }), floor: r.floor?.y ?? null, shifts: r.floor?.shifts ?? [], blend: r.blendHold === null ? null : { bounds: r.blendHold.bounds, ...(r.blendHold.range === undefined ? {} : { range: r.blendHold.range }), runs: r.blendHold.runs, over: r.blendHold.over }, reading: feetReading, closure: r.closure },
        shear,
        idleDropped: idle === null ? null : idle.dropped,
        idleKeptOut: idle === null ? null : idle.keptOut,
        merged: fragment.map((tr) => ({ track: trackLabel(tr, groups), keys: tr.keys.length })),
        reduce: reduced === null ? null : { tolerance: a.reduce, ...(a.reduceChains === undefined ? {} : { chains: a.reduceChains }), ...(held.length === 0 ? {} : { held }), ...(reduced.unsmoothed === undefined ? {} : { unsmoothed: reduced.unsmoothed }), hipTolerance: a.reduceHip ?? null, rows: reduced.rows, ankleDrift: drift },
      }, map, { frameTimes: r.times }, f.meshes !== null && doc.slots.length > 0 ? reportRenderDomain(JSON.parse(readFileSync(join(f.frames, '..', 'frames.json'), 'utf8')), a.name) : seamRead.frames === null ? null : reportRenderDomain(seamRead.frames, a.name), {rig:rigSnapshot.identity,map:mapSnapshot.identity,pose:poseSnapshot.identity});
    if (a.build !== undefined) {
      // Built again where it will live, not copied: rigc's page paths are relative to the build (#18).
      rmSync(a.build, { recursive: true, force: true });
      const kept = buildInto(input.rig, join(dirname(g1.build), 'motion.json'), resolve(a.build), a.profile, undefined, a.images);
      if (!kept.green) throw new Refusal([{ code: 'RIG_GATE', text: `rigc build into --build ${a.build} is red where the same build was green in scratch (exit ${kept.run.status}); nothing written` }, ...kept.fails.map((x) => ({ code: 'RIGC', text: x }))]);
    }
    // The kept build reads the rig again; its bytes must still match the report.
    assertReportInputs([rigSnapshot,mapSnapshot,poseSnapshot]);
    if (shoulder !== null) assertReportInputs(shoulder.snapshots);
    if (a.build !== undefined) {
      // #270: what made the build, beside it — the inputs as given with the bytes' hashes (the ones just
      // re-checked), the versions, the options; `reference` only when the author gave one.
      writeFileSync(join(a.build, PROVENANCE_FILE), provenanceText({
        rigc: rigc.version,
        rig: { path: a.rig, sha256: rigSnapshot.identity.sha256 },
        map: { path: a.map, sha256: mapSnapshot.identity.sha256 },
        sequence: { path: a.pose, sha256: poseSnapshot.identity.sha256, source: seq.source },
        name: a.name,
        options,
        ...(reconstruction === null ? {} : { depthShade: reconstruction }),
        ...(shoulder === null ? {} : { shoulderLift: shoulder.inputs }),
        ...(a.reference === undefined ? {} : { reference: a.reference }),
      }));
      say(`  RECORD ${PROVENANCE_FILE} written beside the build (reference: ${a.reference ?? 'none given'})`);
    }
    for (const [dir, flags] of makeDirs) {
      mkdirSync(dir, { recursive: true });
      tell(madeLine(dir, flags));
    }
    writeFileSync(a.out, `${JSON.stringify(motion, null, 2)}\n`);
    writeCamera(a, input, seq, r);
    if (a.render !== undefined && f.meshes !== null && f.frames !== '') {
      rmSync(a.render, { recursive: true, force: true });
      cpSync(f.frames, a.render, { recursive: true });
    }
    const previous = existsSync(report) ? statSync(report).mtime : null;
    writeFileSync(report, reportText);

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
  const keep = new Map<string, Set<number>>();
  const add = (bone: string, ...frames: number[]) => {
    const s = keep.get(bone) ?? new Set<number>();
    for (const f of frames) if (f >= 0 && f < n) s.add(f);
    keep.set(bone, s);
  };
  for (const sw of r.switches) {
    for (const c of map.chains.filter((x) => sw.chains.includes(x.name))) for (const b of c.bones) add(b, sw.frames[0] - 1, sw.frames[0], sw.frames[1], sw.frames[1] + 1);
  }
  for (const x of [...r.flips, ...r.short, ...r.range]) add(x.bone, x.frames[0], x.frames[1]);
  const mapped = new Set(r.targets.keys());
  if (keepPlanted && r.feet !== null && r.ankles !== null) {
    for (const s of r.feet.supports) {
      const frames = Array.from({ length: s.frames[1] - s.frames[0] + 1 }, (_, k) => s.frames[0] + k);
      for (let b: string | null = r.ankles.bones[s.side]; b !== null; b = rest.get(b)!.parent) {
        if (mapped.has(b)) add(b, ...frames);
        if (b === r.origin?.bone) break;
      }
    }
  }
  const above = (b: string): string | null => {
    for (let p = rest.get(b)!.parent; p !== null; p = rest.get(p)!.parent) if (mapped.has(p)) return p;
    return null;
  };
  const rotate = new Map<string, MotionTrack>();
  const scalex = new Map<string, MotionTrack>();
  for (const tr of r.animation.tracks) {
    if (!('bone' in tr)) continue;
    if (tr.property === 'rotate') rotate.set(tr.bone, tr);
    else if (tr.property === 'scalex') scalex.set(tr.bone, tr);
  }
  /** A bone with a scaled bone above it: keyed through its parent's posed matrix (legs.ts), not by the key formula. */
  const under = (b: string): boolean => {
    for (let p = rest.get(b)!.parent; p !== null; p = rest.get(p)!.parent) if (scalex.has(p)) return true;
    return false;
  };
  const dense = new Map([...rotate].map(([b, tr]) => [b, tr.keys.map((k) => k.v[0]!)]));
  // #283: a bone whose chain --reduce names carries its own tolerance; every other takes the run's.
  const own = (b: string): { tolerance?: number } => (tolOf(b) === tolerance ? {} : { tolerance: tolOf(b) });
  const bones: ReduceBone[] = [...rotate.values()].filter((tr) => !under(tr.bone)).map((tr) => ({ bone: tr.bone, above: above(tr.bone), dense: dense.get(tr.bone)!, keep: keep.get(tr.bone) ?? new Set<number>(), ...own(tr.bone) }));
  const hipTrack = r.origin === null || hipTolerance === undefined ? undefined : r.animation.tracks.find((tr): tr is MotionTrack => 'bone' in tr && tr.property === 'translate' && tr.bone === r.origin!.bone && tr.keys.every((k) => k.ease === undefined));
  const parent = hipTrack === undefined ? null : rest.get(hipTrack.bone)!.parent;
  const pm = parent === null ? null : rest.get(parent)!;
  const out = reduceKeys(r.times, bones, tolerance, hipTrack === undefined ? null : {
    bone: hipTrack.bone,
    dense: hipTrack.keys.map((k) => [k.v[0]!, k.v[1]!]),
    keep: new Set<number>(),
    parent: pm === null ? null : [pm.a, pm.b, pm.c, pm.d],
    tolerance: hipTolerance!,
  });
  for (const [bone, keys] of out.rotate) rotate.get(bone)!.keys = keys;
  if (hipTrack !== undefined && out.hip !== null) hipTrack.keys = out.hip;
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
  /** A bone the key formula holds for: its world turn from setup on every frame as reduced — its dense turn (the keys summed down the mapped chain) plus its world error; an unmapped bone turns with the nearest mapped bone above it. */
  const turnOf = (b: string): number[] => {
    const m = mapped.has(b) ? b : above(b);
    if (m === null) return new Array<number>(n).fill(0);
    const denseTurn = (x: string): number[] => {
      const up = above(x);
      const own = dense.get(x)!;
      if (up === null) return [...own];
      const t = denseTurn(up);
      return own.map((v, i) => v + t[i]!);
    };
    const e = out.errors.get(m)!;
    return denseTurn(m).map((v, i) => v + e[i]!);
  };
  const world0 = (b: string): M2 => {
    const x = rest.get(b)!;
    return [x.a, x.b, x.c, x.d];
  };
  const depth = (b: string): number => {
    let d = 0;
    for (let p = rest.get(b)!.parent; p !== null; p = rest.get(p)!.parent) d++;
    return d;
  };
  const underBones = [...rotate.keys()].filter(under).sort((x, y) => depth(x) - depth(y));
  const noScaleOf = (b: string): 'noScale' | 'noScaleOrReflection' | undefined => {
    const inh = rest.get(b)!.inherit;
    return inh === 'noScale' || inh === 'noScaleOrReflection' ? inh : undefined;
  };
  const given: UnderBone[] = underBones.map((b) => {
    if (!scalex.has(b)) throw new Refusal([{ code: 'POSE_REDUCE', text: `bone "${b}" hangs under a scaled bone and has no scalex track, so it was not keyed through its parent's posed matrix; --reduce re-solves only a bone the legs keyed that way` }]);
    // Up through the unmapped bones between (their setup locals, or their noScale unit frames, #153), to a bone given before it or one the key formula holds for.
    let via: M2 = M2_IDENTITY;
    const steps: Array<{ wp0: M2; w0: M2; inherit?: 'noScale' | 'noScaleOrReflection' }> = [];
    let p = rest.get(b)!.parent!;
    while (under(p) && !mapped.has(p)) {
      const wp0 = world0(rest.get(p)!.parent!);
      const w0 = world0(p);
      via = mulM2(setupLocal(wp0, w0), via);
      const inherit = noScaleOf(p);
      steps.unshift({ wp0, w0, ...(inherit !== undefined ? { inherit } : {}) });
      p = rest.get(p)!.parent!;
    }
    const viaSteps = steps.some((st) => st.inherit !== undefined) ? { steps } : {};
    const parent: UnderBone['parent'] = under(p) ? { under: p, via, ...viaSteps } : { rigid: { turn: turnOf(p), world0: world0(p), scale: scaleAt.get(p) ?? new Array<number>(n).fill(1) }, via, ...viaSteps };
    const wp0 = world0(rest.get(b)!.parent!);
    const w0 = world0(b);
    const inherit = noScaleOf(b);
    return {
      bone: b,
      parent,
      local: setupLocal(wp0, w0),
      ...(inherit !== undefined ? { wp0, w0, inherit } : {}),
      len0: Math.hypot(w0[0], w0[2]),
      target: r.targets.get(b)!,
      asked: r.scales.get(b) ?? new Array<number>(n).fill(1),
      dense: dense.get(b)!,
      keep: keepOf(b),
      ...own(b),
    };
  });
  const red = reduceUnderScale(r.times, given, tolerance, SCALE_REDUCE);
  for (const [bone, keys] of red.rotate) rotate.get(bone)!.keys = keys;
  for (const [bone, keys] of red.scale) scalex.get(bone)!.keys = keys;
  for (const row of red.rows) rows.set(`${row.kind === 'angle' ? 'rotate' : 'scalex'} ${row.bone}`, row);
  // The rows: every rotate track in the animation's order, the hip, then every scalex track.
  const hipRow = out.rows.filter((x) => x.kind === 'origin');
  return {
    ...out,
    rows: [...[...rotate.keys()].map((b) => rows.get(`rotate ${b}`)!), ...hipRow, ...[...scalex.keys()].map((b) => rows.get(`scalex ${b}`)!)],
  };
}

/**
 * The STANCE lines (#60): one per run of planted-both, lifted or (#114) below
 * frames, with the tolerance and the stretch keyed; one per run a stretch was
 * capped.
 */
export function stanceLines(st: Stance, times: readonly number[], unit?: StanceUnit): string[] {
  const span = (x: [number, number]) => (x[0] === x[1] ? `frame ${x[0]} (t=${times[x[0]]!.toFixed(3)}s)` : `frames ${x[0]}–${x[1]} (t=${times[x[0]]!.toFixed(3)}–${times[x[1]]!.toFixed(3)}s)`);
  const tol = unit === undefined ? `the tolerance ${st.tolerance} leg lengths` : `the tolerance ${st.tolerance} leg lengths (${pxPair(st.tolerance, unit.legLength)})`;
  // #237: what the tolerance is in px and in LEG-SCALE's straight length, and that "kept" is true only where no clamp moved the ankle.
  const kept = (r: Stance['runs'][number]): string => {
    if (r.moved === undefined) return "the pose's height kept";
    const all = r.frames[1] - r.frames[0] + 1;
    const head = r.moved.count === all ? `the pose's height not kept on any of its ${all} frame(s)` : `the pose's height kept on ${all - r.moved.count} of its ${all} frame(s)`;
    return `${head}; on ${r.moved.count} (frames ${r.moved.frames.map(spanOf).join(', ')}) --leg-scale's clamps moved the free ankle off it, ${shiftText(r.moved, unit, "the pose's")}`;
  };
  const release = `planted again under ${st.release} of it, ${(st.release * st.tolerance).toFixed(4)}`;
  const NAME: Record<Stance['runs'][number]['state'], string> = { both: 'planted-both', lifted: 'lifted', below: 'below' };
  // An absorbed run lies inside a run of the state it took; the line names that state.
  const around = (r: Stance['runs'][number]) => st.runs.find((x) => x.absorbed !== true && x.side === r.side && x.frames[0] <= r.frames[0] && r.frames[1] <= x.frames[1]);
  const other = (r: Stance['runs'][number]) => NAME[around(r)?.state ?? (r.state === 'both' ? 'lifted' : 'both')];
  const where = (r: Stance['runs'][number]) => (r.state === 'below' ? `its ankle up to ${r.maxDepth!.toFixed(4)} leg lengths below the supporting one in the picture` : `its ankle up to ${r.maxHeight.toFixed(4)} leg lengths above the supporting one in the picture`);
  const out = st.runs.map((r) => (r.absorbed === true
    ? `absorbed: free foot ${r.side} ${span(r.frames)} — read ${r.state === 'both' ? 'planted both' : r.state === 'below' ? 'past the tolerance below' : 'lifted'} (${where(r)}; ${tol}, ${release}) for ${r.frames[1] - r.frames[0] + 1} frame(s), under ${st.minSeconds} s between two ${other(r)} runs; it takes their state`
    : r.state === 'both'
    ? `planted both: free foot ${r.side} ${span(r.frames)} — its ankle up to ${r.maxHeight.toFixed(4)} leg lengths above the supporting one in the picture, within ${tol}; its leg stretched by k ${r.k!.min === r.k!.max ? r.k!.max.toFixed(4) : `${r.k!.min.toFixed(4)} … ${r.k!.max.toFixed(4)}`} (largest ${r.k!.max.toFixed(4)})`
    : r.state === 'below'
    ? `past the tolerance below: free foot ${r.side} ${span(r.frames)} — ${where(r)}, past ${tol} (${release}); a free foot that far below the supporting one is a support error, not a stance: never planted both, ${kept(r)}`
    : `lifted: free foot ${r.side} ${span(r.frames)} — ${where(r)}, over ${tol} (${release}); ${kept(r)}`));
  if (unit !== undefined) out.unshift(stanceUnitLine(st.tolerance, unit));
  if (st.range !== undefined) out.push(legRangeLine('free', st.range, st.bounds));
  for (const o of st.over) out.push(`past the bounds: free foot ${o.side} ${span(o.frames)} — ${o.needed === null ? 'its ankle is not below its leg\'s root, so no stretch reaches the floor' : `the floor needed k ${o.needed.toFixed(4)}, past ${boundText(o.bound ?? st.bounds)}; held at the bound`}, the foot left up to ${o.left.toFixed(2)} units from the floor`);
  return out;
}

const spanOf = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);

/** rig-c/pose#239: the report's `wrote` line — whether it was the default, and the mtime of the report it replaced. */
export function reportLine(report: string, byDefault: boolean, previous: Date | null): string {
  return `  wrote ${report} — the run's report (rig-pose-report/1)${byDefault ? ', beside --out by default; name another path with --report' : ''}${previous === null ? '' : `; it replaced the report there last written ${previous.toISOString()}`}`;
}

/** The SCALE line's own clause (rig-c/pose#240): the median it divides by, against the segment at its longest. */
export function segmentClause(f: ScaleFit): string {
  const sg = f.segment;
  return `the median is ${sg.ratio.toFixed(3)} of its 95th percentile ${sg.straight.toFixed(2)} — under 1, the median frame foreshortens ${sg.joints[0]} → ${sg.joints[1]} and the factor is ${(1 / sg.ratio).toFixed(3)}× the one at its longest`;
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
