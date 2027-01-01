import type { CorePhysicsRecord, FittedPhysicsConstraint } from './cloth-types.ts';
import type { Problems } from './problems.ts';

/** The five properties searched by the fit and keyed at t = 0. */
export const FITTED_PHYSICS_PROPS = ['inertia', 'strength', 'damping', 'mass', 'mix'] as const;

/** Check the actual timeline value without replacing the stated number in the motion. */
export function checkPhysicsValues(
  p: Problems, where: string, records: readonly (CorePhysicsRecord | FittedPhysicsConstraint)[],
): Set<string> {
  const names = new Set<string>();
  for (const [i, record] of records.entries()) {
    if (!Object.hasOwn(records, i) || record == null) {
      p.add('CLOTH_FIT_CONSTRAINTS', `${where}: missing constraint ${i}; expected a fitted physics constraint`);
      continue;
    }
    const label = `${where}: physics constraint "${record.name}" on "${record.bone}"`;
    if (!record.name || record.name === '*') p.add('CLOTH_FIT_CONSTRAINTS', `${label} needs a nonempty name distinct from the global physics target "*"`);
    if (names.has(record.name)) p.add('CLOTH_FIT_CONSTRAINTS', `${label} is declared twice; each fitted constraint needs a unique name`);
    names.add(record.name);
    // fitCandidates rounds the setup candidate to five decimals, including
    // the reciprocal mass. Other candidates already carry the stated keys.
    const mass = 'kind' in record ? 1 / record.massInverse : record.mass;
    for (const prop of FITTED_PHYSICS_PROPS) {
      const value = prop === 'mass' ? mass : record[prop];
      const key = typeof value === 'number' && 'kind' in record ? Number(value.toFixed(5)) : value;
      const played = typeof key === 'number' ? Math.fround(key) : NaN;
      if (!Number.isFinite(played) || (played === 0 && key !== 0) || (prop === 'mass' && played <= 0)) {
        p.add('CLOTH_FIT_CONSTRAINTS', `${label} has ${prop} ${value}, keyed as ${key} (float32 ${played}); required a ${prop === 'mass' ? 'positive ' : ''}finite float32 value without underflow`);
      }
    }
  }
  return names;
}
