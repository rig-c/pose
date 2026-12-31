import { expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const CLI = join(ROOT, 'cli.ts');
const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
const SLOW = 120_000;
const RIG = 'examples/wave/rig';
const MAP = 'examples/wave/map.json';
const POSE = 'examples/wave/pose.json';

interface Ran {
  status: number;
  stdout: string;
  stderr: string;
}
function cli(args: string[], cliPath = CLI): Ran {
  const r = spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
const tempDir = (): string => mkdtempSync(join(tmpdir(), 'rig-pose-238-'));
const linesOf = (text: string): string[] => text.split('\n').filter((l) => l !== '');
const tagged = (r: Ran, tag: string): string[] => linesOf(r.stdout).map((l) => l.trim()).filter((l) => l.startsWith(`${tag} `));
const fails = (r: Ran): string[] => linesOf(r.stderr).filter((l) => l.startsWith('FAIL  '));
const longest = (text: string): number => Math.max(...linesOf(text).map((l) => l.length));

/** The wave re-cleaned at today's defaults (the hold on), into a temp dir. */
function heldPose(dir: string): string {
  const out = join(dir, 'wave.held.json');
  const r = cli(['clean', '--pose', POSE, '--out', out]);
  expect(r.status).toBe(0);
  return out;
}
/** The wave's map with the legs' "bend": "free" dropped: the knees read their side off the rest (±3°) and bend the other way on every frame. */
function legsOnRest(dir: string): string {
  const map = JSON.parse(readFileSync(join(ROOT, MAP), 'utf8')) as { chains: Array<Record<string, unknown>> };
  for (const c of map.chains) if (String(c.name).startsWith('leg_')) delete c.bend;
  const out = join(dir, 'map.legs-on-rest.json');
  writeFileSync(out, JSON.stringify(map));
  return out;
}
/** The wave's rig with leg_r's knee straight at rest, so a map that does not state its side is refused (MAP_BEND_SIDE). */
function straightKnee(dir: string): string {
  const rig = JSON.parse(readFileSync(join(ROOT, RIG, 'rig.json'), 'utf8')) as { bones: Array<Record<string, unknown>> };
  for (const b of rig.bones) if (b.name === 'leg_r1') b.rotation = 0;
  const d = join(dir, 'straight-rig');
  mkdirSync(d);
  writeFileSync(join(d, 'rig.json'), JSON.stringify(rig));
  return d;
}
const run = (dir: string, o: { rig?: string; map?: string; pose?: string; extra?: string[] } = {}, cliPath = CLI): Ran =>
  cli(['retarget', '--rig', o.rig ?? RIG, '--map', o.map ?? MAP, '--pose', o.pose ?? POSE, '--out', join(dir, 'out.motion.json'), ...(o.extra ?? [])], cliPath);

export { ROOT, CLI, MUTANTS, SLOW, tempDir, linesOf, tagged, fails, longest, heldPose, legsOnRest, straightKnee, run };
