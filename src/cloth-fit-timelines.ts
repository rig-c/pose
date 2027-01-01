import type { CompiledDocument } from '@rig-c/core/core';
import type { EvaluatedCandidate } from './cloth-fit-candidates.ts';
import type { CorePhysicsTimeline } from './cloth-types.ts';
import { type discoverSkirtPhysics, FITTED_PHYSICS_PROPS } from './cloth-physics.ts';
import { Problems } from './problems.ts';

/** Prepare the unchanged tracks once, then key the same candidate on every animation. */
export function fitTimelines(
  doc: CompiledDocument, discovered: ReturnType<typeof discoverSkirtPhysics>['constraints'], where: string,
) {
  const fittedNames = new Set(discovered.map((d) => d.record.name));
  // Keep every existing physics timeline except the five fitted properties on the fitted constraints,
  // matching `emitPhysicsTracks` (so `wind`, `gravity`, `reset`, and other constraints stay in place).
  const isFittedTimeline = (tl: CorePhysicsTimeline): boolean =>
    tl.name !== null && fittedNames.has(tl.name) && (FITTED_PHYSICS_PROPS as readonly string[]).includes(tl.kind);
  const keptPhysByAnim = doc.animations.map((a) => (a.constraints.physicsKeyed ?? []).filter((tl) => !isFittedTimeline(tl)));

  return (def: EvaluatedCandidate['def']): CompiledDocument => {
    const p = new Problems();
    const candidatePhysTimelines: CorePhysicsTimeline[] = def.constraints.flatMap((c) =>
      FITTED_PHYSICS_PROPS.map((kind) => {
        const value = Math.fround(c[kind]);
        if (!Number.isFinite(value) || (kind === 'mass' && value === 0)) {
          p.add('CLOTH_FIT_CONSTRAINTS', `${where}, candidate #${def.candidate}, constraint "${c.name}": ${kind} ${c[kind]} becomes ${value} on the physics timeline; keys must be finite and mass must be invertible`);
        }
        return {
          name: c.name,
          kind,
          keys: [{ time: 0, values: [value], stated: { time: 0, values: [c[kind]] }, curve: 'linear' as const }],
        };
      }),
    );
    p.throwIfAny();
    return {
      ...doc,
      animations: doc.animations.map((a, idx) => {
        const physTimelines = [...keptPhysByAnim[idx]!, ...candidatePhysTimelines];
        return {
          ...a,
          constraints: {
            ...a.constraints,
            physics: physTimelines.length,
            physicsKeyed: physTimelines,
          },
        };
      }),
    };
  };
}
