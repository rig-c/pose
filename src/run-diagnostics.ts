import { cleanLine, cleanSummaryLine } from './clean.ts';
import { bodyLine, faceLine } from './face.ts';
import { Refusal } from './problems.ts';
import { nodLine, type Retarget, type ScaleFit } from './retarget.ts';
import { cameraLine } from './run-camera.ts';
import type { RunInputs } from './run-inputs.ts';
import type { RetargetArgs } from './run-types.ts';
import type { SolvedPose } from './run-solve.ts';
import { chainsText } from './run-tolerances.ts';

export function runLog(a: RetargetArgs, log: (line: string) => void) {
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
  return { lines, output, tell, say };
}

/** Keep the command header and its full-output diagnostics in emission order. */
export function describeRun(inputs: RunInputs, solved: SolvedPose, tell: (line: string) => void, say: (line: string) => void) {
  const { a, input, seq } = inputs;
  const { r, rigc } = solved;
  tell(`rig-pose retarget: ${seq.frames.length} frame(s), ${r.animation.duration.toFixed(3)}s, onto "${input.name}" as "${a.name}" — ${r.animation.tracks.length} track(s); min-score ${a.minScore}, flip ${a.flip === 'off' ? 'off' : `${a.flip}°`}, short ${a.short}, bends ${a.bends} (tolerance ${a.bendTolerance}°)${a.legScale !== undefined && a.legScale !== 'off' ? `, leg-scale ${a.legScale[0]}–${a.legScale[1]}` : ''}${a.plantFeet === true ? ', plant-feet' : ''}${a.stance !== undefined && a.stance !== 'off' ? `, stance ${a.stance}` : ''}${a.raisedByHead === true ? ', raised-by-head' : ''}${a.carryIdle === true ? ', carry-idle' : ''}${a.merge !== undefined ? `, merge ${a.merge}` : ''}${a.clothTrackFile !== undefined ? `, cloth-track ${a.clothTrackFile}` : ''}${a.reduce !== undefined ? `, reduce ${a.reduce}°${chainsText(a.reduceChains)}${a.reduceHip !== undefined ? ` (hip ${a.reduceHip} units)` : ''}${a.reduceKeepPlanted === true ? ', planted legs kept dense' : ''}` : ''}`);
  say(`  RIGC   rig-c ${rigc.version} (${rigc.entry}) gates and poses this run`);
}

export function describeSequence(inputs: RunInputs, say: (line: string) => void) {
  const { a, seq, times } = inputs;
  say(`  CLEAN  ${a.output === 'verbose' ? cleanLine(seq.cleaned!) : cleanSummaryLine(seq.cleaned!)}`);
  if (a.smoothAlias !== undefined) say(`  SMOOTH --smooth is carried by clean; ignored (given ${a.smoothAlias}; this sequence was cleaned with legs ${seq.cleaned!.params.legs}, rest ${seq.cleaned!.params.rest})`);
  if (seq.camera !== undefined) say(`  CAMERA ${cameraLine(seq.camera, times, seq.cameraSource)}`);
  else if (a.plantFeet === true) say('  CAMERA none in the sequence: --plant-feet reads the picture as a fixed camera, so a zoom or a pan in the video moves the floor with it and the floor may step with the picture (tools/scan.py reads the camera, rig-c/pose#63)');
}

export function describeFace({ map }: RunInputs, r: Retarget, say: (line: string) => void) {
  const nod = nodLine(r.headNod, r.nodSkipped, map.face?.pitch !== undefined);
  if (nod !== null) say(`  NOD    ${nod}`);
  if (r.face !== null) say(`  FACE   ${faceLine(r.face)}`);
  if (r.body !== null) say(`  BODY   ${bodyLine(r.body)}`);
}

/** The SCALE line's own clause (rig-c/pose#240): the median it divides by, against the segment at its longest. */
export function segmentClause(f: ScaleFit): string {
  const sg = f.segment;
  const multiplier = 1 / sg.ratio;
  if (!Number.isFinite(multiplier) || !(multiplier > 0)) {
    throw new Refusal([{ code: 'POSE_SCALE', text: `scale segment ${sg.joints.join(' → ')} has median ${sg.median}px and 95th percentile ${sg.straight}px; the multiplier ${multiplier} must be finite and positive` }]);
  }
  return `the median is ${sg.ratio.toFixed(3)} of its 95th percentile ${sg.straight.toFixed(2)} — under 1, the median frame foreshortens ${sg.joints[0]} → ${sg.joints[1]} and the factor is ${multiplier.toFixed(3)}× the one at its longest`;
}
