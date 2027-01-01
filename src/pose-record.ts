import { type Problems, refuseUnknownKeys, isObject, typeName } from './problems.ts';
import { type CleanRecord, CLEAN_SPEC, copyHipsInferred, holdParamsOf, copyHold, copyUnheld } from './pose-model.ts';
import { recordInput } from './pose-record-input.ts';
import { checkParams } from './pose-record-params.ts';
import { checkRows } from './pose-record-rows.ts';

/** `cleaned`: { spec, params: { loop, legs, rest, hipsInferred?, hold? }, spikes: { found: [{ frame, joint }], untested: [frame] }, jitter: { before, after }, holds?, unheld?, seams? }. */
export function readCleaned(p: Problems, where: string, input: unknown, frames: number | null, pelvisKnown: boolean, note: string, depthKnown: boolean): CleanRecord | undefined {
  const c = recordInput(input);
  const cw = `${where} "cleaned"`;
  const shape = '{ spec, params: { loop, legs, rest, hipsInferred?, hold? }, spikes: { found: [{ frame, joint }], untested: [frame] }, jitter: { before, after }, holds?, unheld?, seams? }';
  if (!isObject(c)) {
    p.add('POSE_CLEANED', `${cw} is ${typeName(c)}; it is the record rig-pose clean writes, ${shape}`);
    return undefined;
  }
  const before = p.list.length;
  refuseUnknownKeys(p, 'POSE_CLEANED', cw, c, ['spec', 'params', 'spikes', 'jitter', 'holds', 'unheld', 'seams'], note);
  for (const k of ['spec', 'params', 'spikes', 'jitter']) if (!(k in c)) p.add('POSE_CLEANED', `${cw} has no "${k}"; the record is ${shape}`);
  if ('spec' in c && c.spec !== CLEAN_SPEC) p.add('POSE_CLEANED', `${cw} "spec" is ${typeName(c.spec)}; this reader reads "${CLEAN_SPEC}"`);
  checkParams(p, cw, c, frames, pelvisKnown, note, depthKnown);
  checkRows(p, cw, c, frames, note);
  if (p.list.length > before) return undefined;

  const { params: q, spikes, jitter, holds, unheld, seams } = c as unknown as CleanRecord;
  return {
    spec: CLEAN_SPEC,
    params: {
      loop: q.loop, legs: q.legs, rest: q.rest,
      ...(q.hipsInferred !== undefined ? { hipsInferred: copyHipsInferred(q.hipsInferred) } : {}),
      ...(q.hold !== undefined ? { hold: holdParamsOf(q.hold) } : {}),
      ...(pelvisKnown && q.pelvis !== undefined ? { pelvis: { window: q.pelvis.window } } : {}),
      ...(depthKnown && q.depth !== undefined ? { depth: { gait: q.depth.gait } } : {}),
    },
    spikes: {
      found: spikes.found.map(s => ({ frame: s.frame, joint: s.joint })),
      untested: [...spikes.untested],
    },
    jitter: { before: jitter.before, after: jitter.after },
    ...(holds !== undefined ? { holds: holds.map(copyHold) } : {}),
    ...(unheld !== undefined ? { unheld: unheld.map(copyUnheld) } : {}),
    ...(seams !== undefined ? { seams: seams.map(x => ({ joint: x.joint, frame: x.frame, step: x.step, gap: x.gap })) } : {}),
  };
}
