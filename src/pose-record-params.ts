import { type Problems, refuseUnknownKeys, isObject, typeName } from './problems.ts';
import { DEPTH_GAITS } from './pose-model.ts';
import { readHipsInferred } from './pose-hips.ts';

export function checkParams(
  p: Problems, cw: string, c: Record<string, unknown>, frames: number | null,
  pelvisKnown: boolean, note: string, depthKnown: boolean,
): void {
  const window = (v: unknown) => Number.isInteger(v) && (v === 1 || ((v as number) >= 5 && (v as number) % 2 === 1));
  if ('params' in c) {
    const q = c.params;
    if (!isObject(q)) p.add('POSE_CLEANED', `${cw} "params" is ${typeName(q)}; it must be { loop, legs, rest, hipsInferred?, hold? }`);
    else {
      refuseUnknownKeys(p, 'POSE_CLEANED', `${cw} "params"`, q, ['loop', 'legs', 'rest', 'hipsInferred', 'hold', ...(pelvisKnown ? ['pelvis'] : []), ...(depthKnown ? ['depth'] : [])], note);
      if (depthKnown && 'depth' in q) {
        const v = q.depth;
        const vw = `${cw} "params" "depth"`;
        if (!isObject(v)) p.add('POSE_CLEANED', `${vw} is ${typeName(v)}; it must be { gait } (rig-c/pose#281: the gait clean --depth read the depth for)`);
        else {
          refuseUnknownKeys(p, 'POSE_CLEANED', vw, v, ['gait'], note);
          if (!(typeof v.gait === 'string' && (DEPTH_GAITS as readonly string[]).includes(v.gait))) p.add('POSE_CLEANED', `${vw} "gait" is ${typeName(v.gait)}; it must be ${DEPTH_GAITS.map((g) => `"${g}"`).join(' or ')}`);
        }
      }
      if (pelvisKnown && 'pelvis' in q) {
        const v = q.pelvis;
        const vw = `${cw} "params" "pelvis"`;
        if (!isObject(v)) p.add('POSE_CLEANED', `${vw} is ${typeName(v)}; it must be { window } (rig-c/pose#288: the window clean smoothed the pelvis track over)`);
        else {
          refuseUnknownKeys(p, 'POSE_CLEANED', vw, v, ['window'], note);
          if (!window(v.window)) p.add('POSE_CLEANED', `${vw} "window" is ${typeName(v.window)}; it must be 1 (none) or an odd whole number ≥ 5`);
        }
      }
      if ('hold' in q) {
        const h = q.hold;
        const hw = `${cw} "params" "hold"`;
        if (h === 'off') {
          for (const k of ['holds', 'unheld', 'seams']) if (k in c) p.add('POSE_CLEANED', `${cw} has "${k}" with "params" "hold" "off"; a record lists holds only when the hold ran`);
        } else if (!isObject(h)) p.add('POSE_CLEANED', `${hw} is ${typeName(h)}; it must be "off" or { speed, reach, minSeconds, blend }`);
        else {
          refuseUnknownKeys(p, 'POSE_CLEANED', hw, h, ['speed', 'reach', 'minSeconds', 'blend'], note);
          for (const k of ['speed', 'reach', 'minSeconds'] as const) if (!(typeof h[k] === 'number' && Number.isFinite(h[k]) && h[k] > 0)) p.add('POSE_CLEANED', `${hw} "${k}" is ${typeName(h[k])}; it must be a number > 0 (${k === 'minSeconds' ? 'seconds' : k === 'speed' ? 'trunk lengths per frame' : 'trunk lengths'})`);
          if (!(Number.isSafeInteger(h.blend) && (h.blend as number) >= 0)) p.add('POSE_CLEANED', `${hw} "blend" is ${typeName(h.blend)}; it must be a whole number of frames ≥ 0`);
          for (const k of ['holds', 'unheld', 'seams']) if (!(k in c)) p.add('POSE_CLEANED', `${cw} has "params" "hold" and no "${k}"; a record whose hold ran lists its holds, the joints it did not hold and its seams (an empty array when none)`);
        }
      } else for (const k of ['holds', 'unheld', 'seams']) if (k in c) p.add('POSE_CLEANED', `${cw} has "${k}" and no "params" "hold"; the holds' figures are recorded in "params" "hold"`);
      if ('hipsInferred' in q) {
        const hw = `${cw} "params" "hipsInferred"`;
        // The measured reader expands each run. Without the sequence's frame
        // count an input could drive that loop beyond representable indices.
        if (frames === null && isObject(q.hipsInferred) && q.hipsInferred.by === 'measured') {
          p.add('POSE_CLEANED', `${hw} is measured but the frame count is unknown; checking the runs requires the sequence's frames`);
        } else readHipsInferred(p, hw, q.hipsInferred, frames, note);
      }
      if (typeof q.loop !== 'boolean') p.add('POSE_CLEANED', `${cw} "params" "loop" is ${typeName(q.loop)}; it must be true or false`);
      for (const k of ['legs', 'rest'] as const) if (!window(q[k])) p.add('POSE_CLEANED', `${cw} "params" "${k}" is ${typeName(q[k])}; it must be 1 (none) or an odd whole number ≥ 5`);
    }
  }
}
