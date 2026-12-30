import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clean, savitzkyGolay, type Series } from '../src/clean.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { cleanup, type Pt, tempDir, cli, fails, SMOOTH, type JointDoc, seqDoc, seqOf, plant } from './clean-fixture.ts';

afterEach(cleanup);

describe('refusals, each beside its control', () => {
  const write = (doc: Record<string, unknown>): { input: string; out: string } => {
    const dir = tempDir();
    const input = join(dir, 'pose.json');
    writeFileSync(input, JSON.stringify(doc));
    return { input, out: join(dir, 'out.json') };
  };

  test('--legs and --rest: 1 or odd ≥ 5; 3 is an identity, an even window has no centre', () => {
    const { input, out } = write(seqDoc(12));
    const three = cli(['clean', '--pose', input, '--out', out, '--legs', '3']);
    expect(three.status).toBe(2);
    expect(three.stderr).toContain('--legs is "3"; a quadratic fitted through 3 points passes through all three, so a window of 3 changes nothing — it must be 1 (none) or an odd whole number ≥ 5');
    const even = cli(['clean', '--pose', input, '--out', out, '--rest', '6']);
    expect(even.status).toBe(2);
    expect(even.stderr).toContain('--rest is "6"; an even window has no centre frame — it must be 1 (none) or an odd whole number ≥ 5');
    const zero = cli(['clean', '--pose', input, '--out', out, '--rest', '0']);
    expect(zero.status).toBe(2);
    expect(zero.stderr).toContain('--rest is "0"; it must be 1 (none) or an odd whole number ≥ 5');
    expect(existsSync(out)).toBe(false);
    // A window of 3 really is the identity: the quadratic through 3 points.
    const xs: Series = Array.from({ length: 12 }, (_, i): Pt => [Math.sin(i), Math.cos(3 * i)]);
    const out3 = savitzkyGolay(xs, 3, false);
    expect(Math.max(...out3.map((p, i) => Math.hypot(p![0] - xs[i]![0], p![1] - xs[i]![1])))).toBeLessThan(1e-12);
    // Control: the defaults (5, 7) and 1 are accepted.
    expect(cli(['clean', '--pose', input, '--out', out]).status).toBe(0);
    expect(cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '9']).status).toBe(0);
  });

  test('CLEAN_LOOP: a cycle shorter than its widest window; CLEAN_TRUNK: no frame with neck and both hips', () => {
    const short = write(seqDoc(6));
    const r = cli(['clean', '--pose', short.input, '--out', short.out, '--loop']);
    expect(r.status).toBe(1);
    expect(fails(r)).toEqual([`FAIL  CLEAN_LOOP: --loop over 6 frame(s) of ${short.input}: a circular window of 7 frames would read a frame twice; a cycle needs ≥ 7 frames (the spike median reads 5, --legs 5, --rest 7)`]);
    expect(existsSync(short.out)).toBe(false);
    expect(cli(['clean', '--pose', short.input, '--out', short.out, '--loop', '--rest', '5']).status).toBe(0);
    const noHips = write(seqDoc(8, SMOOTH, (_i, j) => (j.r_hip = { state: 'missing' })));
    const t = cli(['clean', '--pose', noHips.input, '--out', noHips.out]);
    expect(t.status).toBe(1);
    expect(fails(t)).toEqual([`FAIL  CLEAN_TRUNK: ${noHips.input} person "a": neck, r_hip and l_hip have a position together on none of its 8 frame(s); the spike limit is 0.2 trunk lengths (neck → mid_hip), so there is no limit to read`]);
  });

  test('a malformed "cleaned" record is refused by name, every problem in one run; a valid one round-trips', () => {
    const good = clean(seqOf(seqDoc(12, SMOOTH, plant)), { loop: false, legs: 5, rest: 7 }, undefined, 'mem').seq;
    const written = writePoseSequence(good);
    expect(Object.keys(JSON.parse(written) as object)).toEqual(['spec', 'space', 'width', 'height', 'source', 'cleaned', 'frames']);
    const back = readPoseSequence(written, 'mem');
    expect(back.cleaned).toEqual({ ...good.cleaned!, jitter: { before: Number(good.cleaned!.jitter.before!.toFixed(4)), after: Number(good.cleaned!.jitter.after!.toFixed(4)) } });
    expect(writePoseSequence(back)).toBe(written);
    const bad = { ...seqDoc(12), cleaned: { spec: 'rig-pose-clean/0', params: { loop: 'yes', legs: 3, rest: 7, extra: 1 }, spikes: { found: [{ frame: 12, joint: 'r_toe' }, 4], untested: [0, -1] }, jitter: { before: -1 } } };
    let err = '';
    try {
      readPoseSequence(JSON.stringify(bad), 'p.json');
    } catch (e) {
      err = (e as Error).message;
    }
    expect(err.split('\n')).toEqual([
      'POSE_CLEANED: p.json "cleaned" "spec" is the string "rig-pose-clean/0"; this reader reads "rig-pose-clean/1"',
      'POSE_CLEANED: p.json "cleaned" "params" has a key this reader does not know: "extra"; the keys it reads are loop, legs, rest, hipsInferred, hold',
      'POSE_CLEANED: p.json "cleaned" "params" "loop" is the string "yes"; it must be true or false',
      'POSE_CLEANED: p.json "cleaned" "params" "legs" is number 3; it must be 1 (none) or an odd whole number ≥ 5',
      'POSE_CLEANED: p.json "cleaned" spikes.found[0] "frame" is number 12; it must be a frame index in [0, 11]',
      'POSE_CLEANED: p.json "cleaned" spikes.found[0] "joint" is the string "r_toe"; it must be a body-18 joint: nose, neck, r_shoulder, r_elbow, r_wrist, l_shoulder, l_elbow, l_wrist, r_hip, r_knee, r_ankle, l_hip, l_knee, l_ankle, r_eye, l_eye, r_ear, l_ear',
      'POSE_CLEANED: p.json "cleaned" spikes.found[1] is number 4; a spike is { frame, joint }',
      'POSE_CLEANED: p.json "cleaned" spikes.untested[1] is number -1; it must be a frame index in [0, 11]',
      'POSE_CLEANED: p.json "cleaned" "jitter" "before" is number -1; it must be px/f² ≥ 0, or null (not measured)',
      'POSE_CLEANED: p.json "cleaned" "jitter" "after" is undefined undefined; it must be px/f² ≥ 0, or null (not measured)',
    ]);
  });

  test('clean --coco reads COCO-17 and writes a cleaned rig-pose-sequence/1', () => {
    const order = ['nose', 'l_eye', 'r_eye', 'l_ear', 'r_ear', 'l_shoulder', 'r_shoulder', 'l_elbow', 'r_elbow', 'l_wrist', 'r_wrist', 'l_hip', 'r_hip', 'l_knee', 'r_knee', 'l_ankle', 'r_ankle'];
    const src = seqDoc(10) as { frames: Array<{ t: number; people: Array<{ joints: Record<string, JointDoc> }> }> };
    const coco = { format: 'coco17-sequence/1', width: 1000, height: 1000, source: 'synthetic', frames: src.frames.map((f) => ({ t: f.t, keypoints: order.map((n) => [...f.people[0]!.joints[n]!.at!, 0.9]) })) };
    const { input, out } = write(coco);
    const r = cli(['clean', '--coco', '--pose', input, '--out', out]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('(COCO-17)');
    const seq = readPoseSequence(readFileSync(out, 'utf8'), out);
    expect(seq.cleaned!.params).toEqual({ loop: false, legs: 5, rest: 7, hold: { speed: 0.015, reach: 0.03, minSeconds: 0.5, blend: 6 } });
    expect(seq.source).toStartWith('converted from COCO-17');
  });
});
