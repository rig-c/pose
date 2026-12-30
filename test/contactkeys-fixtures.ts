import { join } from 'node:path';
import { CONTACT_KEYS_SPEC, type ContactSide } from '../src/contacts.ts';
import { type Side } from '../src/legs.ts';

export const ROOT = join(import.meta.dir, '..');
export const CLI = join(ROOT, 'cli.ts');
export const SLOW = 60_000;
export type Pt = [number, number];

// --- the fixture: a slow drawn frontal walk -------------------------------------

export const FPS = 24;
const DRAWINGS = 8;
/** Each drawing is held this many frames: 8 drawings a stride over 38 frames, 1.58 s. */
export const HOLD = 4.75;
const CYCLES = 4;
export const N = Math.round(DRAWINGS * HOLD * CYCLES);
const FLOOR_Y = 553;
const HIP_Y = 403;
const X: Record<Side, number> = { r: 185, l: 215 };
/** Each foot's depth from front to back as the picture draws it, px. */
const DEPTH: Record<Side, number> = { r: 17, l: 23 };
const LANDS: Record<Side, number> = { r: 0, l: 4 };
const LIFT = [3, 2];
/** The first drawing the key sheet keys: frames before it are outside the keys. */
export const FIRST_KEYED = 2;

const phaseOf = (s: Side, k: number): number => (((k - LANDS[s]) % DRAWINGS) + DRAWINGS) % DRAWINGS;
const downOn = (s: Side, k: number): boolean => phaseOf(s, k) <= 5;
/** One drawing's ankle: down 6 drawings sliding back, 2 in the air swinging forward, lifted; the nearer foot lower. */
function drawn(s: Side, k: number): Pt {
  const j = phaseOf(s, k);
  const z = j <= 5 ? j / 5 : (DRAWINGS - j) / 3;
  const lift = j === 6 ? LIFT[0]! : j === 7 ? LIFT[1]! : 0;
  return [X[s], FLOOR_Y - DEPTH[s] * z - lift];
}
const drawingOf = (i: number): number => Math.floor(i / HOLD + 1e-9);
/** A drawing's contact: the foot down, or both. */
const contactOf = (d: number): ContactSide => (downOn('r', d) && downOn('l', d) ? 'both' : downOn('r', d) ? 'r' : 'l');

export function slowWalk(): { ankle: Record<Side, Pt[]>; hip: Record<Side, Pt[]> } {
  const ankle = { r: [] as Pt[], l: [] as Pt[] };
  const hip = { r: [] as Pt[], l: [] as Pt[] };
  for (let i = 0; i < N; i++) {
    for (const s of ['r', 'l'] as const) {
      ankle[s].push(drawn(s, drawingOf(i)));
      hip[s].push([X[s], HIP_Y]);
    }
  }
  return { ankle, hip };
}

/** The key sheet: one key where the contact changes, on the drawing's own (fractional) frame, from drawing FIRST_KEYED on. */
export function keySheet(): Array<{ frame: number; side: ContactSide }> {
  const keys: Array<{ frame: number; side: ContactSide }> = [];
  for (let d = FIRST_KEYED; d * HOLD <= N - 1; d++) {
    const side = contactOf(d);
    if (keys[keys.length - 1]?.side !== side) keys.push({ frame: Math.round(d * HOLD * 100) / 100, side });
  }
  return keys;
}
export const keysText = (keys: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ spec: CONTACT_KEYS_SPEC, keys, ...extra });

export const times = Array.from({ length: N }, (_, i) => i / FPS);
export const secondsOf = (x: [number, number]) => (x[1] - x[0] + 1) / FPS;
