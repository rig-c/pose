import { afterEach, beforeEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = join(import.meta.dir, '..', 'cli.ts');
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cli-fixture-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', timeout: 5_000 });
  if (result.error) throw result.error;
  return result;
}

function usage(result: ReturnType<typeof run>, message: string) {
  expect(result.stderr).toContain(message);
  expect(result.status).toBe(2);
  expect(result.stdout).toBe('');
}

function pathRefusal(result: ReturnType<typeof run>, flag: string, path: string) {
  expect(result.stderr).toContain(`FAIL  ARG_PATH: ${flag} ${path}`);
  expect(result.stderr).toContain('1 problem(s) — nothing written');
  expect(result.status).toBe(1);
}

function writeCoco() {
  const frames = Array.from({ length: 8 }, (_, i) => ({
    t: i / 24,
    keypoints: Array.from({ length: 17 }, (_, joint) => [10 + joint, 20 + joint * 2, 1]),
  }));
  writeFileSync(join(dir, 'coco.json'), JSON.stringify({
    format: 'coco17-sequence/1', width: 100, height: 100, source: 'synthetic', frames,
  }));
}

const clean = ['clean', '--coco', '--pose', 'coco.json', '--out', 'clean.json'];
const retarget = ['retarget', '--rig', 'missing-rig', '--map', 'missing-map', '--pose', 'missing-pose', '--out', 'motion.json'];

test('a repeated switch refuses before clean can write', () => {
  writeCoco();
  usage(run(...clean, '--loop', '--loop'), '--loop is given twice');
  expect(existsSync(join(dir, 'clean.json'))).toBe(false);
});

test('one switch is accepted and writes the cleaned sequence', () => {
  writeCoco();
  const result = run(...clean, '--loop');
  expect(result.status, result.stderr).toBe(0);
  expect(readFileSync(join(dir, 'clean.json'), 'utf8')).toContain('"travel": "in-place"');
});

test.each([
  ['--pose', '--sequence', '--sequence'],
  ['--sequence', '--pose', '--pose'],
  ['--name', '--animation', '--animation'],
  ['--animation', '--name', '--name'],
])('an agreeing pair does not hide a repetition of %s / %s / %s', (first, second, third) => {
  usage(run('retarget', first, 'same', second, 'same', third, 'same'), `${third} is given twice`);
});

test('agreeing aliases are accepted and a conflicting pair names both', () => {
  usage(run('retarget', '--pose', 'same', '--sequence', 'same', '--name', 'dance', '--animation', 'dance'), '--rig is required');
  usage(run('retarget', '--sequence', 'alias', '--pose', 'own'), '--pose "own" and --sequence "alias" are both given and differ');
});

test.each([
  { args: ['convert', '--coco'], message: '--coco needs a value' },
  { args: ['convert', '--coco', '--out', 'pose.json'], message: '--coco needs a value' },
  { args: ['convert', '--coco', 'coco.json', '--out', ''], message: '--out needs a value' },
  { args: ['convert', '--coco', 'a', '--coco', 'a'], message: '--coco is given twice' },
  { args: ['convert', '--constructor'], message: 'unknown flag --constructor' },
  { args: ['retarget', '--__proto__'], message: 'unknown flag --__proto__' },
  { args: ['retarget', '--toString'], message: 'unknown flag --toString' },
  { args: ['clean', '--sequence', 'pose.json'], message: 'unknown flag --sequence' },
  { args: ['cloth', '--frames', 'frames', '--pose', 'pose.json', '--fps', '24', '--out', 'out.json'], message: '--fps is a --rig flag' },
])('bad invocation names the argument for $message', ({ args, message }) => {
  usage(run(...args), message);
});

test.each(['--legs', '--rest'])('%s retains a wide odd window and clips it to the non-looping sequence', (flag) => {
  writeCoco();
  const result = run(...clean, flag, '4294967297');
  expect(result.status, result.stderr).toBe(0);
  const sequence = JSON.parse(readFileSync(join(dir, 'clean.json'), 'utf8'));
  expect(sequence.cleaned.params[flag.slice(2)]).toBe(4294967297);
  expect(sequence.frames).toHaveLength(8);
});

test.each(['clean', 'pelvis'])('%s names a missing pose without a stack trace', (cmd) => {
  const keys = cmd === 'pelvis' ? ['--pelvis-keys', 'tilts.json'] : [];
  pathRefusal(run(cmd, '--pose', 'missing.json', '--out', 'out.json', ...keys), '--pose', 'missing.json');
  expect(existsSync(join(dir, 'out.json'))).toBe(false);
});

test.each(['NaN', '1e309', '-24', '0'])('extract --fps rejects %s', (value) => {
  usage(run('extract', '--model', 'model.json', '--map', 'map.json', '--animation', 'walk', '--fps', value, '--out', 'pose.json'), `--fps is "${value}"; it must be a positive finite frame rate`);
});

test.each([
  ['--min-score', ''],
  ['--min-score', ' '],
  ['--bend-tolerance', ' '],
  ['--switch-tolerance', ' '],
  ['--switch-min', ' '],
  ['--floor', ' '],
])('%s rejects blank numeric input %j', (flag, value) => {
  usage(run(...retarget, '--plant-feet', flag, value), flag);
});

test('negative floor, fractional seconds and a score above one reach input validation', () => {
  const result = run(...retarget, '--plant-feet', '--floor', '-0.5', '--switch-min', '.125', '--min-score', '1.25');
  expect(result.status, result.stderr).toBe(1);
  expect(result.stderr).toContain('FAIL  ARG_PATH:');
  expect(existsSync(join(dir, 'motion.json'))).toBe(false);
});

test.each(['missing.json', 'directory', 'dangling.json'])('convert names a bad --coco path %s', (path) => {
  mkdirSync(join(dir, 'directory'));
  symlinkSync('missing.json', join(dir, 'dangling.json'));
  pathRefusal(run('convert', '--coco', path, '--out', 'new/pose.json'), '--coco', path);
  expect(existsSync(join(dir, 'new'))).toBe(false);
});

test.each(['directory', 'to-directory', 'dangling'])('convert names a bad --out path %s', (path) => {
  writeCoco();
  mkdirSync(join(dir, 'directory'));
  symlinkSync('directory', join(dir, 'to-directory'));
  symlinkSync('missing/pose.json', join(dir, 'dangling'));
  pathRefusal(run('convert', '--coco', 'coco.json', '--out', path), '--out', path);
  expect(existsSync(join(dir, 'missing'))).toBe(false);
  expect(readFileSync(join(dir, 'coco.json'), 'utf8')).toContain('"format":"coco17-sequence/1"');
});

test('convert accepts an input symlink and a writable output symlink without changing sequence bytes', () => {
  writeFileSync(join(dir, 'coco.json'), '{"format":"coco17-sequence/1","width":2,"height":3,"source":"synthetic","frames":[{"t":0,"keypoints":null}]}');
  symlinkSync('coco.json', join(dir, 'input-link.json'));
  const direct = run('convert', '--coco', 'coco.json', '--out', 'new/pose.json');
  expect(direct.status, direct.stderr).toBe(0);
  expect(direct.stdout).toContain('made directory new');
  writeFileSync(join(dir, 'target.json'), '');
  symlinkSync('target.json', join(dir, 'output-link.json'));
  const linked = run('convert', '--coco', 'input-link.json', '--out', 'output-link.json');
  expect(linked.status, linked.stderr).toBe(0);
  const bytes = readFileSync(join(dir, 'new', 'pose.json'), 'utf8');
  expect(bytes).toBe(`{
  "spec": "rig-pose-sequence/1",
  "space": {
    "units": "picture-px",
    "origin": "top-left",
    "y": "down"
  },
  "width": 2,
  "height": 3,
  "source": "converted from COCO-17 (coco17-sequence/1): synthetic",
  "frames": [
    {
      "t": 0,
      "people": []
    }
  ]
}
`);
  expect(readFileSync(join(dir, 'target.json'), 'utf8')).toBe(bytes);
});

test('convert keeps the content refusal code and creates no output directories', () => {
  writeFileSync(join(dir, 'broken.json'), '{');
  const result = run('convert', '--coco', 'broken.json', '--out', 'new/pose.json');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('FAIL  COCO_JSON: broken.json');
  expect(existsSync(join(dir, 'new'))).toBe(false);
});

test.each(['direct', 'hard link', 'symlink'])('convert preserves --coco when --out aliases it via %s', (kind) => {
  writeCoco();
  const source = join(dir, 'coco.json');
  const before = readFileSync(source);
  const out = kind === 'direct' ? './coco.json' : 'alias.json';
  if (kind === 'hard link') linkSync(source, join(dir, out));
  if (kind === 'symlink') symlinkSync('coco.json', join(dir, out));
  const result = run('convert', '--coco', 'coco.json', '--out', out);
  expect(readFileSync(source).equals(before)).toBe(true);
  pathRefusal(result, '--out', out);
  expect(result.stderr).toContain('--coco coco.json');
});
