import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { readContactKeys } from './contacts.ts';
import { depthRecleanText, forwardShinFrames } from './depth.ts';
import { readDepthScale } from './depthscale.ts';
import { readDepthShade, selectShadeChains, shadeSlots } from './depthshade.ts';
import { readFragment } from './idle.ts';
import { bindingProblems, readLayout } from './layout.ts';
import { readMap } from './map.ts';
import { planOutDirs } from './outdir.ts';
import { convertCoco17, personTrack, readPoseSequence } from './pose.ts';
import { parseJson, Problems, Refusal } from './problems.ts';
import { PROVENANCE_FILE } from './provenance.ts';
import type { ReportInput } from './report.ts';
import { baseMotionOf, resolveRig } from './rigc.ts';
import { partsPath, readSeamPairs } from './seams.ts';
import { readShoulderConfig, readShoulderSignal } from './shoulderlift.ts';
import { reduceTolerances } from './run-tolerances.ts';
import type { RetargetArgs } from './run-types.ts';

export type RunInputs = ReturnType<typeof readRunInputs>;

/** Collect inputs and plan output directories before opening a scratch build. */
export function readRunInputs(a: RetargetArgs) {
  const args = new Problems();
  for (const [flag, path] of [['--map', a.map], ['--pose', a.pose], ['--merge', a.merge], ['--contact-keys', a.contactKeysFile], ['--cloth-track', a.clothTrackFile]] as const) {
    if (path !== undefined && !existsSync(path)) args.add('ARG_PATH', `${flag} ${path} does not exist`);
  }
  // rig-c/pose#239: the report is written unless asked elsewhere — beside the motion, as <out>.report.json.
  const report = a.report ?? defaultReportPath(a.out);
  // A file this run writes goes into a directory the user named: one that is not there yet is made
  // after the run is green (one line says so), as --build and --render make theirs; a file in the way is refused.
  const makeDirs = planOutDirs([['--out', a.out], ['--report', report], ['--camera', a.camera]], args);
  // #284: --build and --render make their own directories (rigc, the copy); a file in the way is refused here, up front.
  planOutDirs([['--build', a.build], ['--render', a.render]], args);
  if (a.reference !== undefined && a.build === undefined) args.add('ARG_REFERENCE', `--reference ${a.reference} needs --build: the record it goes in is written beside the build (${PROVENANCE_FILE})`);
  args.throwIfAny();
  const input = resolveRig(a.rig, a.baseMotion);
  const rigSnapshot = readReportInput(input.rig);
  const base = baseMotionOf(input);
  const animations = base.animations as Record<string, unknown>;
  if (Object.hasOwn(animations, a.name)) throw new Refusal([{ code: 'MOTION_NAME_FREE', text: `the rig's motion spec already has an animation "${a.name}" (it has ${Object.keys(animations).join(', ')}); name this one with --name` }]);
  const idleName = a.idle ?? 'idle';
  if (!Object.hasOwn(animations, idleName) && (a.idle !== undefined || a.carryIdle === true)) {
    throw new Refusal([{ code: 'IDLE_NAME', text: `${a.idle !== undefined ? `--idle "${idleName}"` : '--carry-idle reads the animation "idle", and'} the rig's motion spec ${input.motion === null ? '— there is none, so it has no animations' : `${input.motion} has no animation "${idleName}" (it has ${Object.keys(animations).join(', ') || 'none'})`}; name the rig's idle with --idle` }]);
  }
  // #216: the neighbour pairs, read before any work so a bad --parts is refused first.
  const seamDecl = a.parts === undefined ? null : (() => {
    const path = partsPath(a.parts);
    return { path, pairs: readSeamPairs(readFileSync(path, 'utf8'), path) };
  })();
  const fragment = a.merge === undefined ? [] : readFragment(parseJson(readFileSync(a.merge, 'utf8'), a.merge, 'MERGE_JSON'), a.merge);
  const mapSnapshot = readReportInput(a.map), poseSnapshot = readReportInput(a.pose);
  const map = readMap(mapSnapshot.bytes.toString('utf8'), a.map);
  const shadeSelection = a.depthShade === undefined ? null : selectShadeChains(map, a.depthShadeChains);
  const shadeSources = shadeSelection === null ? null : shadeSlots(map, map.chains.flatMap(c => c.bones.map(bone => ({ name: bone, bone }))), shadeSelection);
  // #283: each chain --reduce names must be the map's; a bone takes its chain's tolerance (the tighter, if two chains name it).
  const reduceOf = a.reduce === undefined ? null : reduceTolerances(map, a.reduce, a.reduceChains, a.map);
  const poseText = poseSnapshot.bytes.toString('utf8');
  const seq = a.coco ? convertCoco17(poseText, a.pose) : readPoseSequence(poseText, a.pose);
  if (seq.cleaned === undefined) throw new Refusal([{ code: 'POSE_NOT_CLEANED', text: notCleaned(a.pose, a.coco) }]);
  // #304: the draw order is read off the sequence's depth; asked for on a sequence without it, refused by name.
  if (a.drawOrder === 'depth' && !seq.frames.some((x) => x.depth !== undefined)) throw new Refusal([{ code: 'DRAWORDER_NO_DEPTH', text: `--draw-order depth keys the draw order from the sequence's depth, and ${a.pose} carries none (rig-pose-sequence/${seq.cleaned!.params.depth === undefined ? '1 or 1.1, no "depth" on any frame' : '1.2 with no frame naming a segment'}); clean it with --depth walk|run, or retarget without --draw-order` }]);
  const frames = personTrack(seq, a.person, a.pose);
  // #336: a derived depth whose shins lean the way the trunk faces was cleaned with the table before #336 (a walk's lifted
  // foot forward); the draw order now reads a walk at the ankle, and would draw that foot in front. Refused by name.
  if (a.drawOrder === 'depth') {
    const old = forwardShinFrames(frames, seq.frames);
    if (old.length > 0) throw new Refusal([{ code: 'DEPTH_RECLEAN', text: depthRecleanText(a.pose, seq.cleaned!.params.depth?.gait ?? null, old) }]);
  }
  // rig-c/pose#346: the limb layout beside the rig, read and bound only with --draw-order depth (without it, nothing is read).
  const layout = a.drawOrder === 'depth' ? readLayout(input.rig) : null;
  if (a.drawOrder === 'depth') bindingProblems(layout, map.layout, input.rig, a.map).throwIfAny();
  // rig-c/pose#303: the contact keys, read against the sequence's frames before any gate runs.
  const contactKeysSnapshot = a.contactKeysFile === undefined ? null : readFileSync(a.contactKeysFile);
  const contactKeys = contactKeysSnapshot === null ? null : readContactKeys(contactKeysSnapshot.toString('utf8'), a.contactKeysFile!, seq.frames.length);
  // Read the actual input before retarget's holds, without changing global point semantics.
  const shoulder = a.shoulderLiftFile === undefined ? null : (() => {
    const problems = new Problems();
    const unknown = (field: string, message: string) => { problems.add('SHOULDER_LIFT_INPUT', `unknown — ${field}: ${message}`); };
    const snapshot = (file: string, field: string): ReportInputSnapshot | null => {
      try { return readReportInput(file); } catch (e) { unknown(field, `input "${file}": ${String(e)}`); return null; }
    };
    const configuration = snapshot(a.shoulderLiftFile!, 'configuration');
    if (configuration === null) throw new Refusal(problems.list);
    // Malformed configuration cannot safely identify its dependent inputs.
    const config = readShoulderConfig(configuration.bytes.toString('utf8'), a.shoulderLiftFile!);
    const restInput = snapshot(resolve(dirname(configuration.file), config.rest.sequence.path), 'rest.sequence.path');
    const painting = snapshot(resolve(dirname(configuration.file), config.painting.path), 'painting.path');
    for (const [field, expected, found] of [
      ['sequenceSHA256', config.sequenceSHA256, poseSnapshot.identity.sha256], ['rigSHA256', config.rigSHA256, rigSnapshot.identity.sha256],
      ['rest.sequence.sha256', config.rest.sequence.sha256, restInput?.identity.sha256], ['painting.sha256', config.painting.sha256, painting?.identity.sha256],
    ]) if (found !== undefined && expected !== found) unknown(field!, `expected ${expected}, consumed ${found}`);
    const selected = a.person ?? [...new Set(seq.frames.flatMap(f => f.people.map(p => p.id)))][0];
    if (config.person !== selected) unknown('person', `configuration names "${config.person}" but retarget selects "${selected}"`);
    // Collect independent snapshots/identities/person first; never parse or pose
    // a missing or identity-mismatched dependent input merely to continue.
    if (problems.any || restInput === null || painting === null) throw new Refusal(problems.list);
    const restSequence = readPoseSequence(restInput.bytes.toString('utf8'), restInput.file);
    const reading = readShoulderSignal(config, seq, restSequence, a.minScore);
    if (reading.status === 'unknown') throw new Refusal(reading.problems);
    return { config, reading, snapshots: [configuration, restInput, painting], inputs: { configuration: configuration.identity, rest: restInput.identity, painting: painting.identity } };
  })();
  const depthScale = a.depthScale === undefined ? null : readDepthScale(frames, seq.frames.map(f => f.depth), seq.cleaned!.params.depth?.gait, a.depthScale, seq.cleaned!.params.loop);
  if (depthScale !== null || shadeSources !== null) {
    // Shade reads only selected leg sides; existing depth-scale checking is unchanged.
    const checked = depthScale !== null ? seq.frames : seq.frames.map(f => ({ depth: {
      ...(shadeSources!.has('r_leg') && f.depth?.r_shin !== undefined ? { r_shin: f.depth.r_shin } : {}),
      ...(shadeSources!.has('l_leg') && f.depth?.l_shin !== undefined ? { l_shin: f.depth.l_shin } : {}),
    } }));
    const old = forwardShinFrames(frames, checked);
    if (old.length > 0) throw new Refusal([{ code: 'DEPTH_RECLEAN', text: depthRecleanText(a.pose, seq.cleaned!.params.depth?.gait ?? null, old) }]);
  }
  // Source/map refusals precede any expensive build. Pseudo slot names here
  // identify only mapped limbs. Track composition uses the gated rig slots.
  if (a.depthShade !== undefined) readDepthShade(frames, seq.frames.map(f => f.depth), seq.cleaned!.params, a.depthShade, shadeSources!);
  const times = seq.frames.map((f) => f.t);
  return {
    a, report, makeDirs, input, base, animations, idleName, seamDecl, fragment,
    rigSnapshot, mapSnapshot, poseSnapshot, map, shadeSelection, reduceOf,
    seq, frames, layout, contactKeysSnapshot, contactKeys, shoulder, depthScale, times,
  };
}

/**
 * POSE_NOT_CLEANED (#67): retarget reads only a sequence `rig-pose clean` wrote.
 * The message is the command to run on this file; the output name is a
 * suggestion beside it (`<name>.clean.json`).
 */
export function notCleaned(pose: string, coco: boolean): string {
  const out = pose.endsWith('.json') ? `${pose.slice(0, -'.json'.length)}.clean.json` : `${pose}.clean.json`;
  const what = coco ? `${pose} is COCO-17 (--coco), which carries no "cleaned" record` : `${pose} has no "cleaned" record`;
  return `${what}; retarget reads a sequence rig-pose clean wrote (spikes, occlusion, smoothing; there is no flag to skip it). Run \`rig-pose clean ${coco ? '--coco ' : ''}--pose ${pose} --out ${out}\` (add --loop for one cycle of a gait) and retarget --pose ${out}`;
}

/** File-bound identities are assembled only in this existing IO boundary. */
export interface ReportInputSnapshot {file:string;bytes:Buffer;identity:ReportInput;size:number;mtimeMs:number}
export function readReportInput(file:string):ReportInputSnapshot {
  const path=realpathSync(resolve(file)),before=statSync(path),bytes=readFileSync(path),after=statSync(path);
  if(!before.isFile()||before.size!==after.size||before.mtimeMs!==after.mtimeMs)throw new Refusal([{code:'REPORT_INPUTS',text:`${file}: input changed while reading; expected one stable regular file`}]);
  return {file:resolve(file),bytes,identity:{path:relative(process.cwd(),path).split('\\').join('/'),sha256:createHash('sha256').update(bytes).digest('hex')},size:after.size,mtimeMs:after.mtimeMs};
}
export function assertReportInputs(inputs:readonly ReportInputSnapshot[]):void {
  for(const expected of inputs){const current=readReportInput(expected.file);if(current.identity.path!==expected.identity.path||current.identity.sha256!==expected.identity.sha256)throw new Refusal([{code:'REPORT_INPUTS_CHANGED',text:`${expected.identity.path}: consumed input changed before output writes; expected SHA-256 ${expected.identity.sha256}, found ${current.identity.sha256}`}]);}
}

/** rig-c/pose#239: the report's path when --report is not given — `<out>.report.json`, beside the motion (a trailing `.json` of --out is replaced). */
export function defaultReportPath(out: string): string {
  return `${out.endsWith('.json') ? out.slice(0, -'.json'.length) : out}.report.json`;
}

/**
 * rig-c/pose#239: `--rig` naming a rig.json reads no motion spec, even with one beside it. When the base
 * gate is red that way, the refusal says the motion beside it was not read and names the two forms that read it.
 */
export function unreadMotionHint(rigArg: string, motion: string | null): string {
  if (motion !== null) return '';
  const beside = join(dirname(rigArg), 'motion.json');
  if (!existsSync(beside) || statSync(rigArg).isDirectory()) return '';
  return `; ${beside} is beside it and was not read — --rig naming the rig.json reads no motion spec: pass --rig ${dirname(rigArg)} (the directory, which reads the motion.json beside its rig.json) or --base-motion ${beside}`;
}

/**
 * rig-c/pose#250: the same reading when the base gate is green — the run goes on, and --out would carry
 * none of the rig's own animations without a word. One line, whatever the gate said; null when nothing was left unread.
 */
export function unreadMotionLine(rigArg: string, motion: string | null): string | null {
  if (motion !== null) return null;
  const beside = join(dirname(rigArg), 'motion.json');
  if (!existsSync(beside) || statSync(rigArg).isDirectory()) return null;
  return `${beside} is beside ${rigArg} and was not read — --rig naming the rig.json reads no motion spec, so --out carries none of the rig's own animations: pass --rig ${dirname(rigArg)} (the directory, which reads the motion.json beside its rig.json) or --base-motion ${beside}`;
}
