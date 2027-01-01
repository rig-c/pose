/**
 * The retarget, end to end through the CLI, held by a synthetic pose with known
 * angles and by mutants that must make that test red. Every check below has a
 * planted input that must make it fire beside a control that must not.
 *
 * Fixtures are written into a temp directory per test (under os.tmpdir()), and
 * mutants into node_modules/.cache/rig-pose-mutants/ so that `@rig-c/core/...` still
 * resolves by walking up. Both are removed after each test.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poseRawAnimation, poseRawSetup, readModel, type CompiledDocument, type RawBone } from '@rig-c/core/core';
import { type RigOpts, baseMap, writeRig } from './retarget-stick-fixture.ts';
import { BASE, BONE_ANGLE, type Motion, type Pt, SCALE, angleOf, cleanedDoc, poseDoc } from './retarget-pose-fixture.ts';

export { afterEach, describe, expect, test } from 'bun:test';
export { spawnSync } from 'node:child_process';
export { createHash } from 'node:crypto';
export { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
export { tmpdir } from 'node:os';
export { join } from 'node:path';
export { poseRawAnimation, poseRawSetup, readModel, type CompiledDocument, type RawBone } from '@rig-c/core/core';
export { Plate } from '@rig-c/core/plate';
export { capShortSteps, holdAcross, holdShort, isAcross, mergeRuns, shortLine, spreadFlips } from '../src/retarget.ts';
export { clampArt } from '../src/switch.ts';
export { clean } from '../src/clean.ts';
export { loopTrack, type RigcTrack } from '../src/idle.ts';
export { readPoseSequence, writePoseSequence } from '../src/pose.ts';
export { scaleSupport, type Feet, type LegScale } from '../src/legs.ts';
export { readMap, type Chain } from '../src/map.ts';
export { overFloor, projectSeams, readSeamPairs } from '../src/seams.ts';
export { writeReport, type RenderDomain, type ReportInputs } from '../src/report.ts';
export { walkCycle, walkDoc } from '../examples/walk/make-walk.ts';
export { firstFrames, keysOnFrameTimes, type MotionDoc } from './discrete.ts';
export {
  type BoneSpec, type ChainSpec, LIMBS, type RigOpts, baseChains, baseMap, stickBones, writeRig,
} from './retarget-stick-fixture.ts';
export {
  BASE, BONE_ANGLE, COCO17, type JointDoc, type JointsDoc, type Motion, POSE_TRUNK, type Pt, RAD,
  type ReadJoint, type ReadSeq, SCALE, SMOOTH, add, angleOf, cleanedDoc, cocoDoc, cocoName, dir, poseDoc, positions,
} from './retarget-pose-fixture.ts';

export const ROOT = join(import.meta.dir, '..');
export const CLI = join(ROOT, 'cli.ts');
export const RIGC = join(ROOT, 'node_modules', '@rig-c', 'core', 'bin', 'rigc.cjs');
export const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
export const DEG = 180 / Math.PI;
/** The independent check's tolerances: degrees, and world units. */
export const ANGLE_TOL = 0.01;
export const ORIGIN_TOL = 0.01;
export const SLOW = 60_000;

export const wrap = (d: number): number => {
  let x = d % 360;
  if (x > 180) x -= 360;
  if (x <= -180) x += 360;
  return x;
};

/** Project only the declared #209 additions; every legacy value stays exact. */
export function legacyReportRows(value: unknown, additions: readonly string[], turnTimes = false): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error('report rows must be an array');
  return value.map((row: unknown) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) throw new Error('report row must be an object');
    const projected = { ...row } as Record<string, unknown>;
    for (const key of additions) delete projected[key];
    if (turnTimes && 'turns' in projected) projected.turns = legacyReportRows(projected.turns, ['t']);
    return projected;
  });
}

// --- temp directories ------------------------------------------------------

export const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-test-'));
  made.push(d);
  return d;
}

// --- running the CLI -------------------------------------------------------

export interface Ran {
  status: number;
  stdout: string;
  stderr: string;
}
export function cli(args: string[], cliPath = CLI): Ran {
  const r = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

export interface Case {
  dir: string;
  rig: string;
  map: string;
  pose: string;
  out: string;
  build: string;
}
/** Write a rig, a map and a pose into a fresh temp dir. */
export function setup(o: { rig?: RigOpts; map?: Record<string, unknown>; pose?: Record<string, unknown> } = {}): Case {
  const dir = tempDir();
  const rig = writeRig(dir, o.rig);
  const map = join(dir, 'map.json');
  const pose = join(dir, 'pose.json');
  writeFileSync(map, JSON.stringify(o.map ?? baseMap(), null, 2));
  writeFileSync(pose, JSON.stringify(cleanedDoc(o.pose ?? poseDoc(BASE)), null, 2));
  return { dir, rig, map, pose, out: join(dir, 'motion.out.json'), build: join(dir, 'build') };
}
export function retarget(c: Case, extra: string[] = [], cliPath = CLI): Ran {
  return cli(['retarget', '--rig', c.rig, '--map', c.map, '--pose', c.pose, '--out', c.out, '--build', c.build, ...extra], cliPath);
}
export const fails = (r: Ran): string[] => r.stderr.split('\n').filter((l) => l.startsWith('FAIL  '));
export const linesOf = (r: Ran, tag: string): string[] => r.stdout.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(`${tag} `));
/** The STANCE lines past the #237 `unit` line, which every --stance run prints first. */
export const stanceRuns = (r: Ran): string[] => linesOf(r, 'STANCE').filter((l) => !l.startsWith('STANCE unit: '));

/**
 * The report's documented top level (#83): docs/REFERENCE.md's `--report` paragraph (the README's until
 * rig-c/pose#400), its names outside its parentheses, and the demand lists below it. `conditional` holds the demand lists the reference says are
 * present only when a set of the map declares `place` (#93).
 */
export const COND_PLACE = 'Present only when a set of the map declares `place`; a run without one writes no `byHip` key.';
export function documentedReport(): { para: string; all: string[]; conditional: string[] } {
  const readme = readFileSync(join(import.meta.dir, '..', 'docs', 'REFERENCE.md'), 'utf8');
  const para = readme.split('\n').find((l) => l.startsWith('`--report <file>` writes all of it as JSON (`rig-pose-report/1`)'))!;
  let depth = 0;
  const top: string[] = [];
  for (const m of para.matchAll(/[()]|`([^`]*)`/g)) {
    if (m[0] === '(') depth++;
    else if (m[0] === ')') depth--;
    else if (depth === 0 && /^[A-Za-z]+$/.test(m[1]!)) top.push(m[1]!);
  }
  const lines = readme.split('\n');
  const from = lines.indexOf('The demand lists:');
  if (from < 0) throw new Error('docs/REFERENCE.md has no "The demand lists:" line');
  const conditional: string[] = [];
  for (const l of lines.slice(from + 2)) {
    const d = /^- `([A-Za-z]+)[`:]/.exec(l);
    if (d === null) break;
    top.push(d[1]!);
    if (l.includes(COND_PLACE)) conditional.push(d[1]!);
  }
  return { para, all: [...new Set(top)].sort(), conditional };
}

// --- the independent check -------------------------------------------------

export function loadBuild(build: string): CompiledDocument {
  const path = join(build, 'skeleton.model.json');
  return readModel(readFileSync(path, 'utf8'), path);
}
export const byName = (bones: RawBone[]): Map<string, RawBone> => new Map(bones.map((b) => [b.name, b]));
/** A bone's world angle as the map aims it: chest at neck, every limb along its x axis. */
export function worldAngle(bones: Map<string, RawBone>, bone: string): number {
  const o = bones.get(bone)!;
  if (bone === 'chest') {
    const n = bones.get('neck')!;
    return Math.atan2(n.worldY - o.worldY, n.worldX - o.worldX) * DEG;
  }
  return Math.atan2(o.c, o.a) * DEG;
}

/**
 * Pose the gated build with rig-c's poser, independently of the package's own
 * landing check, and list every way it misses the known motion: each mapped
 * bone's world angle on every frame and halfway between frames (where a key
 * that was not unwrapped across ±180° interpolates the long way round), and the
 * hip's world origin against its known, scaled travel.
 */
export function misses(build: string, m: Motion, expected: (bone: string, i: number) => number = (b, i) => angleOf(m, b, i)): string[] {
  const out: string[] = [];
  if (!existsSync(join(build, 'skeleton.model.json'))) return [`no build at ${build}`];
  const doc = loadBuild(build);
  const setupHip = byName(poseRawSetup(doc).bones).get('hip')!;
  const half = Array.from({ length: 2 * (m.n - 1) }, () => m.dt / 2);
  const poses = poseRawAnimation(doc, 'dance', half);
  if (poses.length !== 2 * m.n - 1) return [`posed ${poses.length} frames, expected ${2 * m.n - 1}`];
  for (let k = 0; k < poses.length; k++) {
    const bones = byName(poses[k]!.bones);
    const i = k >> 1;
    for (const bone of Object.keys(BONE_ANGLE)) {
      const want = k % 2 === 0 ? expected(bone, i) : expected(bone, i) + wrap(expected(bone, i + 1) - expected(bone, i)) / 2;
      const got = worldAngle(bones, bone);
      const e = Math.abs(wrap(got - want));
      if (!(e <= ANGLE_TOL)) out.push(`${bone} ${k % 2 === 0 ? `frame ${i}` : `between frames ${i} and ${i + 1}`}: world ${got.toFixed(4)}° want ${want.toFixed(4)}° (|e| ${e.toFixed(4)}°)`);
    }
    if (k % 2 === 0) {
      const h = m.hip(i);
      const want: Pt = [setupHip.worldX + h[0] * SCALE, setupHip.worldY - h[1] * SCALE];
      const hip = bones.get('hip')!;
      const e = Math.hypot(hip.worldX - want[0], hip.worldY - want[1]);
      if (!(e <= ORIGIN_TOL)) out.push(`hip frame ${i}: origin (${hip.worldX.toFixed(3)}, ${hip.worldY.toFixed(3)}) want (${want[0].toFixed(3)}, ${want[1].toFixed(3)}) (|e| ${e.toFixed(4)})`);
    }
  }
  return out;
}

export interface MotionOut {
  animations: Record<string, { duration: number; tracks: Array<{ bone: string; property: string; keys: Array<{ t: number; v: number[] }> }> }>;
}
export const motionOf = (path: string): MotionOut => JSON.parse(readFileSync(path, 'utf8')) as MotionOut;

/** The card's test, against a given CLI: green only when the CLI wrote and the rig lands on every known angle. */
export function cardTest(cliPath = CLI, args: string[] = []): { ran: Ran; misses: string[]; c: Case } {
  const c = setup();
  const ran = retarget(c, args, cliPath);
  return { ran, misses: ran.status === 0 ? misses(c.build, BASE) : [], c };
}

// ===========================================================================

export interface Mutation {
  name: string;
  file: string;
  from: string;
  to: string;
  /** Extra retarget flags for this run. */
  args?: string[];
  /** The CLI writes (its own checks are blind to this mutant) and only the independent angle check is red. */
  onlyIndependent?: boolean;
}
export const MUTATIONS: Mutation[] = [
  {
    name: 'pictureAngle drops the y flip',
    file: 'src/retarget-geometry.ts',
    from: 'return screenToSpineDegrees(Math.atan2(to[1] - from[1], to[0] - from[0]) * DEG);',
    to: 'return Math.atan2(to[1] - from[1], to[0] - from[0]) * DEG;',
  },
  {
    // The package measures landing against its own targets, which this mutant
    // flipped; with the hinge check out of the way only the known angles see it.
    name: 'pictureAngle drops the y flip, under --bends clamp',
    file: 'src/retarget-geometry.ts',
    from: 'return screenToSpineDegrees(Math.atan2(to[1] - from[1], to[0] - from[0]) * DEG);',
    to: 'return Math.atan2(to[1] - from[1], to[0] - from[0]) * DEG;',
    args: ['--bends', 'clamp'],
    onlyIndependent: true,
  },
  {
    name: 'the key adds the parent\'s turn instead of subtracting it',
    file: 'src/retarget-keys.ts',
    from: 'const raw = turn(b, i) - (above === null ? 0 : turn(above, i));',
    to: 'const raw = turn(b, i) + (above === null ? 0 : turn(above, i));',
  },
  {
    name: 'the keys are not unwrapped across frames',
    file: 'src/retarget-keys.ts',
    from: 'const v = i === 0 ? wrap(raw) : prev + wrap(raw - prev);',
    to: 'const v = wrap(raw);',
  },
  {
    name: 'the landing check poses frame 0 as the setup pose',
    file: 'src/verify.ts',
    from: "const poses = poseRawAnimation(doc, animation, steps, {}, 'animation');",
    to: "const poses = poseRawAnimation(doc, animation, steps, {}, 'setup');",
  },
];

// ===========================================================================

/** Fitting each bone against its own dense keys, its parent's error ignored (the reducer's top-down rule removed). */
export const REDUCE_MUTANT = {
  from: 'const targets = b.dense.map((d, i) => [eAbove === null ? d : d - eAbove[i]!]);',
  to: 'const targets = b.dense.map((d) => [d]);',
};

/** Pose the gated build at the frame times and return the worst world error per mapped bone (degrees) and of the hip's origin (units), against the known motion. */
export function worstErrors(build: string, m: Motion): Map<string, number> {
  const doc = loadBuild(build);
  const setupHip = byName(poseRawSetup(doc).bones).get('hip')!;
  const poses = poseRawAnimation(doc, 'dance', Array.from({ length: m.n - 1 }, () => m.dt), {}, 'animation');
  const worst = new Map<string, number>();
  const note = (k: string, e: number) => worst.set(k, Math.max(worst.get(k) ?? 0, e));
  poses.forEach((p, i) => {
    const bones = byName(p.bones);
    for (const bone of Object.keys(BONE_ANGLE)) note(bone, Math.abs(wrap(worldAngle(bones, bone) - angleOf(m, bone, i))));
    const h = m.hip(i);
    const hip = bones.get('hip')!;
    note('hip', Math.hypot(hip.worldX - (setupHip.worldX + h[0] * SCALE), hip.worldY - (setupHip.worldY - h[1] * SCALE)));
  });
  return worst;
}
export const keysOf = (path: string, bone: string, property: string) => motionOf(path).animations.dance!.tracks.find((t) => t.bone === bone && t.property === property)!.keys as Array<{ t: number; v: number[]; curve?: number[] }>;
