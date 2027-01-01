import type { SkirtPhysicsGridEntry, SkirtPhysicsLinkParams, FittedPhysicsConstraint } from './cloth-types.ts';
import { Problems, isObject, typeName } from './problems.ts';
import { checkPhysicsValues, FITTED_PHYSICS_PROPS } from './cloth-physics-values.ts';

export { FITTED_PHYSICS_PROPS };
export { discoverSkirtPhysics, SKIRT_SLOT_PATTERN } from './cloth-physics-discovery.ts';

/**
 * Default parameter grid for `--cloth-track` skirt physics fitting (rig-c/pose#34).
 * These values come from a parameter sweep on one reference dance (an 8-link cone-like
 * rig and a 3-link multi-chain rig), not a physical law:
 * - Family 1 (`cone`, 36 entries): soft root link (`k = 0`) with `inertia` in `{0.50, 0.75}`,
 *   `strength` in `{90, 100, 115}`, `damping` in `{0.975, 0.980, 0.985}`, `mass = 1`,
 *   `mix` in `{0.5, 0.6}`, and stiff lower links (`k >= 1`) with `inertia = 0.1, strength = 400,
 *   damping = 0.95, mass = 1` and matching `mix`.
 * - Family 2 (`uniform`, 36 entries, and `taper`, 12 entries): full-chain wave with `mix = 1.0,
 *   mass = 1` — uniform `inertia` in `{0.50, 0.60, 0.75}` x `strength` in `{100, 108, 115, 122}`
 *   x `damping` in `{0.975, 0.980, 0.985}`, plus a mild root-to-tip taper (`inertia` in `{0.50, 0.75}`
 *   x `strength` in `{120, 135, 150}` x `damping` in `{0.970, 0.980}` on link 0 with `1.5x` strength
 *   and `0.5x` inertia on lower links `k >= 1`).
 * Candidate 0 in `fitSkirtPhysics` always evaluates the rig's own setup values before stepping
 * through this grid.
 */
export const SKIRT_PHYSICS_GRID: ReadonlyArray<SkirtPhysicsGridEntry> = Object.freeze([
  // Family 1: cone-like (soft root link k = 0, stiff lower links k >= 1), 36 candidates
  ...([0.5, 0.6] as const).flatMap((mix) =>
    ([0.5, 0.75] as const).flatMap((inertia) =>
      ([90, 100, 115] as const).flatMap((strength) =>
        ([0.975, 0.98, 0.985] as const).map(
          (damping): SkirtPhysicsGridEntry => ({
            family: 'cone',
            root: { inertia, strength, damping, mass: 1, mix },
            lower: { inertia: 0.1, strength: 400, damping: 0.95, mass: 1, mix },
          }),
        ),
      ),
    ),
  ),
  // Family 2a: uniform full-chain wave (mix = 1.0 across all links), 36 candidates
  ...([0.5, 0.6, 0.75] as const).flatMap((inertia) =>
    ([100, 108, 115, 122] as const).flatMap((strength) =>
      ([0.975, 0.98, 0.985] as const).map((damping): SkirtPhysicsGridEntry => {
        const params: SkirtPhysicsLinkParams = { inertia, strength, damping, mass: 1, mix: 1 };
        return { family: 'uniform', root: params, lower: params };
      }),
    ),
  ),
  // Family 2b: mild root-to-tip taper (1.5x strength, 0.5x inertia on lower links k >= 1), 12 candidates
  ...([0.5, 0.75] as const).flatMap((inertia) =>
    ([120, 135, 150] as const).flatMap((strength) =>
      ([0.97, 0.98] as const).map(
        (damping): SkirtPhysicsGridEntry => ({
          family: 'taper',
          root: { inertia, strength, damping, mass: 1, mix: 1 },
          lower: {
            inertia: Number((0.5 * inertia).toFixed(5)),
            strength: Number((1.5 * strength).toFixed(5)),
            damping,
            mass: 1,
            mix: 1,
          },
        }),
      ),
    ),
  ),
]);

/**
 * Emit `t = 0` physics timeline tracks (`inertia`, `strength`, `damping`, `mass`, `mix`) for each
 * fitted constraint onto EVERY animation in `motion.animations`, keeping any non-fitted tracks
 * (`wind`, `gravity`, `reset`, and other constraints) in place so the rebuilt rig plays bit-for-bit
 * what `fitSkirtPhysics` stepped.
 */
export function emitPhysicsTracks<T extends { animations: Record<string, unknown> }>(
  motion: T,
  constraints: readonly FittedPhysicsConstraint[],
): T {
  const p = new Problems();
  const targetSet = checkPhysicsValues(p, 'fitted motion', constraints);
  if (!Object.hasOwn(motion, 'animations') || !isObject(motion.animations)) {
    p.add('MOTION_SPEC', `fitted motion has animations ${typeName(motion.animations)}; expected an animations object`);
  }
  p.throwIfAny();
  const physicsTracks = constraints.flatMap((c) =>
    FITTED_PHYSICS_PROPS.map((property) => ({
      physics: c.name,
      property,
      keys: [{ t: 0, v: [c[property]] }],
    })),
  );

  const entries: Array<[string, unknown]> = [];
  for (const [name, animation] of Object.entries(motion.animations)) {
    const tracks: unknown = isObject(animation) && Object.hasOwn(animation, 'tracks') ? animation.tracks : undefined;
    if (!isObject(animation) || !Array.isArray(tracks)) {
      p.add('MOTION_SPEC', `animation "${name}" has tracks ${typeName(tracks)}; expected a tracks array`);
      continue;
    }
    const kept: unknown[] = [];
    for (const [i, track] of tracks.entries()) {
      if (!Object.hasOwn(tracks, i) || !isObject(track)) {
        p.add('MOTION_SPEC', `animation "${name}" track ${i} is ${typeName(track)}; expected a track object`);
        continue;
      }
      if (Object.hasOwn(track, 'physics') && typeof track.physics === 'string' && targetSet.has(track.physics)
        && Object.hasOwn(track, 'property') && FITTED_PHYSICS_PROPS.some(prop => prop === track.property)) continue;
      kept.push(track);
    }
    entries.push([name, { ...animation, tracks: [...kept, ...physicsTracks] }]);
  }
  p.throwIfAny();
  return { ...motion, animations: Object.fromEntries(entries) };
}
