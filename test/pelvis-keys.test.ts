import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tiltedCycle, writePelvisFixture } from '../examples/walk/make-pelvis.ts';
import { walkDoc } from '../examples/walk/make-walk.ts';
import { clean } from '../src/clean.ts';
import { readPelvisKeys } from '../src/pelvis.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { N, made, tempDir, cli, drawn } from './pelvis-pipeline-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

/**
 * rig-c/pose#294: hand keys at fractional frames. The fixture is synthetic: a
 * 38-frame, 24 fps sequence (the walk's frames repeated, t = i/24) and 8 drawn
 * keys at frames k × 4.75 — off the integer grid but k = 0, 4 — carrying a known
 * tilt sampled at those times. The bar (the card): the tilt written on every
 * sequence frame equals the linear interpolation between the keys, in seconds
 * from the frames' own times, to ≤ 0.01°; held after the last key. The control:
 * the same keys rounded onto the grid miss it by more, so the bar can fail.
 */
describe('hand keys at fractional frames (rig-c/pose#294)', () => {
  const FRAMES = 38;
  const STEP = 4.75;
  const PERIOD = FRAMES / 24;
  /** The known tilt, degrees, at t seconds. */
  const known = (t: number) => 18 * Math.sin((2 * Math.PI * t) / PERIOD) + 6 * Math.cos((4 * Math.PI * t) / PERIOD);
  const drawn = Array.from({ length: 8 }, (_, k) => ({ frame: k * STEP, deg: Math.round(known((k * STEP) / 24) * 1e6) / 1e6 }));
  /** The linear interpolation between keys at t seconds, keys placed at frame / 24 s; held outside them. */
  const lerp = (keys: Array<{ frame: number; deg: number }>, t: number) => {
    const at = keys.map((k) => ({ t: k.frame / 24, deg: k.deg }));
    if (t <= at[0]!.t) return at[0]!.deg;
    if (t >= at[at.length - 1]!.t) return at[at.length - 1]!.deg;
    const j = at.findIndex((k) => k.t >= t);
    const a = at[j - 1]!;
    const b = at[j]!;
    return a.deg + ((t - a.t) / (b.t - a.t)) * (b.deg - a.deg);
  };
  /** The 38-frame sequence, written to dir. */
  function sequence(dir: string): string {
    const cycle = tiltedCycle();
    const path = join(dir, 'pose.json');
    writeFileSync(path, `${JSON.stringify(walkDoc(Array.from({ length: FRAMES }, (_, i) => cycle[i % cycle.length]!), 'the walk repeated to 38 frames at 24 fps (rig-c/pose#294)'), null, 2)}\n`);
    return path;
  }
  const keysFile = (dir: string, name: string, keys: unknown) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify({ spec: 'rig-pose-pelvis-keys/1', keys }));
    return path;
  };

  test('8 keys at k × 4.75 over 38 frames: the written tilt is the keys\' linear interpolation to ≤ 0.01° on every frame; the keys rounded onto the grid are not', () => {
    const dir = tempDir();
    const pose = sequence(dir);
    const out = join(dir, 'pose.pelvis.json');
    const r = cli(['pelvis', '--pose', pose, '--pelvis-keys', keysFile(dir, 'keys.json', drawn), '--out', out]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const doc = JSON.parse(readFileSync(out, 'utf8')) as { spec: string; pelvisSource: string; frames: Array<{ t: number; pelvisTilt: number }> };
    expect(doc.spec).toBe('rig-pose-sequence/1.1');
    expect(doc.pelvisSource).toBe('keys');
    expect(doc.frames).toHaveLength(FRAMES);
    const err = doc.frames.map((f) => Math.abs(f.pelvisTilt - lerp(drawn, f.t)));
    expect(Math.max(...err)).toBeLessThanOrEqual(0.01);
    // On a key's own frame (0, 19) the tilt is the key's; after the last key (33.25) it is held.
    expect(doc.frames[19]!.pelvisTilt).toBeCloseTo(drawn[4]!.deg, 3);
    for (const i of [34, 35, 36, 37]) expect(doc.frames[i]!.pelvisTilt).toBeCloseTo(drawn[7]!.deg, 3);

    const rounded = drawn.map((k) => ({ frame: Math.round(k.frame), deg: k.deg }));
    const outR = join(dir, 'pose.rounded.json');
    expect(cli(['pelvis', '--pose', pose, '--pelvis-keys', keysFile(dir, 'rounded.json', rounded), '--out', outR]).status).toBe(0);
    const docR = JSON.parse(readFileSync(outR, 'utf8')) as { frames: Array<{ t: number; pelvisTilt: number }> };
    expect(Math.max(...docR.frames.map((f) => Math.abs(f.pelvisTilt - lerp(drawn, f.t))))).toBeGreaterThan(0.5);
  });

  test('a fractional key interpolates the short way round; a key outside the span [0, frames − 1] is refused by name, nothing written', () => {
    const doc = (keys: unknown) => JSON.stringify({ spec: 'rig-pose-pelvis-keys/1', keys });
    expect(readPelvisKeys(doc([{ frame: 0.5, deg: 170 }, { frame: 2.5, deg: -170 }]), 'k.json', 4)).toEqual([170, 175, -175, -170]);
    let err = '';
    try {
      readPelvisKeys(doc([{ frame: -0.25, deg: 0 }, { frame: 2.5, deg: 1 }, { frame: 7.5, deg: 2 }, { frame: '3', deg: 0 }]), 'k.json', 8);
    } catch (e) {
      err = (e as Error).message;
    }
    expect(err.split('\n')).toEqual([
      'PELVIS_KEYS: k.json keys[0] "frame" is number -0.25; it must be a frame index in [0, 7]',
      'PELVIS_KEYS: k.json keys[2] "frame" is number 7.5; it must be a frame index in [0, 7]',
      'PELVIS_KEYS: k.json keys[3] "frame" is the string "3"; it must be a frame index in [0, 7]',
    ]);
    const dir = tempDir();
    const out = join(dir, 'never.json');
    const r = cli(['pelvis', '--pose', sequence(dir), '--pelvis-keys', keysFile(dir, 'late.json', [...drawn, { frame: 37.25, deg: 0 }]), '--out', out]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`FAIL  PELVIS_KEYS: ${join(dir, 'late.json')} keys[8] "frame" is number 37.25; it must be a frame index in [0, 37]`);
    expect(r.stderr).toContain('nothing written');
    expect(() => readFileSync(out)).toThrow();
  });
});

describe('the sequence format: minor 1.1 carries the track', () => {
  const base = () => {
    const d = tempDir();
    return JSON.parse(readFileSync(writePelvisFixture(d, 'drawn').pose, 'utf8')) as Record<string, unknown> & { frames: Array<Record<string, unknown>> };
  };
  const refusal = (doc: unknown): string[] => {
    try {
      readPoseSequence(JSON.stringify(doc), 'p.json');
      return [];
    } catch (e) {
      return (e as Error).message.split('\n');
    }
  };

  test('the writer writes /1.1 exactly when the track is there, /1 otherwise, and reads its own bytes back', () => {
    const doc = base();
    const plain = readPoseSequence(JSON.stringify(doc), 'p.json');
    expect(JSON.parse(writePoseSequence(plain)).spec).toBe('rig-pose-sequence/1');
    const tracked = { ...plain, pelvisSource: 'silhouette' as const, frames: plain.frames.map((f, i) => ({ ...f, pelvisTilt: i === 3 ? null : 1.23456 })) };
    const text = writePoseSequence(tracked);
    const back = JSON.parse(text) as { spec: string; pelvisSource: string; frames: Array<{ pelvisTilt: number | null }> };
    expect(back.spec).toBe('rig-pose-sequence/1.1');
    expect(back.pelvisSource).toBe('silhouette');
    expect(back.frames[0]!.pelvisTilt).toBe(1.235);
    expect(back.frames[3]!.pelvisTilt).toBeNull();
    expect(writePoseSequence(readPoseSequence(text, 'p.json'))).toBe(text);
  });

  test('planted: a /1 file carrying the track is refused naming the minor; a partial track and a source without a track are refused', () => {
    const doc = base();
    doc.pelvisSource = 'silhouette';
    doc.frames.forEach((f) => (f.pelvisTilt = 0));
    expect(refusal(doc)).toEqual([
      'POSE_SPEC: p.json carries "pelvisSource", a key of "rig-pose-sequence/1.1", and the file says "rig-pose-sequence/1"; a sequence carrying the pelvis track is written as "rig-pose-sequence/1.1" (rig-pose pelvis)',
      'POSE_SPEC: p.json 24 frames (0–23) carries "pelvisTilt", a key of "rig-pose-sequence/1.1", and the file says "rig-pose-sequence/1"; a sequence carrying the pelvis track is written as "rig-pose-sequence/1.1" (rig-pose pelvis)',
    ]);
    doc.spec = 'rig-pose-sequence/1.1';
    expect(refusal(doc)).toEqual([]);
    delete doc.frames[5]!.pelvisTilt;
    doc.frames[6]!.pelvisTilt = 'level';
    doc.pelvisSource = 'eyeballed';
    expect(refusal(doc)).toEqual([
      'POSE_PELVIS: p.json frames[6] "pelvisTilt" is the string "level"; it must be Spine degrees in (-180, 180] (the direction r_hip → l_hip, counter-clockwise, y up), or null where the reading declined the frame',
      'POSE_PELVIS: p.json "pelvisSource" is the string "eyeballed"; it must be one of "silhouette", "waistband", "below-cover", "keys" (where every frame\'s "pelvisTilt" came from)',
      'POSE_PELVIS: p.json has "pelvisSource" and frame(s) 5 carry no "pelvisTilt"; with a pelvis track every frame carries one (null where the reading declined it)',
    ]);
    delete doc.pelvisSource;
    doc.frames[6]!.pelvisTilt = 0;
    expect(refusal(doc)).toEqual(['POSE_PELVIS: p.json has "pelvisTilt" on 23 frame(s) and no "pelvisSource"; a pelvis track says where it came from (silhouette, waistband, below-cover, keys)']);
  });

  test('a file of a newer minor is read, and each key it adds is refused naming the minor the file says wrote it', () => {
    const doc = base();
    doc.spec = 'rig-pose-sequence/1.3';
    expect(refusal(doc)).toEqual([]);
    doc.lens = 'front';
    doc.frames[2]!.blur = 0.3;
    const note = '; the file says it was written as "rig-pose-sequence/1.3", a newer minor than this reader\'s "rig-pose-sequence/1.2" — read it with a rig-pose that reads that minor';
    expect(refusal(doc)).toEqual([
      `POSE_KEYS: p.json has a key this reader does not know: "lens"; the keys it reads are spec, space, width, height, source, frames, cameraSource, camera, cleaned, travel, pelvisSource${note}`,
      `POSE_KEYS: p.json frames[2] has a key this reader does not know: "blur"; the keys it reads are t, people, pelvisTilt, depth${note}`,
    ]);
    // Control: the same unknown key in a file of a minor this reader reads names no newer minor — the key is simply not in the format.
    doc.spec = 'rig-pose-sequence/1';
    delete doc.frames[2]!.blur;
    expect(refusal(doc)).toEqual(['POSE_KEYS: p.json has a key this reader does not know: "lens"; the keys it reads are spec, space, width, height, source, frames, cameraSource, camera, cleaned, travel']);
  });

  test('clean smooths the track as its own (the legs\' window, wrapped with loop), keeps a null null, and records it', () => {
    const doc = base();
    const seq = readPoseSequence(JSON.stringify(doc), 'p.json');
    const tilt = Array.from({ length: N }, (_, i) => (i === 7 ? null : 179 * (i % 2 === 0 ? 1 : -1)));
    const c = clean({ ...seq, pelvisSource: 'keys', frames: seq.frames.map((f, i) => ({ ...f, pelvisTilt: tilt[i]! })) }, { loop: true, legs: 5, rest: 7, hold: 'off' }, undefined, 'p.json');
    expect(c.record.params.pelvis).toEqual({ window: 5 });
    expect(c.seq.frames[7]!.pelvisTilt).toBeNull();
    // ±179 alternating is ±1° about 180: smoothed about 180, not about 0 (the wrap is taken).
    for (const f of c.seq.frames) if (f.pelvisTilt !== null) expect(Math.abs(Math.abs(f.pelvisTilt!) - 180)).toBeLessThan(1);
    const text = writePoseSequence(c.seq);
    expect(JSON.parse(text).cleaned.params.pelvis).toEqual({ window: 5 });
    // A track added after clean (no record of smoothing it) is refused by name.
    const after = JSON.parse(text) as { cleaned: { params: Record<string, unknown> } };
    delete after.cleaned.params.pelvis;
    expect(refusal(after)).toEqual(['POSE_PELVIS: p.json carries a pelvis track and its "cleaned" record has no "params" "pelvis"; clean smooths the track and records it, so the track was added after clean — run rig-pose pelvis before rig-pose clean']);
  });
});
