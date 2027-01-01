import { own, TARGET_FIELDS, targetOf, type RigcTrack } from './idle-targets.ts';
import { isObject, Problems, typeName } from './problems.ts';

/** Check the shape used by the collision and carry passes. The core gate
 * judges target names, property semantics and per-member values. */
export function idleInput(
  name: string, idle: Record<string, unknown>, into: string, newTracks: readonly RigcTrack[],
  groups: Readonly<Record<string, readonly string[]>>,
): { duration: number; tracks: RigcTrack[] } {
  const p = new Problems();
  const bad = (text: string) => p.add('MOTION_SPEC', text);
  const duration = own(idle, 'duration');
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0) {
    bad(`animation "${name}" duration is ${typeName(duration)}, required finite non-negative seconds`);
  }
  const tracks = own(idle, 'tracks');
  function check(animation: string, list: unknown): void {
    if (!Array.isArray(list)) {
      bad(`animation "${animation}" tracks is ${typeName(list)}, required an array`);
      return;
    }
    for (const [i, tr] of list.entries()) {
      const at = `animation "${animation}" tracks[${i}]`;
      if (!Object.hasOwn(list, i) || !isObject(tr)) {
        bad(`${at} is ${typeName(tr)}, required a track object at this index`);
        continue;
      }
      const target = targetOf(tr);
      if (!target || !Object.hasOwn(tr, target.kind) || TARGET_FIELDS.filter(f => Object.hasOwn(tr, f)).length !== 1) {
        bad(`${at} needs one own string target from ${TARGET_FIELDS.join(', ')}, found fields ${Object.keys(tr).join(', ')}`);
      } else if (target.kind === 'group') {
        const members = own(groups, target.name);
        if (!Array.isArray(members) || members.length === 0 || members.findIndex((m, j) => !Object.hasOwn(members, j) || typeof m !== 'string') !== -1) {
          bad(`${at} group "${target.name}" requires its own nonempty list of member names`);
        }
      }
      if (typeof own(tr, 'property') !== 'string') bad(`${at} property must be a string, found ${typeName(own(tr, 'property'))}`);
      const keys = own(tr, 'keys');
      if (!Array.isArray(keys)) {
        bad(`${at} keys is ${typeName(keys)}, required an array`);
        continue;
      }
      for (const [j, key] of keys.entries()) {
        if (!Object.hasOwn(keys, j) || !isObject(key) || !Number.isFinite(own(key, 't'))) {
          bad(`${at} keys[${j}] requires a key with a finite time, found ${typeName(isObject(key) ? own(key, 't') : key)}`);
        }
      }
    }
  }
  check(name, tracks);
  check(into, newTracks);
  p.throwIfAny();
  return { duration: duration as number, tracks: tracks as RigcTrack[] };
}
