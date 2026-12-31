import { type CompiledDocument, readModel } from '@rig-c/core/core';
import { Refusal, Problems } from './problems.ts';
import { resolve, join } from 'node:path';
import { existsSync, statSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { readBuild, resolveRig, baseMotionOf, gate } from './rigc.ts';
import { tmpdir } from 'node:os';

export { measureFramesCloth } from './cloth-frames.ts';
export { measureRigCloth, poseSkirtFrame } from './cloth-rig.ts';
export { clothStepCount, checkClothPhysicsSteps } from './cloth-clock.ts';

/** Load a compiled `CompiledDocument` from `--rig`: a `.model.json`, a build directory holding `skeleton.model.json`, or a `rig.json` / directory built in a scratch directory. */
export function loadCompiledRig(rigPath: string, p: Problems): { doc: CompiledDocument; cleanup: (() => void) | null } {
  const resolved = resolve(rigPath);
  if (!existsSync(resolved)) {
    p.add('ARG_PATH', `--rig ${rigPath} does not exist`);
    p.throwIfAny();
  }
  const st = statSync(resolved);
  if (st.isFile() && resolved.endsWith('.model.json')) {
    return { doc: readModel(readFileSync(resolved, 'utf8'), resolved), cleanup: null };
  }
  if (st.isDirectory() && existsSync(join(resolved, 'skeleton.model.json')) && !existsSync(join(resolved, 'rig.json'))) {
    return { doc: readBuild(resolved), cleanup: null };
  }
  const input = resolveRig(rigPath, undefined);
  const motion = baseMotionOf(input);
  const scratch = mkdtempSync(join(tmpdir(), 'rig-pose-cloth-'));
  const g = gate(input.rig, motion, scratch, 'spine');
  if (!g.green) {
    rmSync(scratch, { recursive: true, force: true });
    throw new Refusal([{ code: 'RIG_GATE_BASE', text: `rigc build refused ${rigPath}: ${g.fails.join('; ') || g.run.out.trim()}` }]);
  }
  return { doc: readBuild(g.build), cleanup: () => rmSync(scratch, { recursive: true, force: true }) };
}
