import { type Problems, refuseUnknownKeys, isObject, typeName } from './problems.ts';
import { isBody18, BODY18 } from './joints.ts';

function checkJitter(p: Problems, cw: string, j: unknown, note: string): void {
  if (!isObject(j)) p.add('POSE_CLEANED', `${cw} "jitter" is ${typeName(j)}; it must be { before, after }`);
  else {
    refuseUnknownKeys(p, 'POSE_CLEANED', `${cw} "jitter"`, j, ['before', 'after'], note);
    for (const k of ['before', 'after'] as const) {
      const v = j[k];
      if (!(v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0))) p.add('POSE_CLEANED', `${cw} "jitter" "${k}" is ${typeName(v)}; it must be px/f² ≥ 0, or null (not measured)`);
    }
  }
}

export function checkRows(p: Problems, cw: string, c: Record<string, unknown>, frames: number | null, note: string): void {
  const frameOk = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0 && (frames === null || (v as number) < frames);
  const frameRange = `[0, ${frames === null ? 'the frame count' : frames - 1}]`;
  if ('spikes' in c) {
    const k = c.spikes;
    if (!isObject(k)) p.add('POSE_CLEANED', `${cw} "spikes" is ${typeName(k)}; it must be { found: [{ frame, joint }], untested: [frame] }`);
    else {
      refuseUnknownKeys(p, 'POSE_CLEANED', `${cw} "spikes"`, k, ['found', 'untested'], note);
      const found = new Set<string>();
      if (!Array.isArray(k.found)) p.add('POSE_CLEANED', `${cw} "spikes" "found" is ${typeName(k.found)}; it must be an array of { frame, joint }`);
      else k.found.forEach((s: unknown, i: number) => {
        const sw = `${cw} spikes.found[${i}]`;
        if (!isObject(s)) {
          p.add('POSE_CLEANED', `${sw} is ${typeName(s)}; a spike is { frame, joint }`);
          return;
        }
        refuseUnknownKeys(p, 'POSE_CLEANED', sw, s, ['frame', 'joint'], note);
        if (!frameOk(s.frame)) p.add('POSE_CLEANED', `${sw} "frame" is ${typeName(s.frame)}; it must be a frame index in ${frameRange}`);
        if (typeof s.joint !== 'string' || !isBody18(s.joint)) p.add('POSE_CLEANED', `${sw} "joint" is ${typeName(s.joint)}; it must be a body-18 joint: ${BODY18.join(', ')}`);
        else if (typeof s.frame === 'number') {
          const key = `${s.frame}:${s.joint}`;
          if (found.has(key)) p.add('POSE_CLEANED', `${sw} repeats joint "${s.joint}" at frame ${s.frame}; list each spike once`);
          found.add(key);
        }
      });
      const untested = new Set<number>();
      if (!Array.isArray(k.untested)) p.add('POSE_CLEANED', `${cw} "spikes" "untested" is ${typeName(k.untested)}; it must be an array of frame indices`);
      else k.untested.forEach((f: unknown, i: number) => {
        if (!frameOk(f)) p.add('POSE_CLEANED', `${cw} spikes.untested[${i}] is ${typeName(f)}; it must be a frame index in ${frameRange}`);
        else if (untested.has(f as number)) p.add('POSE_CLEANED', `${cw} spikes.untested[${i}] repeats frame ${f}; list each untested frame once`);
        else untested.add(f as number);
      });
    }
  }
  if ('jitter' in c) checkJitter(p, cw, c.jitter, note);
  if ('holds' in c) {
    const hs = c.holds;
    if (!Array.isArray(hs)) p.add('POSE_CLEANED', `${cw} "holds" is ${typeName(hs)}; it must be an array of { joint, frames: [first, last], jitter: { before, after } }`);
    else hs.forEach((h: unknown, i: number) => {
      const hw = `${cw} holds[${i}]`;
      if (!isObject(h)) {
        p.add('POSE_CLEANED', `${hw} is ${typeName(h)}; a hold is { joint, frames: [first, last], jitter: { before, after } }`);
        return;
      }
      refuseUnknownKeys(p, 'POSE_CLEANED', hw, h, ['joint', 'frames', 'excursion', 'jitter'], note);
      if (typeof h.joint !== 'string' || !isBody18(h.joint)) p.add('POSE_CLEANED', `${hw} "joint" is ${typeName(h.joint)}; it must be a body-18 joint: ${BODY18.join(', ')}`);
      const f = h.frames;
      const fOk = Array.isArray(f) && f.length === 2 && frameOk(f[0]) && frameOk(f[1]) && (f[0] as number) <= (f[1] as number);
      if (!fOk) p.add('POSE_CLEANED', `${hw} "frames" is ${typeName(f)}; it must be [first, last], frame indices in ${frameRange}, first ≤ last`);
      if ('excursion' in h) {
        const ex = h.excursion;
        const exOk = Array.isArray(ex) && ex.length === 2 && frameOk(ex[0]) && frameOk(ex[1]) && (ex[0] as number) <= (ex[1] as number) && (!fOk || ((f[0] as number) < (ex[0] as number) && (ex[1] as number) < (f[1] as number)));
        if (!exOk) p.add('POSE_CLEANED', `${hw} "excursion" is ${typeName(ex)}; it must be [first, last], frame indices strictly inside "frames", first ≤ last`);
      }
      checkJitter(p, hw, h.jitter, note);
    });
  }
  if ('unheld' in c) {
    const us = c.unheld;
    if (!Array.isArray(us)) p.add('POSE_CLEANED', `${cw} "unheld" is ${typeName(us)}; it must be an array of { joint, frames: [first, last], test, value }`);
    else us.forEach((u: unknown, i: number) => {
      const uw = `${cw} unheld[${i}]`;
      if (!isObject(u)) {
        p.add('POSE_CLEANED', `${uw} is ${typeName(u)}; an unheld joint is { joint, frames: [first, last], test, value }`);
        return;
      }
      refuseUnknownKeys(p, 'POSE_CLEANED', uw, u, ['joint', 'frames', 'test', 'value'], note);
      if (typeof u.joint !== 'string' || !isBody18(u.joint)) p.add('POSE_CLEANED', `${uw} "joint" is ${typeName(u.joint)}; it must be a body-18 joint: ${BODY18.join(', ')}`);
      const f = u.frames;
      if (!(Array.isArray(f) && f.length === 2 && frameOk(f[0]) && frameOk(f[1]) && (f[0] as number) <= (f[1] as number))) p.add('POSE_CLEANED', `${uw} "frames" is ${typeName(f)}; it must be [first, last], frame indices in ${frameRange}, first ≤ last`);
      if (u.test !== 'speed' && u.test !== 'reach' && u.test !== 'short' && u.test !== 'span') p.add('POSE_CLEANED', `${uw} "test" is ${typeName(u.test)}; it must be "speed", "reach", "short" or "span"`);
      const v = u.value;
      const ok = typeof v === 'number' && Number.isFinite(v) && v >= 0;
      if (!(ok || (v === null && u.test === 'speed'))) p.add('POSE_CLEANED', `${uw} "value" is ${typeName(v)}; it must be a figure ≥ 0 (trunk lengths, or seconds for "short"), or null for a speed not known`);
    });
  }
  if ('seams' in c) {
    const ss = c.seams;
    if (!Array.isArray(ss)) p.add('POSE_CLEANED', `${cw} "seams" is ${typeName(ss)}; it must be an array of { joint, frame, step, gap }`);
    else ss.forEach((x: unknown, i: number) => {
      const sw = `${cw} seams[${i}]`;
      if (!isObject(x)) {
        p.add('POSE_CLEANED', `${sw} is ${typeName(x)}; a seam is { joint, frame, step, gap }`);
        return;
      }
      refuseUnknownKeys(p, 'POSE_CLEANED', sw, x, ['joint', 'frame', 'step', 'gap'], note);
      if (!(Number.isSafeInteger(x.gap) && (x.gap as number) >= 0)) p.add('POSE_CLEANED', `${sw} "gap" is ${typeName(x.gap)}; it must be a whole number of frames ≥ 0`);
      if (typeof x.joint !== 'string' || !isBody18(x.joint)) p.add('POSE_CLEANED', `${sw} "joint" is ${typeName(x.joint)}; it must be a body-18 joint: ${BODY18.join(', ')}`);
      if (!frameOk(x.frame)) p.add('POSE_CLEANED', `${sw} "frame" is ${typeName(x.frame)}; it must be a frame index in ${frameRange}`);
      if (!(typeof x.step === 'number' && Number.isFinite(x.step) && x.step >= 0)) p.add('POSE_CLEANED', `${sw} "step" is ${typeName(x.step)}; it must be trunk lengths ≥ 0`);
    });
  }
}
