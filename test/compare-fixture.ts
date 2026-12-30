/**
 * `rig-pose compare` (rig-c/pose#38): the control (a sequence against itself
 * finds nothing in any unit) beside a planted difference per unit and measure
 * that must be found — and one under each bar that must not — the finding rule's
 * 0.15 s edge, the fix classes, the refusals by name, and the sheet.
 *
 * The sequences are synthetic: a front-facing figure at 24 fps whose hips and
 * shoulders bob (so the body unit has a bounce to lose), with each difference
 * planted on the render side only.
 */
import { compare, type CompareInput, type Comparison, type Side } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
import { personTrack, readPoseSequence } from '../src/pose.ts';

export const FPS = 24;
export type Pt = [number, number];

// --- the synthetic figure ----------------------------------------------------

/** Hip width 80 px; the hips bob ±10 px and the shoulders ±6 px at 1.5 Hz (the torso's length changes by 4 px). */
export function figure(i: number, bounce: boolean): Record<string, Pt> {
  const t = i / FPS;
  const hip = bounce ? 10 * Math.sin(2 * Math.PI * 1.5 * t) : 0;
  const sh = bounce ? 6 * Math.sin(2 * Math.PI * 1.5 * t) : 0;
  return {
    nose: [540, 355 + sh], neck: [540, 420 + sh],
    r_eye: [525, 340 + sh], l_eye: [555, 340 + sh], r_ear: [510, 345 + sh], l_ear: [570, 345 + sh],
    r_shoulder: [480, 420 + sh], r_elbow: [460, 520 + sh], r_wrist: [450, 620 + sh],
    l_shoulder: [600, 420 + sh], l_elbow: [620, 520 + sh], l_wrist: [630, 620 + sh],
    r_hip: [500, 700 + hip], r_knee: [500, 850], r_ankle: [500, 1000],
    l_hip: [580, 700 + hip], l_knee: [580, 850], l_ankle: [580, 1000],
  };
}

export type Edit = (i: number, p: Record<string, Pt>, score: Record<string, number>) => void;

export interface SeqDoc {
  spec: string;
  space: unknown;
  width: number;
  height: number;
  source: string;
  frames: Array<{ t: number; people: Array<{ id: string; joints: Record<string, { state: string; at?: Pt; score?: number }> }> }>;
}

export function makeSeq(n: number, edit?: Edit, bounce = true, dt = 0): SeqDoc {
  const frames = Array.from({ length: n }, (_, i) => {
    const p = figure(i, bounce);
    const score: Record<string, number> = Object.fromEntries(Object.keys(p).map((k) => [k, 0.9]));
    edit?.(i, p, score);
    const joints = Object.fromEntries(Object.entries(p).map(([k, at]) => [k, { state: 'observed', at, score: score[k]! }]));
    return { t: Math.round((i / FPS) * 1e5) / 1e5 + (i === n - 1 ? dt : 0), people: [{ id: 'a', joints }] };
  });
  return { spec: 'rig-pose-sequence/1', space: { units: 'picture-px', origin: 'top-left', y: 'down' }, width: 1080, height: 1920, source: 'synthetic', frames };
}

function sideOf(doc: SeqDoc, where: string): Side {
  const s = readPoseSequence(JSON.stringify(doc), where);
  return { where, times: s.frames.map((f) => f.t), frames: personTrack(s, undefined, where) };
}

export const MAP = {
  spec: 'rig-pose-map/1',
  chains: [
    { name: 'trunk', bones: ['chest'], joints: ['mid_hip', 'mid_shoulder'], aim: ['neck'] },
    { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
    { name: 'arm_r', bones: ['sleeve_r0', 'sleeve_r1'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'], bend: 'free' },
    { name: 'arm_l', bones: ['sleeve_l0', 'sleeve_l1'], joints: ['l_shoulder', 'l_elbow', 'l_wrist'], bend: 'free' },
    { name: 'leg_r', bones: ['leg_r0', 'leg_r1'], joints: ['r_hip', 'r_knee', 'r_ankle'] },
    { name: 'leg_l', bones: ['leg_l0', 'leg_l1'], joints: ['l_hip', 'l_knee', 'l_ankle'] },
  ],
};
const map = () => readMap(JSON.stringify(MAP), 'map.json');

export function run(render: SeqDoc, opts: Partial<Omit<CompareInput, 'reference' | 'render' | 'map'>> = {}, reference: SeqDoc = makeSeq(48)): Comparison {
  return compare({
    reference: sideOf(reference, 'ref.json'),
    render: sideOf(render, 'ren.json'),
    map: map(),
    spans: opts.spans ?? null,
    retargetScale: opts.retargetScale ?? null,
    hands: opts.hands ?? null,
    cloth: opts.cloth ?? null,
  });
}

/** Turn point `p` about `c` by `deg` degrees in the picture. */
export function turn(p: Pt, c: Pt, deg: number): Pt {
  const r = (deg * Math.PI) / 180;
  const dx = p[0] - c[0];
  const dy = p[1] - c[1];
  return [c[0] + dx * Math.cos(r) - dy * Math.sin(r), c[1] + dx * Math.sin(r) + dy * Math.cos(r)];
}

/** The right forearm turned `deg` about the elbow on frames [from, from + count). */
export const forearm = (deg: number, from: number, count: number): Edit => (i, p) => {
  if (i >= from && i < from + count) p.r_wrist = turn(p.r_wrist!, p.r_elbow!, deg);
};
