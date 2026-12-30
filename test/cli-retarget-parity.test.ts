import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Refusal } from '../src/problems.ts';
import { runRetarget, type RetargetArgs } from '../src/run.ts';

const root = join(import.meta.dir, '..');
const wave = join(root, 'examples', 'wave');
const mapText = readFileSync(join(wave, 'map.json'), 'utf8');
const poseText = readFileSync(join(wave, 'pose.json'), 'utf8');
const sequence = JSON.parse(poseText) as Record<string, unknown>;

interface Inputs {
  map?: string | null;
  pose?: string;
}

// Both calls read the same files. Each starts with its own empty output
// directory so even an unfinished build or an unexpected sidecar is visible.
function withInputs(inputs: Inputs, check: (cli: string, library: string, map: string, pose: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'pose-retarget-parity-'));
  try {
    const map = join(dir, 'map.json'), pose = join(dir, 'pose.json');
    if (inputs.map !== null) writeFileSync(map, inputs.map ?? mapText);
    writeFileSync(pose, inputs.pose ?? poseText);
    const cli = join(dir, 'cli'), library = join(dir, 'library');
    mkdirSync(cli);
    mkdirSync(library);
    check(cli, library, map, pose);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function paths(dir: string, map: string, pose: string) {
  return {
    rig: join(wave, 'rig'), map, pose, name: 'wave',
    out: join(dir, 'motion.json'), report: join(dir, 'report.json'),
    camera: join(dir, 'camera.json'), build: join(dir, 'build'),
  };
}

function runCli(a: ReturnType<typeof paths>) {
  return spawnSync(process.execPath, [
    join(root, 'cli.ts'), 'retarget', '--rig', a.rig, '--map', a.map, '--sequence', a.pose,
    '--animation', a.name, '--out', a.out, '--report', a.report, '--camera', a.camera, '--build', a.build,
  ], { cwd: root, encoding: 'utf8' });
}

function runLibrary(files: ReturnType<typeof paths>) {
  const args: RetargetArgs = {
    ...files, coco: false, profile: 'spine', minScore: 0.3, flip: 'off', short: 'off',
    bends: 'refuse', bendTolerance: 0, switchTolerance: 25, switchMin: 0.25, switchAt: 'first',
  };
  return runRetarget(args, () => {});
}

function refusalCodes(files: ReturnType<typeof paths>): string[] {
  try {
    runLibrary(files);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return error.problems.map(p => p.code);
  }
  throw new Error('runRetarget accepted the malformed input');
}

describe('#528 retarget CLI and runRetarget', () => {
  const cases: (Inputs & { title: string; codes: string[] })[] = [
    { title: 'missing map', map: null, codes: ['ARG_PATH'] },
    { title: 'unsupported sequence major', pose: JSON.stringify({ ...sequence, spec: 'rig-pose-sequence/2' }), codes: ['POSE_SPEC'] },
    // This is a JSON number that overflows to Infinity, not a malformed JSON token.
    { title: 'non-finite first frame time', pose: poseText.replace(/"t"\s*:\s*0,/, '"t":1e400,'), codes: ['POSE_TIME'] },
    { title: 'truncated map', map: '{"chains":', codes: ['MAP_JSON'] },
    { title: 'unknown joint', map: mapText.replace('"r_wrist"', '"r_thumb_tip"'), codes: ['MAP_JOINT_NAME'] },
    {
      title: 'invalid picture width and empty source',
      pose: JSON.stringify({ ...sequence, width: 0, source: '' }),
      codes: ['POSE_SIZE', 'POSE_SOURCE'],
    },
    {
      title: 'sequence without a cleaning record',
      pose: JSON.stringify({ ...sequence, cleaned: undefined }),
      codes: ['POSE_NOT_CLEANED'],
    },
    { title: 'bone absent from the gated rig', map: mapText.replace('"sleeve_r1"', '"absent_bone"'), codes: ['MAP_RESOLVES', 'MAP_BONE_EXISTS'] },
    {
      title: 'required wrist missing on every frame',
      pose: JSON.stringify(sequence, (key, value: unknown) => key === 'r_wrist' ? { state: 'missing' } : value),
      codes: ['POSE_POINT_NEVER_GOOD'],
    },
  ];

  for (const input of cases) test(input.title, () => {
    withInputs(input, (cli, library, map, pose) => {
      const result = runCli(paths(cli, map, pose));
      const libraryCodes = refusalCodes(paths(library, map, pose));
      expect(readdirSync(cli)).toEqual([]);
      expect(readdirSync(library)).toEqual([]);
      expect(result.status, result.stderr).toBe(1);
      const cliCodes = [...result.stderr.matchAll(/^FAIL\s+([A-Z0-9_]+):/gm)].map(m => m[1]);
      expect(cliCodes, result.stderr).toEqual(input.codes);
      expect(libraryCodes).toEqual(cliCodes);
      console.log(input.title, { cliCodes, libraryCodes, cliFiles: readdirSync(cli), libraryFiles: readdirSync(library) });
    });
  }, 60_000);

  test('the clean wave writes matching motion and complete sidecars through both paths', () => {
    withInputs({}, (cli, library, map, pose) => {
      const result = runCli(paths(cli, map, pose));
      expect(result.status, result.stderr).toBe(0);
      expect(runLibrary(paths(library, map, pose)).written).toBe(true);
      for (const dir of [cli, library]) {
        const files = paths(dir, map, pose);
        const motion = JSON.parse(readFileSync(files.out, 'utf8')) as { animations: { wave: { tracks: unknown[] } } };
        expect(motion.animations.wave.tracks.length).toBeGreaterThan(0);
        expect(JSON.parse(readFileSync(files.report, 'utf8'))).toMatchObject({ spec: 'rig-pose-report/1', animation: 'wave' });
        expect(JSON.parse(readFileSync(files.camera, 'utf8'))).toMatchObject({ spec: 'rig-pose-camera/1', animation: 'wave' });
        expect(JSON.parse(readFileSync(join(files.build, 'retarget.json'), 'utf8'))).toMatchObject({ spec: 'rig-pose-retarget/1' });
      }
      expect(readFileSync(join(cli, 'motion.json'))).toEqual(readFileSync(join(library, 'motion.json')));
    });
  }, 120_000);
});
