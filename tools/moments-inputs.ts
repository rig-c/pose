import { readFileSync } from 'node:fs';
import { isObject, parseJson, Problems, typeName } from '../src/problems.ts';

interface ReportIn {
  minScore: number;
  scale: { factor: number; pose: number; rig: number };
  folds: Array<{ slot: string; attachment: string; times: number[] }>;
}

export function readReport(path: string): ReportIn {
  const doc = parseJson(readFileSync(path, 'utf8'), path, 'REPORT_JSON');
  const p = new Problems();
  if (!isObject(doc) || doc.spec !== 'rig-pose-report/1') {
    p.add('REPORT_SPEC', `${path} "spec" is ${isObject(doc) ? typeName(doc.spec) : typeName(doc)}; it must be "rig-pose-report/1" (rig-pose retarget --report)`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  const s = doc.scale;
  if (!isObject(s) || ![s.factor, s.pose, s.rig].every(Number.isFinite)) {
    p.add('REPORT_SCALE', `${path} "scale" is ${typeName(s)}; it must be { factor, pose, rig } with finite numbers (the map must translate a bone)`);
  }
  const o = doc.options;
  if (!isObject(o) || !Number.isFinite(o.minScore)) p.add('REPORT_OPTIONS', `${path} "options.minScore" is ${isObject(o) ? typeName(o.minScore) : '-'}; it must be a finite number`);
  const folds: ReportIn['folds'] = [];
  if (doc.folds !== null) {
    if (!Array.isArray(doc.folds)) p.add('REPORT_FOLDS', `${path} "folds" is ${typeName(doc.folds)}; it must be an array or null`);
    else {
      doc.folds.forEach((m: unknown, i: number) => {
        if (!isObject(m) || typeof m.slot !== 'string' || typeof m.attachment !== 'string' || !Array.isArray(m.times) || !m.times.every(Number.isFinite)) {
          p.add('REPORT_FOLDS', `${path} folds[${i}] is ${typeName(m)}; it must be { slot, attachment, times: number[] } with finite times`);
        } else folds.push({ slot: m.slot, attachment: m.attachment, times: m.times as number[] });
      });
    }
  }
  p.throwIfAny();
  const sc = s as { factor: number; pose: number; rig: number };
  return { minScore: (o as { minScore: number }).minScore, scale: { factor: sc.factor, pose: sc.pose, rig: sc.rig }, folds };
}

interface WholeBody {
  frames: Array<Array<[number, number, number]>>;
  note: string;
}

/** `coco-wholebody-133`: { spec, fps, width, height, frames: [{ t, points: 133 × [x, y, score] }] }, checked against the pose's times. */
export function readWholeBody(path: string, times: readonly number[]): WholeBody {
  const doc = parseJson(readFileSync(path, 'utf8'), path, 'WHOLEBODY_JSON');
  const p = new Problems();
  if (!isObject(doc) || doc.spec !== 'coco-wholebody-133' || !Array.isArray(doc.frames)) {
    p.add('WHOLEBODY_SHAPE', `${path} is not { spec: "coco-wholebody-133", frames: [...] }; its spec is ${isObject(doc) ? typeName(doc.spec) : typeName(doc)}`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  const raw = doc.frames as unknown[];
  if (raw.length !== times.length) p.add('WHOLEBODY_FRAMES', `${path} has ${raw.length} frames; the pose has ${times.length}`);
  const frames: WholeBody['frames'] = [];
  raw.forEach((f, i) => {
    const pts = isObject(f) ? f.points : undefined;
    const t = isObject(f) ? f.t : undefined;
    if (typeof t !== 'number' || (times[i] !== undefined && Math.abs(t - times[i]!) > 1e-3)) p.add('WHOLEBODY_TIME', `${path} frames[${i}] "t" is ${typeName(t)}; the pose's frame ${i} is at ${times[i]}s`);
    if (!Array.isArray(pts) || pts.length !== 133 || !pts.every((q) => Array.isArray(q) && q.length === 3 && q.every((v) => typeof v === 'number' && Number.isFinite(v)))) {
      p.add('WHOLEBODY_POINTS', `${path} frames[${i}] "points" is ${typeName(pts)}; it must be 133 [x, y, score] triples`);
      return;
    }
    frames.push(pts as Array<[number, number, number]>);
  });
  p.throwIfAny();
  return { frames, note: `${frames.length} frames × 133 [x, y, score] (picture px, y down); points 91–111 sit on body point 9 (left_wrist), 112–132 on point 10 (right_wrist) — COCO-WholeBody order, the subject's sides` };
}
