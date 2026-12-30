import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BODY18 } from '../src/joints.ts';
import { readPoseSequence, type PoseSequence } from '../src/pose.ts';

export const ROOT = join(import.meta.dir, '..');
export const CLI = join(ROOT, 'cli.ts');
export const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
export type Pt = [number, number];

const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-clean-'));
  made.push(d);
  return d;
}
interface Ran {
  status: number;
  stdout: string;
  stderr: string;
}
export function cli(args: string[], cliPath = CLI): Ran {
  const r = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', cwd: ROOT });
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
export const linesOf = (r: Ran, tag: string): string[] => r.stdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(`${tag} `));
export const fails = (r: Ran): string[] => r.stderr.split('\n').filter((l) => l.startsWith('FAIL  '));

// --- the synthetic figure ----------------------------------------------------------

/**
 * A standing figure that moves smoothly: every joint at a fixed offset from the
 * mid-hip plus its own slow sinusoid (a few px a frame at most), the neck 100 px
 * above the mid-hip, so the spike limit is 20 px. Nothing in it is a spike.
 */
const OFFSET: Record<string, Pt> = {
  nose: [0, -130], neck: [0, -100], r_shoulder: [-25, -100], r_elbow: [-35, -60], r_wrist: [-40, -20],
  l_shoulder: [25, -100], l_elbow: [35, -60], l_wrist: [40, -20], r_hip: [-15, 0], r_knee: [-18, 70],
  r_ankle: [-20, 140], l_hip: [15, 0], l_knee: [18, 70], l_ankle: [20, 140], r_eye: [-6, -135],
  l_eye: [6, -135], r_ear: [-12, -130], l_ear: [12, -130],
};
export type Wave = (k: number, i: number) => Pt;
export const SMOOTH: Wave = (k, i) => [6 * Math.sin(0.2 * i + k), 4 * Math.cos(0.15 * i + 0.5 * k)];

export interface JointDoc {
  state: string;
  at?: Pt;
  score?: number;
}
export function seqDoc(n: number, wave: Wave = SMOOTH, edit?: (i: number, j: Record<string, JointDoc>) => void): Record<string, unknown> {
  const frames = Array.from({ length: n }, (_, i) => {
    const joints: Record<string, JointDoc> = {};
    BODY18.forEach((name, k) => {
      const w = wave(k, i);
      joints[name] = { state: 'observed', at: [500 + OFFSET[name]![0] + w[0], 600 + OFFSET[name]![1] + w[1]], score: 0.9 };
    });
    // The trunk stays 100 px: the neck rides on the hips' midpoint.
    const r = joints.r_hip!.at!;
    const l = joints.l_hip!.at!;
    joints.neck!.at = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2 - 100];
    edit?.(i, joints);
    return { t: i / 30, people: [{ id: 'a', joints }] };
  });
  return { spec: 'rig-pose-sequence/1', space: { units: 'picture-px', origin: 'top-left', y: 'down' }, width: 1000, height: 1000, source: 'synthetic, test/clean.test.ts', frames };
}
export const seqOf = (doc: Record<string, unknown>): PoseSequence => readPoseSequence(JSON.stringify(doc), 'mem');
export const atOf = (s: PoseSequence, i: number, name: string): Pt | undefined => (s.frames[i]!.people[0]!.joints as Record<string, JointDoc>)[name]?.at;

/** The planted spikes: (frame, joint, push) — one a two-frame spike, which a 3-frame median cannot see. */
export const PLANTED: Array<[number, string, Pt]> = [
  [4, 'r_wrist', [60, -10]],
  [11, 'l_ankle', [0, 45]],
  [12, 'l_ankle', [0, 45]],
  [20, 'nose', [-30, 25]],
  [27, 'r_knee', [25, 0]],
];
export const plant = (i: number, j: Record<string, JointDoc>): void => {
  for (const [f, name, d] of PLANTED) if (f === i) j[name]!.at = [j[name]!.at![0] + d[0], j[name]!.at![1] + d[1]];
};

export function cleanup(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}
