/** The rigc-seam/1 fields consumed by the report, including the one-cell floor. */
import { isObject, parseJson, Refusal } from './problems.ts';

export type SeamKind = 'gap' | 'ghost';
export const SEAM_KINDS: readonly SeamKind[] = ['gap', 'ghost'];

export interface SeamHit {
  index: number;
  time: number;
  px: number;
  cell: number;
  box: number[];
}
export interface SeamDocPair {
  a: string;
  b: string;
  status: 'read' | 'skip';
  opens: number[];
  gap: { frames: SeamHit[] };
  ghost: { frames: SeamHit[] };
}

export function badSeam(what: string): never {
  throw new Refusal([{ code: 'SEAM_JSON', text: `${what}; rig-c's rigc-seam/1 (its AUTHORING §8.8) is the contract this reads` }]);
}

export const frameIndex = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const supplied = (record: object, fields: readonly string[]) => fields.every(k => Object.hasOwn(record, k));

function floorCells(px: unknown, cell: unknown, box: unknown, where: string): number {
  if (!frameIndex(px) || px === 0 || typeof cell !== 'number' || !Number.isFinite(cell) || cell <= 0 ||
      !Array.isArray(box) || box.length !== 4 || ![0, 1, 2, 3].every(i => Object.hasOwn(box, i) && Number.isFinite(box[i]))) {
    badSeam(`${where}: expected positive integer px, finite cell > 0 and finite box [minX, minY, maxX, maxY]`);
  }
  const width = box[2] - box[0], height = box[3] - box[1];
  const long = Math.round(Math.max(width, height) / cell);
  if (width <= 0 || height <= 0 || !Number.isSafeInteger(long) || long <= 0) {
    badSeam(`${where}: box [${box.join(', ')}] at cell ${cell} must have positive sides and a representable length in cells, found ${long}`);
  }
  return long;
}

/** A frame's opening is over the floor when it holds more cells than its box is long. */
export function overFloor(hit: { px: number; cell: number; box: readonly number[] }): boolean {
  return hit.px > floorCells(hit.px, hit.cell, hit.box, 'seam hit');
}

/** Check the same invariants for parsed JSON and for in-memory projections.
 * Missing indices between hits are normal. Holes in a list of hits are not. */
export function checkSeamRows(rows: readonly unknown[], path: string): asserts rows is readonly SeamDocPair[] {
  const seen = new Set<string>();
  for (const [i, p] of rows.entries()) {
    const at = `${path}: pairs[${i}]`;
    if (!Object.hasOwn(rows, i) || !isObject(p) || !supplied(p, ['a', 'b', 'status', 'opens']) ||
        typeof p.a !== 'string' || typeof p.b !== 'string' ||
        (p.status !== 'read' && p.status !== 'skip') || !Array.isArray(p.opens)) {
      badSeam(`${at}: expected a, b, status read|skip, opens`);
    }
    const key = JSON.stringify([p.a, p.b]);
    if (seen.has(key)) badSeam(`${at}: duplicate pair ${key}`);
    seen.add(key);
    const times = new Map<number, number>();
    for (const k of SEAM_KINDS) {
      const kind = p[k];
      if (!Object.hasOwn(p, k) || !isObject(kind) || !Object.hasOwn(kind, 'frames') || !Array.isArray(kind.frames)) badSeam(`${at}.${k}: expected { frames }`);
      let last = -1;
      for (const [j, h] of kind.frames.entries()) {
        const where = `${at}.${k}.frames[${j}]`;
        if (!Object.hasOwn(kind.frames, j) || !isObject(h) || !supplied(h, ['index', 'time', 'px', 'cell', 'box'])) {
          badSeam(`${where}: expected a hit with index, time, px, cell and box`);
        }
        if (!frameIndex(h.index) || h.index <= last ||
            typeof h.time !== 'number' || !Number.isFinite(h.time) || h.time < 0) {
          badSeam(`${where}: expected increasing nonnegative integer index and finite nonnegative time`);
        }
        floorCells(h.px, h.cell, h.box, where);
        if (times.has(h.index) && times.get(h.index) !== h.time) badSeam(`${where}: frame ${h.index} has conflicting times ${times.get(h.index)} and ${h.time}`);
        times.set(h.index, h.time);
        last = h.index;
      }
    }
    if (p.status === 'skip' && times.size) badSeam(`${at}: skip cannot have gap or ghost hits`);
    let last = -1, time = -1;
    for (const [j, index] of p.opens.entries()) {
      if (!Object.hasOwn(p.opens, j) || !frameIndex(index) || index <= last || !times.has(index)) {
        badSeam(`${at}.opens[${j}]: expected increasing nonnegative indices of gap or ghost hits`);
      }
      const t = times.get(index)!;
      if (t < time) badSeam(`${at}: frame ${index} time ${t} precedes frame ${last} time ${time}`);
      last = index;
      time = t;
    }
    if (p.opens.length !== times.size) badSeam(`${at}.opens: found ${p.opens.length} indices for ${times.size} frames with gap or ghost hits`);
  }
}

/** Check before returning so the render caller can report malformed input as unread. */
export function readSeamDoc(text: string, path: string): SeamDocPair[] {
  const doc = parseJson(text, path, 'SEAM_JSON');
  if (!isObject(doc) || doc.spec !== 'rigc-seam/1' || !Array.isArray(doc.pairs)) badSeam(`${path}: expected spec "rigc-seam/1" with a "pairs" array`);
  const rows: readonly unknown[] = doc.pairs;
  checkSeamRows(rows, path);
  const kind = ({ frames }: { frames: SeamHit[] }) => ({
    frames: frames.map(({ index, time, px, cell, box }) => ({ index, time, px, cell, box })),
  });
  return rows.map(({ a, b, status, opens, gap, ghost }) => ({ a, b, status, opens, gap: kind(gap), ghost: kind(ghost) }));
}
