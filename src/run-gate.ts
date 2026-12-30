import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { emitPhysicsTracks, fitSkirtPhysics, type ClothFitResult } from './cloth.ts';
import type { RigcTrack } from './idle.ts';
import { pointAt, pointParts, partBone } from './map.ts';
import { Refusal } from './problems.ts';
import type { ReportInput } from './report.ts';
import { gate, readBuild } from './rigc.ts';
import { shoulderLocal, shoulderMatrix, shoulderOrigin, type ShoulderReading } from './shoulderlift.ts';
import { measureShoulderLanding, poseFrames } from './verify.ts';
import type { RunInputs } from './run-inputs.ts';
import type { SolvedPose } from './run-solve.ts';
import type { ComposedTracks } from './run-tracks.ts';

export type GatedMotion = ReturnType<typeof gateMotion>;

/** Keep the motion, gate result and compiled document together through each optional rebuild. */
export function gateMotion(
  inputs: RunInputs, solved: SolvedPose, tracks: ComposedTracks,
  scratch: string, tell: (line: string) => void, say: (line: string) => void,
) {
  const { a, base, animations, input, shoulder, fragment, seq, map } = inputs;
  const { rest, r } = solved;
  const { animation, groups, own } = tracks;
  let motion = { ...base, animations: { ...animations, [a.name]: animation } };
  let g1 = gate(input.rig, motion, join(scratch, 'with'), a.profile, a.images);
  if (!g1.green) {
    throw new Refusal([{ code: 'RIG_GATE', text: `rigc build --profile ${a.profile} is red with "${a.name}" in (exit ${g1.run.status}); nothing written` }, ...g1.fails.map((f) => ({ code: 'RIGC', text: f }))]);
  }
  let doc = readBuild(g1.build);
  let shoulderReport: (ShoulderReading & { inputs: { configuration: ReportInput; rest: ReportInput; painting: ReportInput }; landing: ReturnType<typeof measureShoulderLanding> }) | null = null;
  if (shoulder !== null) {
    const target = shoulder.config.target.bone;
    const baselineTracks = animation.tracks as unknown as RigcTrack[];
    const translates = (tr: RigcTrack) => ['translate', 'translatex', 'translatey'].includes(tr.property);
    const touches = (tr: RigcTrack) => tr.bone === target || (typeof tr.group === 'string' && (groups[tr.group] ?? []).includes(target));
    const reject = (why: string): never => { throw new Refusal([{ code: 'SHOULDER_LIFT_COMPOSITION', text: `unknown — target "${target}": ${why}` }]); };
    if (own.some(tr => touches(tr) && translates(tr))) reject('already owns a generated translation channel');
    if (fragment.some(tr => touches(tr) && translates(tr))) reject('a merge fragment owns its translation');
    if (baselineTracks.some(tr => typeof tr.group === 'string' && touches(tr) && translates(tr))) reject('group translation cannot be split silently');
    const names = [target, shoulder.config.target.shoulders.r, shoulder.config.target.shoulders.l];
    const protectedNames = new Set<string>();
    for (const name of names.flatMap(point => pointParts(point).map(partBone))) {
      for (let bone: string | null = name; bone !== null; bone = rest.get(bone)?.parent ?? null) protectedNames.add(bone);
    }
    const baseAnimation = doc.animations.find(x => x.name === a.name)!;
    for (const b of baseAnimation.timelines.bones) if (protectedNames.has(b.name) && b.timelines.some(t => t.kind === 'inherit')) reject(`bone "${b.name}" has a dynamic inherit timeline on a protected shoulder path`);
    const neutral = { ...doc, animations: doc.animations.map(an => an.name !== a.name ? an : { ...an, timelines: { ...an.timelines, bones: an.timelines.bones.map(b => b.name !== target ? b : { ...b, timelines: b.timelines.filter(t => !['translate', 'translatex', 'translatey'].includes(t.kind)) }) } }) };
    const clock = seq.cleaned!.params.loop ? [...r.times, r.animation.duration] : r.times;
    const baseline = poseFrames(doc, a.name, clock), stripped = poseFrames(neutral, a.name, clock);
    const lengths = new Map(doc.bones.map(b => [b.name, b.length ?? 0]));
    // Validate the composed world domain on all keys, including a loop's
    // duration endpoint; a bounded local key alone does not bound world space.
    const finalTargets = names.map(point => ({ point, at: baseline.map((bones, i): [number, number] => {
      const v = pointAt(bones, lengths, point)!;
      const lift = shoulder.reading.frames[i < r.times.length ? i : 0]!.worldUnits;
      const at: [number, number] = [v[0], v[1] + lift]; shoulderOrigin(point, at, i); return at;
    }) }));
    const expected = finalTargets.map(row => ({ point: row.point, at: row.at.slice(0, r.times.length) }));
    const keys = baseline.map((bones, i) => {
      const b = bones.get(target)!;
      for (const name of protectedNames) shoulderMatrix(bones.get(name)!, Math.min(i, r.times.length - 1));
      const n = stripped[i]!.get(target)!;
      const parent = b.parent === null ? null : bones.get(b.parent)!;
      const lift = shoulder.reading.frames[i < r.times.length ? i : 0]!.worldUnits;
      return { t: clock[i]!, v: shoulderLocal(parent, [b.worldX, b.worldY], [n.worldX, n.worldY], lift, i) };
    });
    // A zero reading preserves the original baseline channels exactly, including idle curves.
    if (shoulder.reading.frames.some(f => f.worldUnits !== 0)) {
      const tracks = [...baselineTracks.filter(tr => !(touches(tr) && translates(tr))), { bone: target, property: 'translate', keys }];
      motion = { ...base, animations: { ...animations, [a.name]: { ...animation, tracks } } };
      g1 = gate(input.rig, motion, join(scratch, 'shoulder-final'), a.profile, a.images);
      if (!g1.green) reject(`final existing motion keys failed rig-c gate (exit ${g1.run.status}): ${g1.fails.join('; ')}`);
      doc = readBuild(g1.build);
    }
    const finalPosed = poseFrames(doc, a.name, clock);
    for (const point of names) finalPosed.forEach((bones, frame) => {
      const at = pointAt(bones, lengths, point);
      if (at === null) throw new Refusal([{ code: 'SHOULDER_LIFT_RIG', text: `unknown — final point "${point}" frame ${frame} is absent` }]);
      shoulderOrigin(point, at, frame);
    });
    const landing = measureShoulderLanding(doc, a.name, r.times, expected);
    if (landing.worst > landing.tolerance) throw new Refusal([{ code: 'SHOULDER_LIFT_LANDS', text: `unknown — point "${landing.bone}" frame ${landing.frame}: emitted world residual ${landing.worst} units, required <= ${landing.tolerance}` }]);
    shoulderReport = { ...shoulder.reading, inputs: shoulder.inputs, landing };
    tell(`  SHOULDER-LIFT SUPPLIED target "${target}"; ${shoulder.reading.frames.length} calibrated samples; world landing ${landing.worst} <= ${landing.tolerance} units`);
  }
  let clothFit: ClothFitResult | null = null;
  if (a.clothTrackFile !== undefined) {
    const clothTrackText = readFileSync(a.clothTrackFile, 'utf8');
    clothFit = fitSkirtPhysics(doc, map, a.map, clothTrackText, a.clothTrackFile, {
      rigWhere: input.rig,
      animation: a.name,
      skirtSlots: a.skirtSlots,
      windows: a.clothWindows,
      retargetScale: r.scale?.factor ?? null,
    });
    motion = emitPhysicsTracks(motion, clothFit.constraints);
    g1 = gate(input.rig, motion, join(scratch, 'cloth-final'), a.profile, a.images);
    if (!g1.green) {
      throw new Refusal([{ code: 'RIG_GATE', text: `rigc build --profile ${a.profile} is red with "${a.name}" and fitted physics tracks in (exit ${g1.run.status}); nothing written` }, ...g1.fails.map((f) => ({ code: 'RIGC', text: f }))]);
    }
    doc = readBuild(g1.build);
    for (const l of clothFit.lines) say(`  ${l}`);
  }
  return { motion, g1, doc, shoulderReport, clothFit };
}
