import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BODY18 } from '../src/joints.ts';
import { clean } from '../src/clean.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { cleanup, tempDir, cli, linesOf, seqDoc, seqOf } from './clean-fixture.ts';
import { HOLD, runClean, STOPS, WRIST_DRIFTS, DRIFT } from './clean-hold-fixture.ts';

afterEach(cleanup);

describe('the stillness hold (#91): a joint that has stopped is written at one position', () => {
  test('the CLI: a HOLD line per joint and span, UNHELD names the joints not held, the CLEAN line and the record carry both', () => {
    const dir = tempDir();
    const input = join(dir, 'pose.json');
    const out = join(dir, 'out.json');
    writeFileSync(input, JSON.stringify(seqDoc(60, WRIST_DRIFTS)));
    const r = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const hold = linesOf(r, 'HOLD');
    expect(hold).toHaveLength(17);
    expect(hold[0]).toStartWith('HOLD   joint "nose" frames 21–59 (t=0.700s–t=1.967s, 1.300 s): 5-frame median speed under 0.015 trunk/frame (largest ');
    expect(hold[0]).toContain('written as that median, blended in over before frames 16–20, out over nothing after it; jitter inside ');
    expect(hold[0]).toEndWith('→ 0.000 px/f²');
    expect(linesOf(r, 'UNHELD')).toHaveLength(1);
    expect(linesOf(r, 'UNHELD')[0]).toMatch(/^UNHELD frames 21–59, where other joints are held: r_wrist 21–59 \(reach 0\.\d{4} > 0\.03\)$/);
    expect(linesOf(r, 'HOLDS')).toEqual(['HOLDS  17 found over 17 joint(s) (per joint: a span ≥ 0.5 s still by speed < 0.015 trunk/frame and reach ≤ 0.03 trunk; 6-frame blend in and out)']);
    expect(linesOf(r, 'CLEAN')[0]).toContain('; not held: r_wrist 21–59 (reach ');
    const doc = JSON.parse(readFileSync(out, 'utf8')) as { cleaned: { params: Record<string, unknown>; holds: Array<{ joint: string; frames: number[] }>; unheld: Array<Record<string, unknown>> } };
    expect(doc.cleaned.params.hold).toEqual({ speed: 0.015, reach: 0.03, minSeconds: 0.5, blend: 6 });
    expect(doc.cleaned.holds.map((h) => h.joint)).toEqual(BODY18.filter((n) => n !== 'r_wrist'));
    expect(doc.cleaned.unheld.map((u) => [u.joint, u.frames, u.test])).toEqual([['r_wrist', [21, 59], 'reach']]);
    // No hold found is said so; the thresholds are recorded as given.
    writeFileSync(input, JSON.stringify(seqDoc(60, DRIFT)));
    const none = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1']);
    expect(linesOf(none, 'HOLDS')[0]).toStartWith('HOLDS  0 found');
    expect(linesOf(none, 'CLEAN')[0]).toEndWith('; no HOLD (speed < 0.015 trunk/frame, within 0.03 trunk, ≥ 0.5 s)');
    const wide = cli(['clean', '--pose', input, '--out', out, '--legs', '1', '--rest', '1', '--hold-reach', '1', '--hold-speed', '0.02']);
    expect(wide.status).toBe(0);
    expect((JSON.parse(readFileSync(out, 'utf8')) as { cleaned: { params: Record<string, unknown> } }).cleaned.params.hold).toEqual({ speed: 0.02, reach: 1, minSeconds: 0.5, blend: 6 });
  });

  test('--hold off writes the positions of a clean without the step, byte for byte; the record differs by "hold": "off" alone', () => {
    const dir = tempDir();
    const input = join(dir, 'pose.json');
    const out = join(dir, 'out.json');
    const doc = seqDoc(60, STOPS);
    writeFileSync(input, JSON.stringify(doc));
    const r = cli(['clean', '--pose', input, '--out', out, '--hold', 'off']);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'HOLD')).toEqual(['HOLD   off (--hold off): no stillness hold']);
    expect(linesOf(r, 'CLEAN')[0]).toEndWith('; hold off');
    const written = readFileSync(out, 'utf8');
    const without = writePoseSequence(clean(seqOf(doc), { loop: false, legs: 5, rest: 7 }, undefined, 'mem').seq);
    expect(written).not.toBe(without);
    expect(written.split(',\n      "hold": "off"')).toHaveLength(2);
    expect(written.replace(',\n      "hold": "off"', '')).toBe(without);
    const rec = (JSON.parse(written) as { cleaned: Record<string, unknown> }).cleaned;
    expect(rec.holds).toBeUndefined();
    expect(rec.unheld).toBeUndefined();
  });

  test('refusals: --hold takes "off" only; a threshold with --hold off; a threshold ≤ 0 — each beside its control', () => {
    const dir = tempDir();
    const input = join(dir, 'pose.json');
    const out = join(dir, 'out.json');
    writeFileSync(input, JSON.stringify(seqDoc(12)));
    const on = cli(['clean', '--pose', input, '--out', out, '--hold', 'on']);
    expect(on.status).toBe(2);
    expect(on.stderr).toContain('--hold is "on"; the hold runs by default, and the only value is "off"');
    const both = cli(['clean', '--pose', input, '--out', out, '--hold', 'off', '--hold-speed', '0.02']);
    expect(both.status).toBe(2);
    expect(both.stderr).toContain('--hold-speed with --hold off: the hold does not run, so it changes nothing');
    const zero = cli(['clean', '--pose', input, '--out', out, '--hold-reach', '0']);
    expect(zero.status).toBe(2);
    expect(zero.stderr).toContain('--hold-reach is "0"; it must be a number > 0 (trunk lengths)');
    expect(cli(['clean', '--pose', input, '--out', out, '--hold', 'off']).status).toBe(0);
    expect(cli(['clean', '--pose', input, '--out', out, '--hold-reach', '0.05']).status).toBe(0);
  });

  test('the record: "hold", "holds" and "unheld" are read by name, each malformed one refused; a valid one round-trips', () => {
    const good = runClean(seqDoc(60, WRIST_DRIFTS), HOLD).seq;
    const written = writePoseSequence(good);
    const back = readPoseSequence(written, 'mem');
    expect(back.cleaned!.holds!).toHaveLength(17);
    expect(back.cleaned!.unheld!.map((u) => u.joint)).toEqual(['r_wrist']);
    expect(writePoseSequence(back)).toBe(written);
    const refuse = (edit: (c: Record<string, unknown>) => void): string[] => {
      const doc = JSON.parse(written) as { cleaned: Record<string, unknown> };
      edit(doc.cleaned);
      try {
        readPoseSequence(JSON.stringify(doc), 'p.json');
      } catch (e) {
        return (e as Error).message.split('\n');
      }
      return [];
    };
    expect(refuse(() => {})).toEqual([]);
    expect(refuse((c) => delete c.holds)).toEqual(['POSE_CLEANED: p.json "cleaned" has "params" "hold" and no "holds"; a record whose hold ran lists its holds, the joints it did not hold and its seams (an empty array when none)']);
    expect(refuse((c) => { (c.params as Record<string, unknown>).hold = 'off'; })).toEqual(['holds', 'unheld', 'seams'].map((k) => `POSE_CLEANED: p.json "cleaned" has "${k}" with "params" "hold" "off"; a record lists holds only when the hold ran`));
    expect(refuse((c) => delete (c.params as Record<string, unknown>).hold)).toEqual(['holds', 'unheld', 'seams'].map((k) => `POSE_CLEANED: p.json "cleaned" has "${k}" and no "params" "hold"; the holds' figures are recorded in "params" "hold"`));
    expect(refuse((c) => { c.seams = [{ joint: 'neck', frame: 60, step: -1, gap: 1.5 }]; })).toEqual([
      'POSE_CLEANED: p.json "cleaned" seams[0] "gap" is number 1.5; it must be a whole number of frames ≥ 0',
      'POSE_CLEANED: p.json "cleaned" seams[0] "frame" is number 60; it must be a frame index in [0, 59]',
      'POSE_CLEANED: p.json "cleaned" seams[0] "step" is number -1; it must be trunk lengths ≥ 0',
    ]);
    expect(refuse((c) => {
      (c.params as Record<string, unknown>).hold = { speed: 0, reach: 0.03, minSeconds: 0.5, blend: 1.5 };
      c.holds = [{ joint: 'r_toe', frames: [59, 21], jitter: { before: 1, after: -1 } }];
      c.unheld = [{ joint: 'r_wrist', frames: [21, 59], test: 'drift', value: null }];
    })).toEqual([
      'POSE_CLEANED: p.json "cleaned" "params" "hold" "speed" is number 0; it must be a number > 0 (trunk lengths per frame)',
      'POSE_CLEANED: p.json "cleaned" "params" "hold" "blend" is number 1.5; it must be a whole number of frames ≥ 0',
      'POSE_CLEANED: p.json "cleaned" holds[0] "joint" is the string "r_toe"; it must be a body-18 joint: nose, neck, r_shoulder, r_elbow, r_wrist, l_shoulder, l_elbow, l_wrist, r_hip, r_knee, r_ankle, l_hip, l_knee, l_ankle, r_eye, l_eye, r_ear, l_ear',
      'POSE_CLEANED: p.json "cleaned" holds[0] "frames" is an array; it must be [first, last], frame indices in [0, 59], first ≤ last',
      'POSE_CLEANED: p.json "cleaned" holds[0] "jitter" "after" is number -1; it must be px/f² ≥ 0, or null (not measured)',
      'POSE_CLEANED: p.json "cleaned" unheld[0] "test" is the string "drift"; it must be "speed", "reach", "short" or "span"',
      'POSE_CLEANED: p.json "cleaned" unheld[0] "value" is null; it must be a figure ≥ 0 (trunk lengths, or seconds for "short"), or null for a speed not known',
    ]);
    expect(refuse((c) => {
      (c.holds as Array<Record<string, unknown>>)[0]!.excursion = [21, 25];
    })).toEqual([
      'POSE_CLEANED: p.json "cleaned" holds[0] "excursion" is an array; it must be [first, last], frame indices strictly inside "frames", first ≤ last',
    ]);
  });
});
