import { cpSync, existsSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { writeCamera } from './run-camera.ts';
import type { GatedMotion } from './run-gate.ts';
import type { RunInputs } from './run-inputs.ts';
import type { readRender } from './run-render.ts';
import type { SolvedPose } from './run-solve.ts';

// Every retarget option as resolved: the report's `options`, and with the name the build record's `flags` (#270).
export function resolvedOptions(inputs: RunInputs) {
  const { a, shoulder, shadeSelection, idleName } = inputs;
  return { ...(shoulder === null ? {} : { shoulderLift: a.shoulderLiftFile }), minScore: a.minScore, flip: a.flip, short: a.short, bends: a.bends, bendTolerance: a.bendTolerance, switchTolerance: a.switchTolerance, switchMin: a.switchMin, switchAt: a.switchAt, profile: a.profile, legScale: a.legScale ?? 'off', ...(a.depthScale === undefined ? {} : { depthScale: a.depthScale }), ...(a.depthShade === undefined ? {} : { depthShade: a.depthShade, depthShadeChains: shadeSelection!.chains }), plantFeet: a.plantFeet === true, stance: a.stance ?? 'off', floor: a.floor ?? null, raisedByHead: a.raisedByHead === true, idle: idleName, carryIdle: a.carryIdle === true, merge: a.merge ?? null, reduce: a.reduce ?? 'off', ...(a.reduceChains === undefined ? {} : { reduceChains: a.reduceChains }), reduceHip: a.reduceHip ?? 'off', ...(a.reduceKeepPlanted === true ? { reduceKeepPlanted: true } : {}), ...(a.drawOrder !== undefined ? { drawOrder: a.drawOrder } : {}), ...(a.contactKeysFile !== undefined ? { contactKeys: a.contactKeysFile } : {}), ...(a.clothTrackFile !== undefined ? { clothTrack: a.clothTrackFile } : {}), ...(a.clothWindows !== undefined ? { clothWindows: a.clothWindows.map((w) => `${w.from}-${w.to}`).join(',') } : {}), ...(a.skirtSlots !== undefined ? { skirtSlots: a.skirtSlots } : {}) };
}

/** Write the green motion and sidecars in order, retaining the previous report timestamp for the final line. */
export function writeOutputs(
  inputs: RunInputs, solved: SolvedPose, gated: GatedMotion,
  f: ReturnType<typeof readRender>['f'], reportText: string,
) {
  const { a, input, seq, report } = inputs;
  const { r } = solved;
  const { motion } = gated;
  writeFileSync(a.out, `${JSON.stringify(motion, null, 2)}\n`);
  writeCamera(a, input, seq, r);
  if (a.render !== undefined && f.meshes !== null && f.frames !== '') {
    rmSync(a.render, { recursive: true, force: true });
    cpSync(f.frames, a.render, { recursive: true });
  }
  const previous = existsSync(report) ? statSync(report).mtime : null;
  writeFileSync(report, reportText);
  return previous;
}
