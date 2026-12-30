import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { depthCycle, depthDoc, FIXTURES } from '../examples/walk/make-depth.ts';
import { clean } from '../src/clean.ts';
import { readPoseSequence, writePoseSequence, type FrameDepth, type PoseSequence } from '../src/pose.ts';
import { RIG, MAP, SLOW, tempDir, cleanup, cli, linesOf, cleaned, seqOf } from './depth-fixture.ts';

afterEach(cleanup);

describe('bar (4): without --depth nothing changes', () => {
  test('control: clean without --depth writes /1 with no depth (the same bytes as before the flag existed), and retarget prints no DEPTH and writes no layers', () => {
    const dir = tempDir();
    const truth = FIXTURES.run();
    const plain = cleaned(truth, null, dir, 'plain');
    expect(plain.ran.status).toBe(0);
    expect(linesOf(plain.ran, 'DEPTH')).toEqual([]);
    const doc = JSON.parse(plain.text) as { spec: string; frames: Array<Record<string, unknown>>; cleaned: { params: Record<string, unknown> } };
    expect(doc.spec).toBe('rig-pose-sequence/1');
    expect(doc.frames.some((f) => 'depth' in f)).toBe(false);
    expect('depth' in doc.cleaned.params).toBe(false);
    // The in-process clean without the field writes the same bytes.
    const seq = readPoseSequence(JSON.stringify(depthDoc(truth, 'examples/walk/make-depth.ts (test/depth.test.ts)')), 'fixture');
    expect(writePoseSequence(clean(seq, { loop: true, legs: 1, rest: 1, hold: 'off' }, undefined, 'fixture').seq)).toBe(plain.text);
    const report = join(dir, 'report.json');
    const r = cli(['retarget', '--rig', RIG, '--map', MAP, '--sequence', plain.path, '--out', join(dir, 'm.json'), '--name', 'run', '--report', report]);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'DEPTH')).toEqual([]);
    expect('layers' in (JSON.parse(readFileSync(report, 'utf8')) as Record<string, unknown>)).toBe(false);
    // The motion is the same with and without depth: depth orders layers, it keys nothing.
    const deep = cleaned(truth, 'run', dir, 'deep');
    const r2 = cli(['retarget', '--rig', RIG, '--map', MAP, '--sequence', deep.path, '--out', join(dir, 'm2.json'), '--name', 'run']);
    expect(r2.status).toBe(0);
    expect(readFileSync(join(dir, 'm2.json'), 'utf8')).toBe(readFileSync(join(dir, 'm.json'), 'utf8'));
  }, SLOW);
});

describe('the format: rig-pose-sequence/1.2', () => {
  const base = (): PoseSequence => seqOf(cleaned(depthCycle('run', 'front', 1), null).text);
  const refusal = (doc: unknown): string[] => {
    try {
      readPoseSequence(JSON.stringify(doc), 'p.json');
      return [];
    } catch (e) {
      return (e as Error).message.split('\n');
    }
  };
  const measured = (seq: PoseSequence): PoseSequence => ({ ...seq, frames: seq.frames.map((f) => ({ ...f, depth: { r_shin: { ratio: 0.5, sign: 1, source: 'measured' } } as FrameDepth })) });

  test('written /1.2 exactly when the frames carry depth — with the pelvis track too — and read back to the same bytes', () => {
    const seq = base();
    expect(JSON.parse(writePoseSequence(seq)).spec).toBe('rig-pose-sequence/1');
    const deep = measured(seq);
    const text = writePoseSequence(deep);
    expect(JSON.parse(text).spec).toBe('rig-pose-sequence/1.2');
    expect(writePoseSequence(readPoseSequence(text, 'p.json'))).toBe(text);
    // 1.2 includes 1.1's keys: a sequence with both is /1.2; the track alone stays /1.1.
    const both = { ...deep, pelvisSource: 'keys' as const, cleaned: { ...deep.cleaned!, params: { ...deep.cleaned!.params, pelvis: { window: 1 } } }, frames: deep.frames.map((f) => ({ ...f, pelvisTilt: 0 })) };
    const bothText = writePoseSequence(both);
    expect(JSON.parse(bothText).spec).toBe('rig-pose-sequence/1.2');
    expect(writePoseSequence(readPoseSequence(bothText, 'p.json'))).toBe(bothText);
    const track = { ...both, frames: both.frames.map(({ depth: _d, ...f }) => f) };
    expect(JSON.parse(writePoseSequence(track)).spec).toBe('rig-pose-sequence/1.1');
  });

  test('planted: depth in a /1 or /1.1 file is refused naming 1.2; a partial, malformed or mixed depth is refused by name; derived depth with no record of clean deriving it is refused', () => {
    const doc = JSON.parse(writePoseSequence(measured(base()))) as { spec: string; frames: Array<Record<string, unknown>>; cleaned: { params: Record<string, unknown> } };
    for (const spec of ['rig-pose-sequence/1', 'rig-pose-sequence/1.1']) {
      expect(refusal({ ...doc, spec })).toEqual([`POSE_SPEC: p.json ${doc.frames.length} frames (0–${doc.frames.length - 1}) carries "depth", a key of "rig-pose-sequence/1.2", and the file says "${spec}"; a sequence carrying depth is written as "rig-pose-sequence/1.2" (rig-pose clean --depth)`]);
    }
    expect(refusal(doc)).toEqual([]);
    const bad = structuredClone(doc);
    delete bad.frames[3]!.depth;
    bad.frames[4]!.depth = { r_shin: { ratio: -1, sign: 2, source: 'guessed' }, r_toe: {} };
    expect(refusal(bad)).toEqual([
      'POSE_DEPTH: p.json frames[4] "depth" "r_shin" "ratio" is number -1; it must be a finite number ≥ 0 (the segment\'s drawn length ÷ its rest length)',
      'POSE_DEPTH: p.json frames[4] "depth" "r_shin" "sign" is number 2; it must be 1 (the distal joint nearer the camera), -1 (farther) or 0 (flat, or not decided)',
      'POSE_DEPTH: p.json frames[4] "depth" "r_shin" "source" is the string "guessed"; it must be "derived" (clean --depth, from the picture\'s lengths) or "measured" (a 3D detector)',
      'POSE_DEPTH: p.json frames[4] "depth" names "r_toe"; the segments are r_upper_arm, r_forearm, r_thigh, r_shin, l_upper_arm, l_forearm, l_thigh, l_shin',
      `POSE_DEPTH: p.json has "depth" on ${doc.frames.length - 1} frame(s) and none on frame(s) 3; a sequence with depth carries it on every frame (an empty object where no segment is placed)`,
    ]);
    const mixed = structuredClone(doc);
    (mixed.frames[2]!.depth as Record<string, { source: string }>).r_shin!.source = 'derived';
    expect(refusal(mixed)).toEqual(['POSE_DEPTH: p.json carries "derived" and "measured" depth together; a sequence\'s depth comes from one source — clean --depth derives it, a 3D detector measures it']);
    const derived = structuredClone(doc);
    for (const f of derived.frames) (f.depth as Record<string, { source: string }>).r_shin!.source = 'derived';
    expect(refusal(derived)).toEqual(['POSE_DEPTH: p.json carries "derived" depth and its "cleaned" record has no "params" "depth"; derived depth is written by rig-pose clean --depth walk|run, which records the gait it was read for']);
  });

  test('measured depth (a 3D detector\'s) is read, carried through a clean without --depth, and refused with it; derived depth is read again only with --depth', () => {
    const dir = tempDir();
    const m = join(dir, 'm.json');
    writeFileSync(m, writePoseSequence(measured(base())));
    const carried = cli(['clean', '--pose', m, '--out', join(dir, 'c.json'), '--legs', '1', '--rest', '1', '--hold', 'off']);
    expect(carried.status).toBe(0);
    expect(linesOf(carried, 'DEPTH')).toEqual(['DEPTH  measured depth (a 3D detector\'s) carried through as read']);
    expect(seqOf(readFileSync(join(dir, 'c.json'), 'utf8')).frames.every((f) => f.depth!.r_shin!.source === 'measured')).toBe(true);
    const refused = cli(['clean', '--pose', m, '--out', join(dir, 'd.json'), '--depth', 'run']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(`CLEAN_DEPTH: ${m} carries measured depth (a 3D detector's) and --depth run asks to derive it; a derived reading would replace a measurement — clean without --depth, which carries the measured depth through`);
    const deep = cleaned(depthCycle('run', 'front', 1), 'run', dir, 'deep');
    const again = cli(['clean', '--pose', deep.path, '--out', join(dir, 'e.json'), '--legs', '1', '--rest', '1', '--hold', 'off']);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain(`CLEAN_DEPTH: ${deep.path} carries derived depth (clean --depth), read off positions this clean moves; give --depth walk|run to read it again on the cleaned positions`);
    expect(cli(['clean', '--pose', deep.path, '--out', join(dir, 'f.json'), '--legs', '1', '--rest', '1', '--hold', 'off', '--depth', 'run']).status).toBe(0);
  });

  test('--depth takes walk or run; anything else is a usage error (exit 2)', () => {
    const dir = tempDir();
    const raw = join(dir, 'raw.json');
    writeFileSync(raw, JSON.stringify(depthDoc(depthCycle('run', 'front', 1), 'test')));
    const r = cli(['clean', '--pose', raw, '--out', join(dir, 'o.json'), '--depth', 'jog']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('--depth is "jog"; it must be walk or run');
  });
});
