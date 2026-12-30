import { targetOf } from './idle.ts';
import { knownSetsOf, resolveMap } from './map.ts';
import { Refusal } from './problems.ts';
import { retarget } from './retarget.ts';
import { readBuild, restOf, rigcVersion, slidersOf, slotsOf } from './rigc.ts';
import { depthFeetOf } from './depthscale.ts';
import { shoulderRigGuard } from './shoulderlift.ts';
import type { RunInputs } from './run-inputs.ts';

export type SolvedPose = ReturnType<typeof solvePose>;

/** Resolve the map against the green base build and solve the dense animation. */
export function solvePose(inputs: RunInputs, build: string) {
  const { a, input, map, seq, frames, times, shoulder, depthScale, contactKeys, fragment } = inputs;
  const doc0 = readBuild(build);
  const rigc = rigcVersion();
  const rest = restOf(doc0);
  const slots = slotsOf(doc0);
  const sliders = slidersOf(doc0);
  resolveMap(map, rest, a.map, slots, input.sets, sliders);

  if (shoulder !== null) {
    shoulderRigGuard(shoulder.config, rest, map, doc0);
    if (a.raisedByHead) throw new Refusal([{ code: 'SHOULDER_LIFT_COMPOSITION', text: 'unknown — --raised-by-head is a positional solve; shoulder translation requires a jointly approved solve' }]);
  }
  const depthFeet = depthScale === null ? null : depthFeetOf(doc0, rest, map);
  const r = retarget(rest, map, frames, times, { ...a, ...(seq.travel !== undefined ? { travel: seq.travel } : {}), ...(seq.cleaned!.params.loop ? { loop: true } : {}), ...(seq.pelvisSource !== undefined ? { pelvis: { source: seq.pelvisSource, tilt: seq.frames.map((f) => f.pelvisTilt ?? null) } } : {}), ...(contactKeys !== null ? { contactKeys } : {}), ...(seq.cleaned!.params.depth !== undefined ? { gait: seq.cleaned!.params.depth.gait } : {}) }, slots, input.sets);
  if (fragment.length > 0 && ((r.face?.sets?.length ?? 0) > 0 || (r.body?.sets?.length ?? 0) > 0)) {
    const known = knownSetsOf(map, input.sets);
    for (const s of [...(r.face?.sets ?? []), ...(r.body?.sets ?? [])]) {
      const def = known.get(s.set);
      if (def === undefined) continue;
      for (const h of def.hides) {
        for (const tr of fragment) {
          const tgt = targetOf(tr);
          if (tgt?.kind === 'slot' && tgt.name === h) {
            const by = `slot "${h}" ${tr.property} (--merge ${a.merge})`;
            if (!s.hidesKeyed.some((x) => x.slot === h && x.by === by)) s.hidesKeyed.push({ slot: h, by });
          }
        }
      }
    }
  }
  return { doc0, rigc, rest, slots, depthFeet, r };
}
