import { inferredSource } from './clean.ts';
import { targetOf, trackLabel } from './idle.ts';
import { Problems } from './problems.ts';
import { jitterLine, landed, measureFeet, measureJitter, measurePosture, measureShear, postureLines, type Landing, type poseFrames } from './verify.ts';
import { legBonesOf } from './run-feet.ts';
import type { GatedMotion } from './run-gate.ts';
import { posedFeetLines } from './run-summary.ts';
import type { RunInputs } from './run-inputs.ts';
import type { SolvedPose } from './run-solve.ts';
import type { ComposedTracks } from './run-tracks.ts';

/** Check every adjusted landing before measuring the posed build. */
export function measureBuild(
  inputs: RunInputs, solved: SolvedPose, tracks: ComposedTracks,
  gated: GatedMotion, posed: ReturnType<typeof poseFrames>,
  landings: readonly Landing[], say: (line: string) => void,
) {
  const { a, map, seq, frames } = inputs;
  const { rest, r, depthFeet } = solved;
  const { carried, groups } = tracks;
  const { doc } = gated;
  const p = new Problems();
  // A carried idle track on a bone above a mapped one moves it where the keys did not ask (the key formula holds unmapped bones at setup).
  const carriedAbove = (bone: string): string => {
    const above = new Set<string>();
    for (let b = rest.get(bone)?.parent ?? null; b !== null; b = rest.get(b)?.parent ?? null) above.add(b);
    const hits = carried.filter((tr) => {
      const t = targetOf(tr);
      return t !== null && (t.kind === 'bone' ? above.has(t.name) : t.kind === 'group' && (groups[t.name] ?? []).some((m) => above.has(m)));
    });
    return hits.length === 0 ? '' : `; --carry-idle carried ${hits.map((tr) => trackLabel(tr, groups)).join(', ')} onto bones above it`;
  };
  for (const l of landings) {
    const unit = l.kind === 'angle' ? '°' : l.kind === 'scale' ? ' of its setup length' : ' units';
    const what = l.kind === 'angle' ? 'aim' : l.kind === 'scale' ? 'scale' : l.kind === 'foot' ? (l.on === 'support' ? 'ankle on its support frames (kept dense)' : l.on === 'off-support' ? 'ankle off its support frames' : 'ankle') : 'origin';
    const tol = l.kind === 'foot' ? Number(l.tolerance.toPrecision(3)) : l.tolerance;
    const line = `bone "${l.bone}" ${what} — worst |reached − asked| ${l.worst.toPrecision(3)}${unit} at frame ${l.frame} (t=${r.times[l.frame]!.toFixed(3)}s); the tolerance is ${tol}${unit}`;
    if (landed(l)) say(`  LAND   ${line}`);
    else if (l.on === 'support') p.add('POSE_LANDS', `${line} — --reduce-keep-planted holds every mapped bone from the hip down at its dense key on its side's support frames, so only the hip's --reduce-hip may move it; a frame missed here was not kept${carriedAbove(l.bone)}`);
    else p.add('POSE_LANDS', `${line} — the rig does not turn the way the key formula assumes (a constraint, a scaled or sheared parent, a non-normal inherit mode)${carriedAbove(l.bone)}`);
  }
  p.throwIfAny();
  // #236: each keyed bone's jitter as posed, against its map pair's — names the bone that moved a group's ratio.
  const jitter = measureJitter(posed, map, r, frames, a.minScore);
  for (const j of jitter) say(`  JITTER ${jitterLine(j)}`);

  const lengths = new Map(doc.bones.map((b) => [b.name, b.length ?? 0]));
  const hips = seq.cleaned?.params.hipsInferred;
  const posture = measurePosture(posed, lengths, map, r, frames, a.minScore, inferredSource(seq.cleaned), hips?.by === 'measured' ? hips : null, seq.pelvisSource !== undefined ? { source: seq.pelvisSource, tilt: seq.frames.map((f) => f.pelvisTilt ?? null) } : null);
  if (posture !== null) for (const l of postureLines(posture)) say(`  POSTURE ${l}`);
  const legBones = legBonesOf(map);
  const feetReading = legBones === null ? null : measureFeet(posed, lengths, r, legBones);
  if (feetReading !== null) {
    for (const l of posedFeetLines(feetReading)) say(`  FEET   ${l}`);
  }
  const shear = r.scales.size === 0 && depthFeet === null ? [] : measureShear(doc, posed, [...r.scales.keys(), ...(depthFeet === null ? [] : Object.values(depthFeet).map(f => f.bone))]);
  return { jitter, posture, feetReading, shear };
}
