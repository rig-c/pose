import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poseRawAnimation, readModel, type RawBone } from '@rig-c/core/core';
import { bandTilt, pelvisTilt, tiltedCycle, writePelvisFixture, type Variant } from '../examples/walk/make-pelvis.ts';

/**
 * rig-c/pose#288: the pelvis tilt read off the picture, carried by clean as its
 * own track and keyed onto the map's pelvis chain by retarget.
 *
 * The fixture is the walk with a drawn pelvis tilt (examples/walk/make-pelvis.ts):
 * line-art PNG frames drawn with rig-c's plate, written per test into a
 * temporary folder, beside hip keypoints that keep 0.15 of the drawn tilt — a
 * detector's damped hip line. The bars (the card): the retargeted pelvis, posed
 * by rig-c's poser, swings ≥ 0.5 of the drawn swing and correlates ≥ 0.7 with
 * the drawn line frame by frame; on the covered variant, read by the waistband,
 * ≥ 0.7 with the band's edge; on the masked variant the PELVIS line names the
 * hip line and the keys are the hip line's. The control — the same frames with
 * no track — must fail the first two, so the track is what carries the tilt.
 * rig-c/pose#293: the covered variant reduced to the 216-colour palette by an
 * ordered dither, and the same with the hip keypoints on the band's top edge —
 * the waistband reads ≥ 90% of frames on the same bars, and two mutants (no
 * window mean, no patch below the hips) read none.
 */
export const ROOT = join(import.meta.dir, '..');
export const CLI = join(ROOT, 'cli.ts');
export const RIG = join(ROOT, 'examples', 'wave', 'rig');
export const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
export const DEG = 180 / Math.PI;
export const SLOW = 120_000;
export const N = 24;
export const DT = 1 / 24;

export const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-pelvis-'));
  made.push(d);
  return d;
}
export interface Ran {
  status: number;
  stdout: string;
  stderr: string;
}
export function cli(args: string[], cliPath = CLI): Ran {
  const r = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
export const linesOf = (r: Ran, tag: string): string[] => r.stdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(tag));

/** The walk's map with a pelvis chain: the hip bone aimed thigh root to thigh root, keyed from r_hip → l_hip. */
export function pelvisMap(dir: string): string {
  const map = JSON.parse(readFileSync(join(ROOT, 'examples', 'walk', 'map.json'), 'utf8')) as { chains: unknown[] };
  map.chains.unshift({ name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] });
  const path = join(dir, 'map.json');
  writeFileSync(path, JSON.stringify(map, null, 2));
  return path;
}

export interface Pipeline {
  dir: string;
  read: Ran | null;
  clean: Ran;
  retarget: Ran;
  pelvisSeq: string | null;
  cleaned: string;
  motion: string;
  build: string;
}
/**
 * Draw a variant, read it (`mode`, or no `pelvis` step at all with null), clean it as the walk is
 * cleaned (loop, legs 5, rest 7, hold off) and retarget it onto the wave's rig with the pelvis chain.
 */
export function pipeline(variant: Variant, mode: 'silhouette' | 'waistband' | 'below-cover' | null, dir = tempDir(), cliPath = CLI, extra: string[] = []): Pipeline {
  const fx = writePelvisFixture(join(dir, 'fixture'), variant);
  const pelvisSeq = mode === null ? null : join(dir, 'pose.pelvis.json');
  const read = mode === null ? null : cli(['pelvis', '--pose', fx.pose, '--frames', fx.frames, '--mode', mode, '--out', pelvisSeq!, ...extra], cliPath);
  const cleaned = join(dir, 'pose.clean.json');
  const c = cli(['clean', '--pose', pelvisSeq ?? fx.pose, '--out', cleaned, '--loop', '--legs', '5', '--rest', '7', '--hold', 'off'], cliPath);
  const motion = join(dir, 'motion.json');
  const build = join(dir, 'build');
  const r = cli(['retarget', '--rig', RIG, '--map', pelvisMap(dir), '--sequence', cleaned, '--out', motion, '--name', 'walk', '--build', build, '--report', join(dir, 'report.json')], cliPath);
  return { dir, read, clean: c, retarget: r, pelvisSeq, cleaned, motion, build };
}

/** The posed rig's hip line on every frame — world degrees of leg_r0 → leg_l0, posed by rig-c's poser from the gated build. */
export function posedHipLine(build: string): number[] {
  const path = join(build, 'skeleton.model.json');
  const doc = readModel(readFileSync(path, 'utf8'), path);
  return poseRawAnimation(doc, 'walk', Array.from({ length: N - 1 }, () => DT)).map((p) => {
    const b = new Map<string, RawBone>(p.bones.map((x) => [x.name, x]));
    const r = b.get('leg_r0')!;
    const l = b.get('leg_l0')!;
    return Math.atan2(l.worldY - r.worldY, l.worldX - r.worldX) * DEG;
  });
}
export const pp = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
export function corr(a: number[], b: number[]): number {
  const ma = a.reduce((s, x) => s + x, 0) / a.length;
  const mb = b.reduce((s, x) => s + x, 0) / b.length;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  a.forEach((x, i) => {
    sab += (x - ma) * (b[i]! - mb);
    saa += (x - ma) ** 2;
    sbb += (b[i]! - mb) ** 2;
  });
  return sab / Math.sqrt(saa * sbb);
}
export const drawn = () => tiltedCycle().map((f) => pelvisTilt(f.phi));
export const band = () => tiltedCycle().map((f) => bandTilt(f.phi));
/** The bar's two figures against a drawn line: swing ratio (posed p-p ÷ drawn p-p) and Pearson r, signed. */
export function bars(build: string, truth: number[]): { ratio: number; r: number } {
  const posed = posedHipLine(build);
  return { ratio: pp(posed) / pp(truth), r: corr(posed, truth) };
}
