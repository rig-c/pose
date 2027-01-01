import type { Feet, ContactKeysReading } from './legs-model.ts';
import { Refusal, typeName } from './problems.ts';

export function checkedSupport(feet: Feet): Feet['support'] {
  if (!Object.hasOwn(feet, 'support') || !Array.isArray(feet.support)) {
    throw new Refusal([{ code: 'CONTACT_KEYS', text: 'feet have no own support array; each frame needs l, r or null' }]);
  }
  const before: Feet['support'] = [];
  for (let i = 0; i < feet.support.length; i++) {
    const side = Object.hasOwn(feet.support, i) ? feet.support[i] : undefined;
    if (side !== null && side !== 'r' && side !== 'l') {
      throw new Refusal([{ code: 'CONTACT_KEYS', text: `support at frame ${i} is ${typeName(side)}; it must be l, r or null` }]);
    }
    before.push(side);
  }
  return before;
}

export function checkedRuns<T extends { frames: [number, number] }>(runs: T[], name: string, n: number): T[] {
  if (!Array.isArray(runs)) throw new Refusal([{ code: 'CONTACT_KEYS', text: `${name} is ${typeName(runs)}; expected an array of runs` }]);
  for (let i = 0; i < runs.length; i++) {
    const run = Object.hasOwn(runs, i) ? runs[i] : undefined;
    const span = run && Object.hasOwn(run, 'frames') ? run.frames : undefined;
    if (!Array.isArray(span) || span.length !== 2 || !Object.hasOwn(span, 0) || !Object.hasOwn(span, 1)
      || !Number.isInteger(span[0]) || !Number.isInteger(span[1]) || span[0] < 0 || span[1] < span[0] || span[1] >= n) {
      throw new Refusal([{ code: 'CONTACT_KEYS', text: `${name}[${i}] has frames ${span}; expected ordered whole frames in [0, ${n - 1}]` }]);
    }
  }
  return runs;
}

/** A replant inside the cover belongs to the keys. */
export function cutReplant(step: Feet['steps'][number], from: number, n: number) {
  const frame = step.replant;
  if (frame === null) return step;
  if (!Number.isInteger(frame) || frame <= step.frames[1] || frame >= n) {
    throw new Refusal([{ code: 'CONTACT_KEYS', text: `step ${step.side} at ${step.frames[0]} has replant ${frame}; expected null or a whole frame after ${step.frames[1]} and before ${n}` }]);
  }
  return frame >= from ? { ...step, replant: null } : step;
}

/** Rebuild support and change runs from the final per-frame reading. */
export function supportRuns(support: Feet['support'], before: Feet['support']) {
  const n = support.length;
  const supports: Feet['supports'] = [];
  const changes: Feet['changes'] = [];
  const changed: ContactKeysReading['changed'] = [];
  for (let i = 0; i < n; i++) {
    const s = support[i] ?? null;
    if (s !== before[i]) {
      const last = changed[changed.length - 1];
      if (last !== undefined && last.frames[1] === i - 1 && last.was === before[i] && last.now === s) last.frames[1] = i;
      else changed.push({ frames: [i, i], was: before[i]!, now: s });
    }
    if (s === null) continue;
    const prev = i > 0 ? (support[i - 1] ?? null) : null;
    if (prev !== s) changes.push({ frame: i, from: prev, to: s });
    const last = supports[supports.length - 1];
    if (last !== undefined && last.side === s && last.frames[1] === i - 1) last.frames[1] = i;
    else supports.push({ side: s, frames: [i, i] });
  }
  return { supports, changes, changed };
}
