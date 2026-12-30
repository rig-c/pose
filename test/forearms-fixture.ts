/**
 * rig-c/pose#346: `--draw-order depth` also keys each forearm against the trunk, from @rig-c/parts' `layout.json`
 * companion (`rig-parts-layout/1`, parts#647) and the map's explicit `layout` binding (`src/layout.ts`).
 *
 * The fixtures are #281's (examples/walk/make-depth.ts): the run and the walk in place, seen by the front camera, and
 * the same 3D motion seen by a camera turned 40° toward the figure's right (rig-c/pose#358's angle), rebuilt here
 * from the front camera's joints (x − 200, 400 − y) and true depths (Z). The rig is the walk's figure
 * (examples/wave/rig) with a torso cut in two halves, an arm on each, and the legs: each forearm drawn immediately
 * behind its torso half at setup — what parts writes for `"layout": { "parts": ["forearm_r"], "before": { "part":
 * "torso_r" } }`. (One torso slot cannot be the target of both forearms: parts refuses two placements sharing a slot,
 * RIG_LAYOUT_CONFLICT.)
 *
 * The truth: a forearm is in front of the trunk when its true forward depth (Z, the mean of its elbow's and wrist's)
 * is above the trunk's plane, Z = 0 — the same in every view, since the cameras are orthographic.
 *
 * The bars: (1) on the frontal run with a layout, both forearms are drawn in front of their torso half on every
 * frame their depth says so (N/N), the setup order elsewhere, and the legs as without a layout; (2) a walk on which
 * no forearm passes the tie writes the same motion with and without a layout; (3) without the flag the output is
 * byte-identical with and without a layout and a binding; (4) refusals by name: no binding, a stale SHA, a binding
 * with no layout, an unsupported source, a slot not on the source's bone, a block not adjacent; (5) the reader reads
 * a real `rig-parts-layout/1` written by parts 1.56.0 (test/fixtures/parts-layout, its public limb fixture) and
 * refuses it against other rig bytes; (6) a mutant without the forearm writer keys no forearm.
 */
import { expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import { depthCycle, depthDoc, TIE, type DepthFrame } from '../examples/walk/make-depth.ts';
import { segmentDepth } from '../src/depth.ts';
import { type DrawOrderKey } from '../src/draworder.ts';
import { personTrack, readPoseSequence, type PoseSequence } from '../src/pose.ts';

export const ROOT = join(import.meta.dir, '..');
const CLI = join(ROOT, 'cli.ts');
export const WAVE = join(ROOT, 'examples', 'wave', 'rig', 'rig.json');
export const MAP = join(ROOT, 'examples', 'walk', 'map.json');
export const PRODUCER = join(import.meta.dir, 'fixtures', 'parts-layout');
export const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
export const SLOW = 240_000;
const RAD = Math.PI / 180;
const TURN = 40;

const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-forearms-'));
  made.push(d);
  return d;
}
export function cleanForearms(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

interface Ran {
  status: number;
  stdout: string;
  stderr: string;
}
export function cli(args: string[]): Ran {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
export const linesOf = (r: Ran, tag: string): string[] => r.stdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(tag));
export const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');

/** Setup: the upper arms, each forearm immediately behind its torso half, then the legs (the left drawn first). */
export const SETUP = ['arm_r0', 'arm_l0', 'arm_r1', 'torso_r', 'arm_l1', 'torso_l', 'leg_l0', 'leg_l1', 'leg_r0', 'leg_r1'];
const PLACEMENTS = [
  { limb: 'arm_r', parts: ['forearm_r'], before: { part: 'torso_r' }, slots: ['arm_r1'], target_slots: ['torso_r'] },
  { limb: 'arm_l', parts: ['forearm_l'], before: { part: 'torso_l' }, slots: ['arm_l1'], target_slots: ['torso_l'] },
];
export const BINDINGS = [
  { limb: 'arm_r', parts: ['forearm_r'], depth: 'r_forearm', against: 'trunk' },
  { limb: 'arm_l', parts: ['forearm_l'], depth: 'l_forearm', against: 'trunk' },
];

interface RigOpts {
  order?: string[];
  /** Write layout.json beside rig.json (default true); `placements` overrides its placements. */
  layout?: boolean;
  placements?: unknown[];
}
/** The figure with the torso halves, the arms and the legs; returns the rig directory. */
export function writeRig(dir: string, o: RigOpts = {}): string {
  const rigDir = join(dir, 'rig');
  mkdirSync(join(rigDir, 'images'), { recursive: true });
  const img = (name: string, w: number, h: number, c: [number, number, number, number]) => {
    const p = new Plate(w, h);
    p.rect(0, 0, w, h, c);
    p.writePng(join(rigDir, 'images', `${name}.png`));
  };
  img('torso_r', 30, 160, [90, 160, 90, 255]);
  img('torso_l', 30, 160, [70, 140, 70, 255]);
  img('upper_r', 20, 70, [200, 120, 40, 255]);
  img('fore_r', 18, 60, [240, 200, 40, 255]);
  img('upper_l', 20, 70, [120, 40, 200, 255]);
  img('fore_l', 18, 60, [200, 40, 240, 255]);
  img('thigh_r', 24, 84, [220, 60, 60, 255]);
  img('shin_r', 24, 74, [150, 30, 30, 255]);
  img('thigh_l', 24, 84, [60, 100, 230, 255]);
  img('shin_l', 24, 74, [30, 50, 150, 255]);
  const rig = JSON.parse(readFileSync(WAVE, 'utf8')) as Record<string, unknown>;
  const bone: Record<string, string> = { torso_r: 'chest', torso_l: 'chest', arm_r0: 'sleeve_r0', arm_r1: 'sleeve_r1', arm_l0: 'sleeve_l0', arm_l1: 'sleeve_l1', leg_l0: 'leg_l0', leg_l1: 'leg_l1', leg_r0: 'leg_r0', leg_r1: 'leg_r1' };
  const att: Record<string, [string, Record<string, number>]> = {
    torso_r: ['torso_r', { x: -15, y: 0 }],
    torso_l: ['torso_l', { x: 15, y: 0 }],
    arm_r0: ['upper_r', { x: 35, y: 0, rotation: 90 }],
    arm_r1: ['fore_r', { x: 30, y: 0, rotation: 90 }],
    arm_l0: ['upper_l', { x: 35, y: 0, rotation: 90 }],
    arm_l1: ['fore_l', { x: 30, y: 0, rotation: 90 }],
    leg_r0: ['thigh_r', { x: 40, y: 0, rotation: 90 }],
    leg_r1: ['shin_r', { x: 35, y: 0, rotation: 90 }],
    leg_l0: ['thigh_l', { x: 40, y: 0, rotation: 90 }],
    leg_l1: ['shin_l', { x: 35, y: 0, rotation: 90 }],
  };
  const order = o.order ?? SETUP;
  rig.images = 'images';
  rig.slots = order.map((n) => ({ name: n, bone: bone[n]!, attachment: att[n]![0] }));
  rig.skins = { default: Object.fromEntries(order.map((n) => [n, { [att[n]![0]]: { image: `${att[n]![0]}.png`, ...att[n]![1] } }])) };
  const text = JSON.stringify(rig, null, 2);
  writeFileSync(join(rigDir, 'rig.json'), text);
  if (o.layout !== false) {
    const doc = { spec: 'rig-parts-layout/1', rig: { file: 'rig.json', sha256: createHash('sha256').update(text).digest('hex') }, setup_slots: order, placements: o.placements ?? PLACEMENTS };
    writeFileSync(join(rigDir, 'layout.json'), JSON.stringify(doc, null, 1));
  }
  return rigDir;
}
/** The walk's map, with `layout` bindings when given. */
export function writeMap(dir: string, bindings: unknown[] | null = BINDINGS): string {
  const map = JSON.parse(readFileSync(MAP, 'utf8')) as Record<string, unknown>;
  if (bindings !== null) map.layout = bindings;
  const path = join(dir, bindings === null ? 'plain.map.json' : 'layout.map.json');
  writeFileSync(path, JSON.stringify(map, null, 2));
  return path;
}

/** The front fixture's 3D motion seen by a camera in front of the figure swung `deg`° toward its right (#358's camera). */
function turned(frames: DepthFrame[], deg = TURN): DepthFrame[] {
  const [c, s] = [Math.cos(deg * RAD), Math.sin(deg * RAD)];
  return frames.map((f) => {
    const joints: Record<string, [number, number]> = {};
    const z: Record<string, number> = {};
    for (const [n, p] of Object.entries(f.joints)) {
      const [X, Y, Z] = [p[0] - 200, 400 - p[1], f.z[n]!];
      joints[n] = [200 + X * c + Z * s, 400 - Y];
      z[n] = Z * c - X * s;
    }
    return { ...f, joints, z };
  });
}
type Fixture = 'run' | 'walk' | 'run-turned' | 'walk-turned';
/** The fixture as drawn, and per frame each forearm's true forward depth Z (the mean of its elbow's and wrist's). */
export function fixture(name: Fixture): { frames: DepthFrame[]; Z: Array<Record<'r' | 'l', number>>; gait: 'run' | 'walk' } {
  const gait = name.startsWith('run') ? 'run' : 'walk';
  const front = depthCycle(gait, 'front', gait === 'run' ? 3 : 2);
  const Z = front.map((f) => ({ r: (f.z.r_elbow! + f.z.r_wrist!) / 2, l: (f.z.l_elbow! + f.z.l_wrist!) / 2 }));
  return { frames: name.endsWith('turned') ? turned(front) : front, Z, gait };
}
/** A fixture through `rig-pose clean --loop --legs 1 --rest 1 --hold off --depth <gait>`. */
export function cleaned(name: Fixture, dir: string): string {
  const f = fixture(name);
  const raw = join(dir, `${name}.json`);
  writeFileSync(raw, JSON.stringify(depthDoc(f.frames, `examples/walk/make-depth.ts (test/forearms.test.ts, ${name})`)));
  const path = join(dir, `${name}.clean.json`);
  const r = cli(['clean', '--pose', raw, '--out', path, '--loop', '--legs', '1', '--rest', '1', '--hold', 'off', '--depth', f.gait]);
  expect(r.status).toBe(0);
  return path;
}

interface Motion {
  animations: Record<string, { tracks: unknown[]; drawOrder?: DrawOrderKey[] }>;
}
interface GroupReport {
  limb: string;
  parts: string[];
  depth: string;
  setup: string;
  slots: string[];
  target: string[];
  keyed: boolean;
  tie: number | null;
  frames: { front: number; back: number; unread: number };
  front: Array<[number, number]>;
}
interface Report {
  frameTimes: number[];
  drawOrder?: { keys: Array<DrawOrderKey & { frame: number }>; groups?: GroupReport[]; layout?: { path: string; sha256: string }; pairs: unknown[] };
}
interface Retargeted {
  ran: Ran;
  dir: string;
  out: string;
  reportPath: string;
  motion: Motion;
  report: Report;
  seq: PoseSequence;
}
export function retargeted(name: Fixture, o: RigOpts & { dir?: string; sequence?: string; flag?: boolean; bindings?: unknown[] | null } = {}): Retargeted {
  const dir = o.dir ?? tempDir();
  mkdirSync(dir, { recursive: true });
  const rig = writeRig(dir, o);
  const map = writeMap(dir, o.bindings === undefined ? BINDINGS : o.bindings);
  const sequence = o.sequence ?? cleaned(name, dir);
  const out = join(dir, `${name}.motion.json`);
  const reportPath = join(dir, `${name}.report.json`);
  const ran = cli(['retarget', '--rig', rig, '--map', map, '--sequence', sequence, '--out', out, '--name', 'go', '--report', reportPath, ...(o.flag === false ? [] : ['--draw-order', 'depth'])]);
  const ok = ran.status === 0;
  return { ran, dir, out, reportPath, seq: readPoseSequence(readFileSync(sequence, 'utf8'), sequence), motion: ok ? (JSON.parse(readFileSync(out, 'utf8')) as Motion) : { animations: {} }, report: ok ? (JSON.parse(readFileSync(reportPath, 'utf8')) as Report) : ({} as Report) };
}

/** The setup order with a key's offsets applied, as rig-c rebuilds it (each key against the setup order). */
function applyKey(setup: readonly string[], key: DrawOrderKey | undefined): string[] {
  if (key?.offsets === undefined) return [...setup];
  const out: Array<string | undefined> = new Array(setup.length).fill(undefined);
  const moved = new Set<string>();
  for (const o of key.offsets) {
    out[setup.indexOf(o.slot) + o.offset] = o.slot;
    moved.add(o.slot);
  }
  const rest = setup.filter((s) => !moved.has(s));
  for (let i = 0; i < out.length; i++) if (out[i] === undefined) out[i] = rest.shift();
  return out as string[];
}
/** The key in force on each frame, read as the render reads it (24 fps running clock, float32 key times: rig-c/pose#325). */
export function keyPerFrame(keys: readonly DrawOrderKey[], frames: number): Array<DrawOrderKey | undefined> {
  let clock = 0;
  return Array.from({ length: frames }, (_, i) => {
    if (i > 0) clock += 1 / 24;
    return [...keys].reverse().find((k) => Math.fround(k.t) <= clock);
  });
}
/** Per frame, the drawn order. */
export const ordersOf = (keys: readonly DrawOrderKey[] | undefined, frames: number): string[][] => keyPerFrame(keys ?? [], frames).map((k) => applyKey(SETUP, k));
/** Per frame, whether each forearm is drawn after (in front of) its torso half. */
export const forearmFront = (orders: string[][], side: 'r' | 'l'): boolean[] => orders.map((o) => o.indexOf(`arm_${side}1`) > o.indexOf(`torso_${side}`));
/** Per frame, the legs' relative order (the slots of the legs only). */
export const legsOf = (orders: string[][]): string[] => orders.map((o) => o.filter((s) => s.startsWith('leg_')).join(' '));

/** The rule, read independently off the sequence: per frame, the forearm's depth (px, + toward the camera) and its tie. */
export function depthSays(seq: PoseSequence, side: 'r' | 'l'): { z: Array<number | null>; tie: number } {
  const track = personTrack(seq, undefined, 'fixture');
  const seg = `${side}_forearm` as const;
  const len = (i: number) => {
    const [a, b] = [track[i]![`${side}_elbow`]!.at!, track[i]![`${side}_wrist`]!.at!];
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  };
  const rests = seq.frames.flatMap((f, i) => (f.depth?.[seg] === undefined ? [] : [len(i) / f.depth[seg]!.ratio])).sort((x, y) => x - y);
  const m = rests.length >> 1;
  const rest = rests.length % 2 === 1 ? rests[m]! : (rests[m - 1]! + rests[m]!) / 2;
  const z = seq.frames.map((f, i) => (f.depth?.[seg] === undefined ? null : Math.round(segmentDepth(f.depth[seg]!, len(i)) * 100) / 100));
  return { z, tie: Math.round(TIE * rest * 100) / 100 };
}
export const front = (z: number | null, tie: number) => z !== null && z > 0 && z >= tie;

/**
 * The agreement with the generator's truth, as the legs' is read (#336: wherever the truth differs by the tie): of the
 * frames truly in front of the trunk by the tie (Z ≥ tie), how many are drawn in front; of those truly behind by it
 * (Z ≤ −tie), how many behind; and, past the tie's reach, every frame by the sign of Z alone (Z > 0, Z ≤ 0).
 */
export function agreement(name: Fixture, drawn: boolean[], side: 'r' | 'l', tie: number): Record<'pastFront' | 'pastBehind' | 'inFront' | 'behind', [number, number]> {
  const Z = fixture(name).Z.map((z) => z[side]);
  const count = (pick: (z: number) => boolean, want: boolean): [number, number] => {
    const fr = Z.flatMap((z, i) => (pick(z) ? [i] : []));
    return [fr.filter((i) => drawn[i] === want).length, fr.length];
  };
  return { pastFront: count((z) => z >= tie, true), pastBehind: count((z) => z <= -tie, false), inFront: count((z) => z > 0, true), behind: count((z) => z <= 0, false) };
}
