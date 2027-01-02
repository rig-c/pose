import { type CompiledDocument, physicsClockStep } from '@rig-c/core/core';
import { Refusal, Problems } from './problems.ts';

// The array includes the initial pose as well as each advance.
const MAX_CLOTH_STEPS = 2 ** 32 - 2;

export function clothStepCount(duration: number, fps: number, animation: string, where: string): number {
  if (!Number.isFinite(duration) || duration < 0) {
    throw new Refusal([{ code: 'CLOTH_STEP', text: `${where}, animation "${animation}": duration is ${duration}s; required a non-negative finite duration` }]);
  }
  const dt = 1 / fps;
  const count = duration === 0 ? 0 : Math.max(1, Math.round(duration * fps));
  if (!(dt > 0 && Number.isFinite(physicsClockStep(dt))) || !Number.isFinite(count) || count > MAX_CLOTH_STEPS) {
    throw new Refusal([{ code: 'CLOTH_STEP', text: `${where}, animation "${animation}": ${duration}s at ${fps} fps gives dt ${dt}s and ${count} steps; required a positive finite physics clock step and at most ${MAX_CLOTH_STEPS} steps` }]);
  }
  return count;
}

export function checkClothPhysicsSteps(doc: CompiledDocument, dt: number, where: string): void {
  const names = new Set<string>();
  const p = new Problems();
  for (const { record } of doc.constraints) {
    if (record?.kind !== 'physics') continue;
    if (names.has(record.name)) p.add('CLOTH_FIT_CONSTRAINTS', `${where}: physics constraint "${record.name}" is declared twice; cloth requires a unique name for each physics state`);
    names.add(record.name);
    // Core advances by repeated subtraction. A positive step can still
    // round away completely at the scale of the sample clock.
    const elapsed = physicsClockStep(dt);
    if (!(Number.isFinite(record.step) && record.step > 0 && elapsed - record.step < elapsed)) {
      p.add('CLOTH_STEP', `${where}: physics constraint "${record.name}" on "${record.bone}" has fixed step ${record.step}s for sample dt ${dt}s; required a positive finite fixed step that decreases the remaining time ${elapsed}s`);
    } else {
      const decay = record.damping ** (60 * record.step);
      if (!Number.isFinite(decay)) {
        p.add('CLOTH_STEP', `${where}: physics constraint "${record.name}" on "${record.bone}" has damping ${record.damping} and fixed step ${record.step}s, giving per-step decay ${decay}; required a finite decay`);
      }
    }
  }
  p.throwIfAny();
}
