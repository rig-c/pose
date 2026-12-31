import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clean } from '../src/clean.ts';
import { contactKeysOf, readContactKeys } from '../src/contacts.ts';
import { supportsOf, type Side } from '../src/legs.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { ROOT, CLI, SLOW, type Pt, FPS, HOLD, N, FIRST_KEYED, slowWalk, keySheet, keysText, secondsOf } from './contactkeys-fixtures.ts';

/** The slow walk's legs on the README walk's still upper body, knees on the hip → ankle line, `clean --loop --legs 1 --rest 1`ed. */
function slowPose(): string {
  const walk = JSON.parse(readFileSync(join(ROOT, 'examples', 'walk', 'pose.json'), 'utf8')) as { width: number; height: number; frames: Array<{ people: Array<{ joints: Record<string, unknown> }> }> };
  const body = walk.frames[0]!.people[0]!.joints;
  const { ankle, hip } = slowWalk();
  const frames = Array.from({ length: N }, (_, i) => {
    const joints: Record<string, unknown> = { ...body };
    for (const s of ['r', 'l'] as const) {
      const h = hip[s][i]!;
      const a = ankle[s][i]!;
      const u = 80 / 150;
      joints[`${s}_hip`] = { state: 'observed', at: h, score: 1 };
      joints[`${s}_knee`] = { state: 'observed', at: [h[0] + (a[0] - h[0]) * u, h[1] + (a[1] - h[1]) * u], score: 1 };
      joints[`${s}_ankle`] = { state: 'observed', at: a, score: 1 };
    }
    return { t: Math.round((i / FPS) * 1e6) / 1e6, people: [{ id: 'a', joints }] };
  });
  const doc = { spec: 'rig-pose-sequence/1', space: { units: 'picture-px', origin: 'top-left', y: 'down' }, width: walk.width, height: walk.height, source: 'test/contactkeys.test.ts: a synthetic slow drawn frontal walk, no picture', frames };
  const seq = readPoseSequence(JSON.stringify(doc), 'fixture');
  return writePoseSequence(clean(seq, { loop: true, legs: 1, rest: 1 }, undefined, 'fixture').seq);
}

describe('#303: the run — the report names the contact keys per span; without the flag nothing changes; refusals by name', () => {
  test('bar 3: one contact-keys support line and a stride line per span naming contact keys, none over 260 characters, and the report key; bar 4 control: the same run without the flag prints neither and writes no contactKeys key', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rig-pose-test-'));
    try {
      const pose = join(dir, 'pose.json');
      writeFileSync(pose, slowPose());
      const keys = join(dir, 'keys.json');
      writeFileSync(keys, keysText(keySheet(), { note: 'the slow walk\'s key sheet' }));
      const run = (out: string, extra: string[] = []) => spawnSync(process.execPath, [CLI, 'retarget', '--rig', join(ROOT, 'examples', 'wave', 'rig'), '--map', join(ROOT, 'examples', 'walk', 'map.json'), '--pose', pose, '--out', join(dir, `${out}.motion.json`), '--name', 'walk', '--plant-feet', ...extra], { encoding: 'utf8', cwd: ROOT });
      const feetOf = (out: string) => out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('FEET '));
      const r = run('keyed', ['--contact-keys', keys]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const feet = feetOf(r.stdout);
      const support = feet.filter((l) => l.startsWith('FEET   support: contact keys'));
      const strides = feet.filter((l) => l.startsWith('FEET   stride '));
      console.log(`  #303 run:\n    ${[...feet.filter((l) => l.startsWith('FEET   supports:')), ...support, ...strides.slice(0, 3)].join('\n    ')}`);
      expect(support).toHaveLength(1);
      expect(support[0]).toContain(`cover frames ${Math.ceil(FIRST_KEYED * HOLD)}–${N - 1} of ${N}, each holding until the next one`);
      expect(support[0]).toContain(`frames 0–${Math.ceil(FIRST_KEYED * HOLD) - 1}, before the first key, keep it`);
      expect(strides.length).toBeGreaterThan(2);
      // Every span after the first key's frame is decided by the keys alone.
      for (const l of strides) {
        const from = Number(/^FEET {3}stride [rl] (\d+)/.exec(l)![1]);
        if (from >= Math.ceil(FIRST_KEYED * HOLD)) expect(l).toMatch(/: of \d+ frame\(s\), decided by contact keys \d+; /);
      }
      expect(Math.max(...[...support, ...strides].map((l) => `  ${l}`.length))).toBeLessThanOrEqual(260);
      const report = JSON.parse(readFileSync(join(dir, 'keyed.motion.report.json'), 'utf8')) as Record<string, unknown> & { contactKeys: { path: string; keys: number; from: number }; options: Record<string, unknown> };
      expect(report.contactKeys.path).toBe(keys);
      expect(report.contactKeys.keys).toBe(keySheet().length);
      expect(report.contactKeys.from).toBe(Math.ceil(FIRST_KEYED * HOLD));
      expect(report.options.contactKeys).toBe(keys);
      // Control: no flag — no contact-keys line, no contactKeys key, no option.
      const p = run('plain');
      expect(p.status).toBe(0);
      expect(feetOf(p.stdout).filter((l) => l.includes('contact keys'))).toEqual([]);
      const plain = JSON.parse(readFileSync(join(dir, 'plain.motion.report.json'), 'utf8')) as Record<string, unknown> & { options: Record<string, unknown> };
      expect('contactKeys' in plain).toBe(false);
      expect('contactKeys' in plain.options).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, SLOW);

  test('bar 5 through the command: a bad keys file is refused by name with exit 1 and nothing written; a map whose legs are not read refuses the keys by name', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rig-pose-test-'));
    try {
      const pose = join(dir, 'pose.json');
      writeFileSync(pose, slowPose());
      const bad = join(dir, 'bad.json');
      writeFileSync(bad, keysText([{ frame: 2.5, side: 'both' }, { frame: 1, side: 'l' }, { frame: N + 0.5, side: 'none' }, { frame: 200.5, side: 'down' }]));
      const out = join(dir, 'bad.motion.json');
      const r = spawnSync(process.execPath, [CLI, 'retarget', '--rig', join(ROOT, 'examples', 'wave', 'rig'), '--map', join(ROOT, 'examples', 'walk', 'map.json'), '--pose', pose, '--out', out, '--name', 'walk', '--contact-keys', bad], { encoding: 'utf8', cwd: ROOT });
      const fails = r.stderr.split('\n').filter((l) => l.startsWith('FAIL'));
      console.log(`  #303 refused (exit ${r.status}):\n    ${fails.join('\n    ')}`);
      expect(r.status).toBe(1);
      expect(fails).toEqual([
        `FAIL  CONTACT_KEYS: ${bad} keys[1] "frame" is 1, not after the key before it (2.5); frames strictly increase`,
        `FAIL  CONTACT_KEYS: ${bad} keys[2] "frame" is number ${N + 0.5}; it must be a frame of the sequence in [0, ${N - 1}] (fractional allowed)`,
        `FAIL  CONTACT_KEYS: ${bad} keys[3] "frame" is number 200.5; it must be a frame of the sequence in [0, ${N - 1}] (fractional allowed)`,
        `FAIL  CONTACT_KEYS: ${bad} keys[3] "side" is the string "down"; it must be one of l, r, both, none (the foot down, both feet, or flight)`,
      ]);
      expect(existsSync(out)).toBe(false);
      const missing = spawnSync(process.execPath, [CLI, 'retarget', '--rig', join(ROOT, 'examples', 'wave', 'rig'), '--map', join(ROOT, 'examples', 'walk', 'map.json'), '--pose', pose, '--out', out, '--name', 'walk', '--contact-keys', join(dir, 'none.json')], { encoding: 'utf8', cwd: ROOT });
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain(`ARG_PATH: --contact-keys ${join(dir, 'none.json')} does not exist`);
      // A map with no leg chains (the wave map, its legs taken out): no support is read, so keys for it are refused rather than ignored.
      const waveMap = JSON.parse(readFileSync(join(ROOT, 'examples', 'wave', 'map.json'), 'utf8')) as { chains: Array<{ joints: string[] }> };
      waveMap.chains = waveMap.chains.filter((c) => !c.joints.includes('r_hip') && !c.joints.includes('l_hip'));
      const armsMap = join(dir, 'arms.map.json');
      writeFileSync(armsMap, JSON.stringify(waveMap));
      const good = join(dir, 'good.json');
      writeFileSync(good, keysText([{ frame: 0, side: 'both' }]));
      const wavePose = join(ROOT, 'examples', 'wave', 'pose.json');
      const frames = (JSON.parse(readFileSync(wavePose, 'utf8')) as { frames: unknown[] }).frames.length;
      expect(frames).toBeGreaterThan(0);
      const noLegs = spawnSync(process.execPath, [CLI, 'retarget', '--rig', join(ROOT, 'examples', 'wave', 'rig'), '--map', armsMap, '--pose', wavePose, '--out', join(dir, 'wave.motion.json'), '--name', 'wavekeys', '--contact-keys', good], { encoding: 'utf8', cwd: ROOT });
      const noLegsFails = noLegs.stderr.split('\n').filter((l) => l.startsWith('FAIL'));
      console.log(`  #303 no legs (exit ${noLegs.status}):\n    ${noLegsFails.join('\n    ')}`);
      expect(noLegs.status).toBe(1);
      expect(noLegsFails.some((l) => l.startsWith('FAIL  CONTACT_KEYS: --contact-keys '))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, SLOW);
});

// --- a detected step that runs into the keys ---------------------------------------

/** The README walk's ankles and hips (examples/walk), read as a sequence not declared in place: ankle height releases r on a step from frame 14 to the end. */
function walkSeries(): { ankle: Record<Side, Pt[]>; hip: Record<Side, Pt[]>; t: number[] } {
  const doc = JSON.parse(readFileSync(join(ROOT, 'examples', 'walk', 'pose.json'), 'utf8')) as { frames: Array<{ t: number; people: Array<{ joints: Record<string, { at: Pt }> }> }> };
  const series = (j: string) => doc.frames.map((f) => f.people[0]!.joints[j]!.at);
  return { ankle: { r: series('r_ankle'), l: series('l_ankle') }, hip: { r: series('r_hip'), l: series('l_hip') }, t: doc.frames.map((f) => f.t) };
}

describe('#303: a step that begins before the first key is cut at the frame before it (rig-c/pose#338 review)', () => {
  const STEP_KEY = 18;
  test('feet.steps: the step r 14–23 read without keys is r 14–17 with a key at 18, its re-plant not read inside the keys', () => {
    const { ankle, hip, t } = walkSeries();
    const plain = supportsOf(ankle, hip, t, secondsOf, false, true);
    expect(plain.steps.map((x) => ({ side: x.side, frames: x.frames }))).toEqual([{ side: 'r', frames: [14, 23] }]);
    const feet = contactKeysOf(plain, readContactKeys(keysText([{ frame: STEP_KEY, side: 'l' }]), 'keys.json', t.length));
    console.log(`  #303 step across the first key: without keys ${JSON.stringify(plain.steps)}; with a key at ${STEP_KEY} ${JSON.stringify(feet.steps)}`);
    expect(feet.steps).toEqual([{ side: 'r', frames: [14, STEP_KEY - 1], replant: null, to: plain.steps[0]!.to }]);
  });

  test('the run: the FEET steps line and the report\'s feet.steps both end the step at 17; control: without the flag both read 14–23', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rig-pose-test-'));
    try {
      const doc = JSON.parse(readFileSync(join(ROOT, 'examples', 'walk', 'pose.json'), 'utf8')) as Record<string, unknown>;
      delete doc.travel;
      const pose = join(dir, 'walk.travelling.json');
      writeFileSync(pose, JSON.stringify(doc));
      const keys = join(dir, 'keys.json');
      writeFileSync(keys, keysText([{ frame: STEP_KEY, side: 'l' }]));
      const run = (out: string, extra: string[] = []) => spawnSync(process.execPath, [CLI, 'retarget', '--rig', join(ROOT, 'examples', 'wave', 'rig'), '--map', join(ROOT, 'examples', 'walk', 'map.json'), '--pose', pose, '--out', join(dir, `${out}.motion.json`), '--name', 'walk', '--plant-feet', ...extra], { encoding: 'utf8', cwd: ROOT });
      const stepsOf = (out: string) => out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('FEET   steps '));
      const reportSteps = (out: string) => (JSON.parse(readFileSync(join(dir, `${out}.motion.report.json`), 'utf8')) as { feet: { steps: unknown } }).feet.steps;
      const k = run('keyed', ['--contact-keys', keys]);
      expect(k.stderr).toBe('');
      expect(k.status).toBe(0);
      const p = run('plain');
      expect(p.status).toBe(0);
      console.log(`  #303 step run:\n    keyed ${stepsOf(k.stdout).join(' ')}\n    plain ${stepsOf(p.stdout).join(' ')}`);
      expect(stepsOf(k.stdout)).toHaveLength(1);
      expect(stepsOf(k.stdout)[0]).toEndWith(': r 14–17 → l supports, never re-planted');
      expect(reportSteps('keyed')).toMatchObject([{ side: 'r', frames: [14, 17], times: [0.583333, 0.708333], replant: null, to: 'l' }]);
      expect(stepsOf(p.stdout)[0]).toEndWith(': r 14–23 → l supports, never re-planted');
      expect(reportSteps('plain')).toMatchObject([{ side: 'r', frames: [14, 23], replant: null, to: 'l' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, SLOW);
});
