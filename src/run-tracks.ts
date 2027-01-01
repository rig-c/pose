import { footScaleTracks } from './depthscale.ts';
import { depthShadeTracks, readDepthShade, shadeReconstruction, shadeSlots } from './depthshade.ts';
import { drawOrderKeys, type DrawOrderReading } from './draworder.ts';
import { boneIdentity, droppedLine, keptOutLine, mergeProblems, readIdle, trackLabel, type IdleReading, type RigcTrack, type Target } from './idle.ts';
import { isObject, Refusal } from './problems.ts';
import { closeAnimationLoop } from './retarget.ts';
import type { RunInputs } from './run-inputs.ts';
import type { SolvedPose } from './run-solve.ts';

export type ComposedTracks = ReturnType<typeof composeTracks>;

/** Finish the reduced animation before the first gate that includes it. */
export function composeTracks(inputs: RunInputs, solved: SolvedPose, drawOrder: DrawOrderReading | null, say: (line: string) => void) {
  const { a, input, base, animations, idleName, map, seq, frames, fragment, depthScale, shadeSelection } = inputs;
  const { doc0, rest, slots, r, depthFeet } = solved;
  // #437: shoes are leaves. Append only their dense local uniform scale keys
  // after the existing leg solver/reducer; no ankle or leg key is changed.
  if (depthScale !== null && depthFeet !== null) r.animation.tracks.push(...footScaleTracks(depthScale, depthFeet, r.times));

  // #275: reduction fits the N distinct frames; only then append the closing interval's endpoint.
  if (seq.cleaned!.params.loop) closeAnimationLoop(r.animation, slots);

  // The idle against the new animation (#43 item 2): what it drops, and with --carry-idle, looped back in.
  const groups = (isObject(base.groups) ? base.groups : {}) as Record<string, string[]>;
  const easings = (isObject(base.easings) ? base.easings : {}) as Record<string, number[]>;
  // Dense slot colour is appended after bone reduction. It owns RGB before
  // carry/merge examines collisions; its writer closes its loop independently.
  const shade = a.depthShade === undefined ? null : readDepthShade(frames, seq.frames.map(f => f.depth), seq.cleaned!.params, a.depthShade, shadeSlots(map, doc0.slots, shadeSelection!));
  const shadeTracks = shade === null ? [] : depthShadeTracks(shade, a.depthShade!, r.times, r.animation.duration, seq.cleaned!.params.loop, new Map(doc0.slots.map(s => [s.name, s.color])));
  const reconstruction = shade === null ? null : shadeReconstruction(shade, seq.cleaned!.params, shadeSelection!);
  if (shade !== null) {
    for (const row of shade) if (row.unreadFrames.length > 0) say(`  DEPTH-SHADE-UNREAD ${row.limb}: multiplier 1 on frames ${row.unreadFrames.join(',')}; no direction guessed`);
    say(`  DEPTH-SHADE k ${a.depthShade}, ${shadeTracks.length} slot RGB track(s); alpha preserved; held recorded signs and clean SG windows`);
    for (const row of shade) say(`  DEPTH-SHADE ${row.limb}: ${row.slots.length} mapped slot(s), farthest behind ${row.farthest.toFixed(6)} px, ${row.window}-frame SG, ${row.unreadFrames.length} unread frame(s)${row.farthest === 0 ? '; no far depth, neutral' : ''}`);
  }
  const own = (shadeTracks.length === 0 ? r.animation.tracks : [...r.animation.tracks, ...shadeTracks]) as unknown as RigcTrack[];
  const T = r.animation.duration;
  let idle: IdleReading | null = null;
  if (!Object.hasOwn(animations, idleName)) say(`  IDLE   ${input.motion === null ? 'the rig has no motion spec' : `the rig's motion spec has no animation "idle" (it has ${Object.keys(animations).join(', ') || 'none'})`}; no idle read (--idle names another)`);
  else {
    const setupOf = (t: Target, property: string, sample: unknown): unknown => {
      if (t.kind === 'slot' && property === 'attachment') return slots.get(t.name)?.setup;
      if ((t.kind === 'bone' || t.kind === 'group') && Array.isArray(sample)) return boneIdentity(property, sample.length);
      return undefined;
    };
    const mapped = [
      ...map.chains.flatMap((c) => c.bones),
      ...(map.translate === null ? [] : [map.translate.bone]),
      ...(map.face?.yaw === undefined || map.face.yaw.sliderTrack !== undefined ? [] : [map.face.yaw.bone]),
      ...(map.face?.pitch === undefined || map.face.pitch.sliderTrack !== undefined ? [] : [map.face.pitch.bone]),
      ...(map.body?.yaw === undefined || map.body.yaw.sliderTrack !== undefined ? [] : [map.body.yaw.bone]),
    ];
    const below = new Map<string, string[]>();
    for (const m of new Set(mapped)) {
      for (let b = rest.get(m)?.parent ?? null; b !== null; b = rest.get(b)?.parent ?? null) {
        const list = below.get(b) ?? [];
        if (!list.includes(m)) list.push(m);
        below.set(b, list);
      }
    }
    idle = readIdle(idleName, a.name, animations[idleName] as Record<string, unknown>, own, T, { groups, easings }, setupOf, a.carryIdle === true, (bone) => below.get(bone) ?? [], (bone) => {
      const hip = map.translate?.bone;
      if (hip === undefined) return null;
      for (let b = rest.get(hip)?.parent ?? null; b !== null; b = rest.get(b)?.parent ?? null) if (b === bone) return hip;
      return null;
    });
    say(`  IDLE   animation "${idleName}" (${idle.duration.toFixed(3)}s, ${idle.tracks} track(s)) against "${a.name}": ${idle.dropped.length} dropped (${a.carryIdle === true ? `${idle.carriedTracks.length} carried, looped to ${T.toFixed(3)}s` : 'not carried; --carry-idle loops them in'}), ${idle.keptOut.length} kept out`);
    for (const d of idle.dropped) say(`  IDLE-DROPPED ${droppedLine(d, a.name, a.carryIdle === true, T)}`);
    for (const k of idle.keptOut) say(`  IDLE-KEPT-OUT ${keptOutLine(k)}`);
    for (const n of idle.notTracks) say(`  IDLE-KEPT-OUT "${idleName}"'s ${n} timeline(s): not a track; neither compared nor carried`);
  }
  const carried = idle?.carriedTracks ?? [];
  const baseOwn = a.carryIdle === true && idle !== null ? idle.ownTracks : own;
  if (fragment.length > 0) {
    const problems = mergeProblems(fragment, a.merge!, a.name, [...baseOwn, ...carried], T, groups);
    if (problems.length > 0) throw new Refusal(problems);
    for (const tr of fragment) say(`  MERGE  ${a.merge}: ${trackLabel(tr, groups)}, ${tr.keys.length} key(s) at t=${tr.keys[0]!.t}${tr.keys.length > 1 ? `–${tr.keys[tr.keys.length - 1]!.t}` : ''}s`);
  }
  const added = [...carried, ...fragment];
  const tracked = added.length === 0 && shadeTracks.length === 0 ? r.animation : { ...r.animation, tracks: [...baseOwn, ...added] };
  // #304: rig-c's one draw-order timeline sits on the animation beside its tracks; written only when keyed.
  const animation = drawOrder === null || drawOrder.keys.length === 0 ? tracked : { ...tracked, drawOrder: drawOrderKeys(drawOrder) };
  return { groups, shade, reconstruction, own, idle, carried, animation };
}
