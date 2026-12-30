import { expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import { depthDoc, FIXTURES, trueJointOrder, type DepthFrame } from '../examples/walk/make-depth.ts';
import { limbJointDepths } from '../src/depth.ts';
import { type DrawOrderKey } from '../src/draworder.ts';
import { personTrack, readPoseSequence, type PoseSequence } from '../src/pose.ts';

export const ROOT = join(import.meta.dir, '..');
const CLI = join(ROOT, 'cli.ts');
export const WAVE = join(ROOT, 'examples', 'wave', 'rig', 'rig.json');
export const MAP = join(ROOT, 'examples', 'walk', 'map.json');
export const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
export const SLOW = 180_000;

export const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-draworder-'));
  made.push(d);
  return d;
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

/** The colours: the right leg red, the left blue, the torso green. */
const RED: [number, number, number, number] = [220, 60, 60, 255];
const RED_SHIN: [number, number, number, number] = [150, 30, 30, 255];
export const BLUE: [number, number, number, number] = [60, 100, 230, 255];
export const BLUE_SHIN: [number, number, number, number] = [30, 50, 150, 255];

interface RigOpts {
  /** The slot order (default: torso, the left leg, the right leg — the legs overlapping, the left drawn first). */
  order?: string[];
}
/** The walk's figure (examples/wave/rig) with a torso and four leg slots; returns the rig directory. */
export function writeRig(dir: string, o: RigOpts = {}): string {
  const rigDir = join(dir, 'rig');
  mkdirSync(join(rigDir, 'images'), { recursive: true });
  const img = (name: string, w: number, h: number, c: [number, number, number, number]) => {
    const p = new Plate(w, h);
    p.rect(0, 0, w, h, c);
    p.writePng(join(rigDir, 'images', `${name}.png`));
  };
  img('torso', 60, 160, [90, 160, 90, 255]);
  img('thigh_r', 24, 84, RED);
  img('shin_r', 24, 74, RED_SHIN);
  img('thigh_l', 24, 84, BLUE);
  img('shin_l', 24, 74, BLUE_SHIN);
  const rig = JSON.parse(readFileSync(WAVE, 'utf8')) as Record<string, unknown>;
  const slot: Record<string, Record<string, unknown>> = {
    torso: { name: 'torso', bone: 'chest', attachment: 'torso' },
    leg_l0: { name: 'leg_l0', bone: 'leg_l0', attachment: 'thigh_l' },
    leg_l1: { name: 'leg_l1', bone: 'leg_l1', attachment: 'shin_l' },
    leg_r0: { name: 'leg_r0', bone: 'leg_r0', attachment: 'thigh_r' },
    leg_r1: { name: 'leg_r1', bone: 'leg_r1', attachment: 'shin_r' },
  };
  const order = o.order ?? ['torso', 'leg_l0', 'leg_l1', 'leg_r0', 'leg_r1'];
  rig.images = 'images';
  rig.slots = order.map((n) => slot[n]!);
  rig.skins = {
    default: {
      torso: { torso: { image: 'torso.png', x: 0, y: 0 } },
      leg_r0: { thigh_r: { image: 'thigh_r.png', x: 40, y: 0, rotation: 90 } },
      leg_r1: { shin_r: { image: 'shin_r.png', x: 35, y: 0, rotation: 90 } },
      leg_l0: { thigh_l: { image: 'thigh_l.png', x: 40, y: 0, rotation: 90 } },
      leg_l1: { shin_l: { image: 'shin_l.png', x: 35, y: 0, rotation: 90 } },
    },
  };
  writeFileSync(join(rigDir, 'rig.json'), JSON.stringify(rig, null, 2));
  return rigDir;
}

/** A fixture through `rig-pose clean --loop --legs 1 --rest 1 --hold off [--depth gait]`. */
export function cleaned(frames: DepthFrame[], gait: 'walk' | 'run' | null, dir: string, name: string): string {
  const raw = join(dir, `${name}.json`);
  writeFileSync(raw, JSON.stringify(depthDoc(frames, 'examples/walk/make-depth.ts (test/draworder.test.ts)')));
  const path = join(dir, `${name}.clean.json`);
  const r = cli(['clean', '--pose', raw, '--out', path, '--loop', '--legs', '1', '--rest', '1', '--hold', 'off', ...(gait === null ? [] : ['--depth', gait])]);
  expect(r.status).toBe(0);
  return path;
}

interface Motion {
  animations: Record<string, { duration: number; tracks: unknown[]; drawOrder?: DrawOrderKey[] }>;
}
interface Report {
  frameTimes: number[];
  options: Record<string, unknown>;
  feet: { supports: Array<{ side: 'r' | 'l'; frames: [number, number] }>; changes: Array<{ frame: number; from: string | null; to: string }> };
  layers: Array<{ frame: number; depth: Record<string, number> }>;
  drawOrder?: { source: string; pairs: Array<{ a: string; b: string; limbs: string[]; keyed: boolean; tie: number | null; by?: string; why?: string; slots: { a: string[]; b: string[] } }>; keys: Array<DrawOrderKey & { frame: number }>; spans: Array<{ behind: string; front: string; frames: [number, number]; keyed: boolean }> };
}

/** The setup slot order with a key's offsets applied, as rig-c's parser rebuilds it (each key against the setup order). */
export function applyKey(setup: readonly string[], key: DrawOrderKey | undefined): string[] {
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
/** The render's frame rate (bar 4's `--fps 24`, the fixtures' rate). */
const RENDER_FPS = 24;
/**
 * The key in force on each frame, read the way the render reads it (rig-c/pose#325): the track time of frame `i`
 * is the running sum of `i` steps of 1/fps (rig-c's `render`, as spine's AnimationState), each key's time is held
 * as float32, and a key applies when its time ≤ the track time — no epsilon. A key written exactly on a frame
 * time is a tie this reading breaks the way the render does, so a late key shows here.
 */
function keyPerFrame<K extends DrawOrderKey>(keys: readonly K[], frames: number): Array<K | undefined> {
  let clock = 0;
  return Array.from({ length: frames }, (_, i) => {
    if (i > 0) clock += 1 / RENDER_FPS;
    return [...keys].reverse().find((k) => Math.fround(k.t) <= clock);
  });
}
/**
 * The motion's keys that do not first show on the frame the report gives them (`keyFrames`, one per key, in order)
 * under the render's reading: "frame f (t=…): shows on g".
 */
export function keysOffFrame(keys: readonly DrawOrderKey[], keyFrames: readonly number[], frames: number): string[] {
  const on = keyPerFrame(keys, frames);
  expect(keyFrames).toHaveLength(keys.length);
  return keys.flatMap((k, i) => {
    const first = on.indexOf(k);
    return first === keyFrames[i] ? [] : [`frame ${keyFrames[i]} (t=${k.t}): shows on ${first}`];
  });
}
/** Per frame, which leg the keyed order draws behind: 'r' when the right leg's slots are all before the left's. */
export function behindPerFrame(setup: readonly string[], keys: readonly DrawOrderKey[], times: readonly number[]): Array<'r' | 'l'> {
  const on = keyPerFrame(keys, times.length);
  return times.map((t, i) => {
    const key = on[i];
    const o = applyKey(setup, key);
    const r = ['leg_r0', 'leg_r1'].map((s) => o.indexOf(s));
    const l = ['leg_l0', 'leg_l1'].map((s) => o.indexOf(s));
    return Math.max(...r) < Math.min(...l) ? 'r' : Math.max(...l) < Math.min(...r) ? 'l' : (() => { throw new Error(`frame at ${t}: the legs interleave`); })();
  });
}

export interface Retargeted {
  ran: Ran;
  dir: string;
  motion: Motion;
  report: Report;
  seq: PoseSequence;
  out: string;
  build: string;
}
export function retargeted(name: 'run' | 'walk', flag: boolean, o: RigOpts & { dir?: string; sequence?: string } = {}): Retargeted {
  const dir = o.dir ?? tempDir();
  const rig = writeRig(dir, o);
  const sequence = o.sequence ?? cleaned(FIXTURES[name](), name, dir, name);
  const out = join(dir, `${name}.motion.json`);
  const report = join(dir, `${name}.report.json`);
  const build = join(dir, `${name}.build`);
  const ran = cli(['retarget', '--rig', rig, '--map', MAP, '--sequence', sequence, '--out', out, '--name', name, '--report', report, '--build', build, ...(flag ? ['--draw-order', 'depth'] : [])]);
  const ok = ran.status === 0;
  return { ran, dir, out, build, seq: readPoseSequence(readFileSync(sequence, 'utf8'), sequence), motion: ok ? (JSON.parse(readFileSync(out, 'utf8')) as Motion) : { animations: {} }, report: ok ? (JSON.parse(readFileSync(report, 'utf8')) as Report) : ({} as Report) };
}

export const SETUP = ['torso', 'leg_l0', 'leg_l1', 'leg_r0', 'leg_r1'];
/** The DRAWORDER lines and the run's knee tie on the fixtures (#336), as measured. */
export const RUN_LINE = 'DRAWORDER from depth by the knee (run; tie 24.96 px), 6 key(s) over 3 span(s) (leg_r behind leg_l 0–9, 20–29, 40–49)';
export const WALK_LINE = 'DRAWORDER from depth by the ankle (walk; tie 46.83 px), 5 key(s) over 3 span(s) (leg_r behind leg_l 0–2, 15–26, 39–47)';
export const RUN_TIE = 24.96;
/**
 * #336's reading: on every frame the generator lifts one leg (its swing; a run's flight frames lift both and are not
 * counted), whether the keyed order draws the lifted leg in front or behind. `want` is the owner's statement for the
 * gait. Returns the frames that miss, the count, and the per-frame table.
 */
export function liftedOrder(seq: PoseSequence, behind: Array<'r' | 'l'>, truth: DepthFrame[], want: 'front' | 'behind'): { misses: number[]; table: string[]; lifted: number } {
  const table = ['| frame | lifted | r thigh / shin | l thigh / shin | knee r / l (px) | ankle r / l (px) | keyed behind | generator knee | generator ankle |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  const misses: number[] = [];
  let lifted = 0;
  const track = personTrack(seq, undefined, 'fixture');
  seq.frames.forEach((f, i) => {
    const up = truth[i]!.lifted;
    const one = up.length === 1 ? up[0]! : null;
    if (one !== null) {
      lifted++;
      if ((behind[i] === one) !== (want === 'behind')) misses.push(i);
    }
    const d = f.depth!;
    const z = (s: 'r' | 'l') => limbJointDepths(track[i]!, d, `${s}_leg`)!;
    const t = (j: 'knee' | 'ankle') => ({ 1: 'r front', 0: 'tied', [-1]: 'l front' })[trueJointOrder(truth[i]!, j)];
    table.push(`| ${i} | ${up.join('') || '—'} | ${d.r_thigh!.sign} / ${d.r_shin?.sign ?? '—'} | ${d.l_thigh!.sign} / ${d.l_shin?.sign ?? '—'} | ${z('r').mid.toFixed(1)} / ${z('l').mid.toFixed(1)} | ${z('r').end?.toFixed(1) ?? '—'} / ${z('l').end?.toFixed(1) ?? '—'} | ${behind[i]}${one !== null && (behind[i] === one) !== (want === 'behind') ? ' ✗' : ''} | ${t('knee')} | ${t('ankle')} |`);
  });
  return { misses, table, lifted };
}
/** The frames the generator orders the legs at `joint`, on which the keyed order draws the other leg in front. */
export const againstGenerator = (truth: DepthFrame[], behind: Array<'r' | 'l'>, joint: 'knee' | 'ankle'): number[] =>
  truth.flatMap((f, i) => {
    const t = trueJointOrder(f, joint);
    return t !== 0 && behind[i] !== (t > 0 ? 'l' : 'r') ? [i] : [];
  });
