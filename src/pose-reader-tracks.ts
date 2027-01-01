import { PELVIS_SOURCES, type CleanRecord, type PelvisSource, type PoseFrame } from './pose-model.ts';
import type { SequenceVersion } from './pose-reader-document.ts';
import { type Problems, isObject, typeName } from './problems.ts';

export function readFrameTracks(p: Problems, where: string, doc: Record<string, unknown>, frames: PoseFrame[], version: SequenceVersion): PelvisSource | undefined {
  const { pelvisKnown, depthKnown } = version;
  let pelvisSource: PelvisSource | undefined;
  if (pelvisKnown && 'pelvisSource' in doc) {
    if (typeof doc.pelvisSource === 'string' && (PELVIS_SOURCES as readonly string[]).includes(doc.pelvisSource)) pelvisSource = doc.pelvisSource as PelvisSource;
    else p.add('POSE_PELVIS', `${where} "pelvisSource" is ${typeName(doc.pelvisSource)}; it must be one of ${PELVIS_SOURCES.map((x) => `"${x}"`).join(', ')} (where every frame's "pelvisTilt" came from)`);
  }
  if (pelvisKnown && Array.isArray(doc.frames)) {
    const carry = doc.frames.map((f: unknown) => isObject(f) && 'pelvisTilt' in f);
    const lacking = carry.flatMap((c: boolean, i: number) => (c ? [] : [i]));
    if ('pelvisSource' in doc && lacking.length > 0) p.add('POSE_PELVIS', `${where} has "pelvisSource" and frame(s) ${spansText(lacking)} carry no "pelvisTilt"; with a pelvis track every frame carries one (null where the reading declined it)`);
    if (!('pelvisSource' in doc) && lacking.length < carry.length) p.add('POSE_PELVIS', `${where} has "pelvisTilt" on ${carry.length - lacking.length} frame(s) and no "pelvisSource"; a pelvis track says where it came from (${PELVIS_SOURCES.join(', ')})`);
    if ('pelvisSource' in doc) {
      const ids = [...new Set(frames.flatMap((f) => f.people.map((q) => q.id)))].sort();
      if (ids.length > 1) p.add('POSE_PELVIS', `${where} carries a pelvis track and ${ids.length} people (${ids.join(', ')}); the track is one figure's, so the sequence holds one person (rig-pose pelvis --person writes only that one)`);
    }
  }
  if (depthKnown && Array.isArray(doc.frames)) {
    const carry = doc.frames.map((f: unknown) => isObject(f) && 'depth' in f);
    const lacking = carry.flatMap((c: boolean, i: number) => (c ? [] : [i]));
    if (lacking.length > 0 && lacking.length < carry.length) p.add('POSE_DEPTH', `${where} has "depth" on ${carry.length - lacking.length} frame(s) and none on frame(s) ${spansText(lacking)}; a sequence with depth carries it on every frame (an empty object where no segment is placed)`);
    if (lacking.length < carry.length) {
      const ids = [...new Set(frames.flatMap((f) => f.people.map((q) => q.id)))].sort();
      if (ids.length > 1) p.add('POSE_DEPTH', `${where} carries depth and ${ids.length} people (${ids.join(', ')}); the depth is one figure's, so the sequence holds one person (rig-pose clean writes only the one it cleaned)`);
    }
  }
  return pelvisSource;
}

export function checkTrackProvenance(p: Problems, where: string, doc: Record<string, unknown>, frames: PoseFrame[], cleaned: CleanRecord | undefined, version: SequenceVersion): void {
  const { depthKnown, pelvisKnown } = version;
  if (depthKnown) {
    // rig-c/pose#281: "derived" depth is clean's, and clean records the gait it read it for; "measured" is a 3D detector's.
    const sources = new Set(frames.flatMap((f) => Object.values(f.depth ?? {}).map((d) => d.source)));
    const recorded = isObject(doc.cleaned) && isObject(doc.cleaned.params) && 'depth' in doc.cleaned.params;
    if (sources.size > 1) p.add('POSE_DEPTH', `${where} carries "derived" and "measured" depth together; a sequence's depth comes from one source — clean --depth derives it, a 3D detector measures it`);
    else if (sources.has('derived') && !recorded) p.add('POSE_DEPTH', `${where} carries "derived" depth and ${'cleaned' in doc ? 'its "cleaned" record has no "params" "depth"' : 'no "cleaned" record'}; derived depth is written by rig-pose clean --depth walk|run, which records the gait it was read for`);
    if (recorded && cleaned !== undefined && frames.some((f) => f.depth === undefined || Object.values(f.depth).some((d) => d.source !== 'derived'))) p.add('POSE_DEPTH', `${where} "cleaned" "params" has "depth" and the frames do not all carry derived depth; the record says clean derived it on every frame`);
  }
  if (cleaned !== undefined && pelvisKnown) {
    const hasPelvis = isObject(doc.cleaned) && isObject(doc.cleaned.params) && 'pelvis' in doc.cleaned.params;
    if ('pelvisSource' in doc && !hasPelvis) p.add('POSE_PELVIS', `${where} carries a pelvis track and its "cleaned" record has no "params" "pelvis"; clean smooths the track and records it, so the track was added after clean — run rig-pose pelvis before rig-pose clean`);
    if (!('pelvisSource' in doc) && hasPelvis) p.add('POSE_PELVIS', `${where} "cleaned" "params" has "pelvis" and the sequence no "pelvisSource"; the record says clean smoothed a pelvis track the frames do not carry`);
  }
}

/** Frame indices as runs: "3, 5–9". */
function spansText(fs: readonly number[]): string {
  const out: Array<[number, number]> = [];
  for (const f of fs) {
    const last = out[out.length - 1];
    if (last !== undefined && f === last[1] + 1) last[1] = f;
    else out.push([f, f]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}
