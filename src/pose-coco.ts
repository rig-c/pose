import { type PoseSequence, type PoseFrame, type Joint, POSE_SPEC, POSE_SPACE } from './pose-model.ts';
import { parseJson, Problems, isObject, typeName, refuseUnknownKeys } from './problems.ts';
import { COCO17, type Body18, COCO17_TO_BODY18 } from './joints.ts';
import { sortedJoints } from './pose-writer.ts';

// --- COCO-17 -------------------------------------------------------------
export const COCO_SPEC = 'coco17-sequence/1';

/**
 * Convert a COCO-17 sequence to a pose sequence. The input is the common shape
 * of a pose model's per-frame output:
 *
 *   { "format": "coco17-sequence/1", "width": W, "height": H, "source": "…",
 *     "frames": [ { "t": 0, "keypoints": [[x, y, score] × 17] | [x, y, s × 17 flat] | null } ] }
 *
 * in COCO's standard joint order (`COCO17`). A keypoint whose score is 0 is
 * missing (COCO's `v = 0`); every other keypoint is observed with its score —
 * the retarget, not the conversion, decides what score is good enough. `neck`
 * is the shoulders' midpoint (`COCO17_TO_BODY18`). A `null` frame is a frame
 * with nobody in it. The one person is written with id "a".
 */
export function convertCoco17(text: string, where: string): PoseSequence {
  const doc = parseJson(text, where, 'COCO_JSON');
  const p = new Problems();
  if (!isObject(doc)) {
    p.add('COCO_SHAPE', `${where} is ${typeName(doc)}; a ${COCO_SPEC} document is an object`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  refuseUnknownKeys(p, 'COCO_KEYS', where, doc, ['format', 'width', 'height', 'source', 'frames', 'joints', 'fps', 'model']);
  if (doc.format !== COCO_SPEC) p.add('COCO_SPEC', `${where} "format" is ${typeName(doc.format)}; this reader reads "${COCO_SPEC}"`);
  if ('joints' in doc && JSON.stringify(doc.joints) !== JSON.stringify(COCO17)) {
    p.add('COCO_ORDER', `${where} "joints" is ${JSON.stringify(doc.joints)}; this reader reads COCO's standard order ${JSON.stringify(COCO17)}`);
  }
  for (const k of ['width', 'height'] as const) {
    if (!(Number.isInteger(doc[k]) && (doc[k] as number) > 0)) p.add('COCO_SIZE', `${where} "${k}" is ${typeName(doc[k])}; it must be a positive integer (picture pixels)`);
  }
  const source = typeof doc.source === 'string' ? doc.source : isObject(doc.source) ? JSON.stringify(doc.source) : '';
  if (source === '') p.add('COCO_SOURCE', `${where} "source" is ${typeName(doc.source)}; it must say what produced the file`);
  const frames: PoseFrame[] = [];
  if (!Array.isArray(doc.frames) || doc.frames.length === 0) {
    p.add('COCO_FRAMES', `${where} "frames" is ${typeName(doc.frames)}; it must be a non-empty array`);
  } else {
    let lastTime = -Infinity;
    doc.frames.forEach((f: unknown, i: number) => {
      const fw = `${where} frames[${i}]`;
      if (!isObject(f)) {
        p.add('COCO_FRAME_SHAPE', `${fw} is ${typeName(f)}; a frame is { t, keypoints }`);
        return;
      }
      if (typeof f.t !== 'number' || !Number.isFinite(f.t)) {
        p.add('COCO_TIME', `${fw} "t" is ${typeName(f.t)}; it must be seconds`);
        return;
      }
      if (f.t < 0 || f.t <= lastTime) {
        p.add('COCO_TIME', `${fw} "t" is ${f.t}s; times must be non-negative and strictly increasing${lastTime === -Infinity ? '' : ` (previous maximum ${lastTime}s)`}`);
      }
      lastTime = Math.max(lastTime, f.t);
      if (f.keypoints === null) {
        frames.push({ t: f.t, people: [] });
        return;
      }
      const triples = cocoTriples(f.keypoints);
      if (triples === null) {
        p.add('COCO_KEYPOINTS', `${fw} "keypoints" is ${typeName(f.keypoints)}; it must be 17 [x, y, score] triples, 51 numbers, or null`);
        return;
      }
      const joints: Partial<Record<Body18, Joint>> = {};
      COCO17.forEach((name, k) => {
        const [x, y, s] = triples[k] as [number, number, number];
        joints[COCO17_TO_BODY18[name]] = s === 0 ? { state: 'missing' } : { state: 'observed', at: [x, y], score: s };
      });
      const ls = joints.l_shoulder;
      const rs = joints.r_shoulder;
      if (ls?.at !== undefined && rs?.at !== undefined) {
        joints.neck = {
          state: 'observed',
          at: [(ls.at[0] + rs.at[0]) / 2, (ls.at[1] + rs.at[1]) / 2],
          score: Math.min(ls.score ?? 1, rs.score ?? 1),
        };
      } else {
        joints.neck = { state: 'missing' };
      }
      frames.push({ t: f.t, people: [{ id: 'a', joints: sortedJoints(joints) }] });
    });
  }
  p.throwIfAny();
  return { spec: POSE_SPEC, space: POSE_SPACE, width: doc.width as number, height: doc.height as number, source: `converted from COCO-17 (${COCO_SPEC}): ${source}`, frames };
}

function cocoTriples(k: unknown): Array<[number, number, number]> | null {
  if (!Array.isArray(k)) return null;
  const nums = (a: unknown[]): a is number[] => a.every((v) => typeof v === 'number' && Number.isFinite(v));
  if (k.length === 51 && nums(k)) return Array.from({ length: 17 }, (_, i) => [k[3 * i], k[3 * i + 1], k[3 * i + 2]] as [number, number, number]);
  if (k.length === 17 && k.every((t) => Array.isArray(t) && t.length === 3 && nums(t))) return k as Array<[number, number, number]>;
  return null;
}
