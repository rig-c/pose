import { type Body18, isBody18, VIRTUAL } from './joints.ts';
import { type Joint } from './pose.ts';
import { type Pt, type Frames } from './compare-model.ts';

// --- reading the sides -----------------------------------------------------

/** A point's position on one frame, whatever its score; null when the frame has none. */
export function positionOf(joints: Partial<Record<Body18, Joint>>, name: string): Pt | null {
  if (isBody18(name)) {
    if (!Object.hasOwn(joints, name)) return null;
    const j = joints[name];
    return j === undefined || j.state === 'missing' || j.at === undefined ? null : j.at;
  }
  if (!Object.hasOwn(VIRTUAL, name)) return null;
  const pair = VIRTUAL[name];
  if (pair === undefined) return null;
  const a = positionOf(joints, pair[0]);
  const b = positionOf(joints, pair[1]);
  return a === null || b === null ? null : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** A wrist's score on one frame: 0 when absent or missing (COCO's v = 0), null when it has a position but no score. */
export function wristScore(joints: Partial<Record<Body18, Joint>>, name: Body18): number | null {
  if (!Object.hasOwn(joints, name)) return 0;
  const j = joints[name];
  if (j === undefined || j.state === 'missing') return 0;
  return j.score ?? null;
}

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

export function medianLength(frames: Frames, a: string, b: string): number | null {
  const ls: number[] = [];
  for (const f of frames) {
    const pa = positionOf(f, a);
    const pb = positionOf(f, b);
    if (pa !== null && pb !== null) ls.push(dist(pa, pb));
  }
  if (ls.length === 0) return null;
  const m = median(ls);
  return m > 1e-9 ? m : null;
}

/** Which unit a mapped segment belongs to: two of one side's shoulder, elbow, wrist (arms) or hip, knee, ankle (legs). */
export function limbOf(a: string, b: string): 'arms' | 'legs' | null {
  const side = (x: string) => (x.startsWith('r_') ? 'r' : x.startsWith('l_') ? 'l' : null);
  if (a === b || side(a) === null || side(a) !== side(b)) return null;
  const pa = a.slice(2);
  const pb = b.slice(2);
  const ARM = ['shoulder', 'elbow', 'wrist'];
  const LEG = ['hip', 'knee', 'ankle'];
  if (ARM.includes(pa) && ARM.includes(pb)) return 'arms';
  if (LEG.includes(pa) && LEG.includes(pb)) return 'legs';
  return null;
}
