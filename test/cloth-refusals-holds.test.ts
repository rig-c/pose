import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Plate } from '@rig-c/core/plate';
import { buildClothTrack, measureFramesCloth, measureSkirtPlate, runCloth } from '../src/cloth.ts';
import { median } from '../src/compare.ts';
import { readPoseSequence } from '../src/pose.ts';
import { Problems } from '../src/problems.ts';
import { CLI, FPS, type Pt, made, tempDir, makeSkirtRig, makePoseForHip } from './cloth-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('rig-pose cloth (#34): Controls A & B, public stand-in reference, and planted mutants', () => {
  test('Planted Mutant 4: CLI and reader refusals by name (CLOTH_SLOT, CLOTH_ANIMATION, CLOTH_FRAMES, CLOTH_EMPTY_FRAME on transparent and opaque backgrounds, CLOTH_WINDOW, Usage)', () => {
    const dir = tempDir();
    const { rigPath, mapPath } = makeSkirtRig(dir);
    const out = join(dir, 'out.cloth.json');

    // Unknown slot -> CLOTH_SLOT
    const badSlot = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--rig', rigPath, '--map', mapPath, '--skirt-slots', 'no_such_slot', '--out', out],
      { encoding: 'utf8' },
    );
    expect(badSlot.status).toBe(1);
    expect(badSlot.stderr).toContain('FAIL  CLOTH_SLOT:');
    expect(badSlot.stderr).toContain('"no_such_slot"');

    // Unknown animation -> CLOTH_ANIMATION
    const badAnim = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--rig', rigPath, '--map', mapPath, '--skirt-slots', 'skirt', '--animation', 'no_such_anim', '--out', out],
      { encoding: 'utf8' },
    );
    expect(badAnim.status).toBe(1);
    expect(badAnim.stderr).toContain('FAIL  CLOTH_ANIMATION:');

    // Frame count mismatch -> CLOTH_FRAMES
    const framesDir = join(dir, 'empty-frames');
    mkdirSync(framesDir, { recursive: true });
    const poseFile = join(dir, 'pose.json');
    writeFileSync(poseFile, makePoseForHip(() => 0, 20));
    const badFrames = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--frames', framesDir, '--pose', poseFile, '--out', out],
      { encoding: 'utf8' },
    );
    expect(badFrames.status).toBe(1);
    expect(badFrames.stderr).toContain('FAIL  CLOTH_FRAMES:');

    // Blank PNG frame (all alpha 0) -> CLOTH_EMPTY_FRAME
    const blankPlate = new Plate(400, 600);
    for (let i = 0; i < 20; i++) blankPlate.writePng(join(framesDir, `f${String(i).padStart(2, '0')}.png`));
    expect(measureSkirtPlate(blankPlate, 16)).toBeNull();
    const emptyFrame = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--frames', framesDir, '--pose', poseFile, '--out', out],
      { encoding: 'utf8' },
    );
    expect(emptyFrame.status).toBe(1);
    expect(emptyFrame.stderr).toContain('FAIL  CLOTH_EMPTY_FRAME:');

    // Opaque-background PNG (`[232, 232, 232, 255]`, as in `rigc render --slot`) whose skirt (`[225, 225, 225, 255]`, RGB distance 7 < 16) is within `--alpha-min` of the border background -> CLOTH_EMPTY_FRAME
    const lowContrastPlate = new Plate(400, 600);
    lowContrastPlate.rect(0, 0, 400, 600, [232, 232, 232, 255]);
    lowContrastPlate.rect(180, 300, 40, 80, [225, 225, 225, 255]);
    expect(measureSkirtPlate(lowContrastPlate, 16)).toBeNull();
    for (let i = 0; i < 20; i++) lowContrastPlate.writePng(join(framesDir, `f${String(i).padStart(2, '0')}.png`));
    const opaqueEmpty = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--frames', framesDir, '--pose', poseFile, '--alpha-min', '16', '--out', out],
      { encoding: 'utf8' },
    );
    expect(opaqueEmpty.status).toBe(1);
    expect(opaqueEmpty.stderr).toContain('FAIL  CLOTH_EMPTY_FRAME:');
    expect(opaqueEmpty.stderr).toContain('colour distance ≥ 16 from an opaque border background');

    // Window <= 12 frames -> CLOTH_WINDOW
    const filledPlate = new Plate(400, 600);
    filledPlate.rect(180, 300, 40, 80, [100, 120, 200, 255]);
    for (let i = 0; i < 20; i++) filledPlate.writePng(join(framesDir, `f${String(i).padStart(2, '0')}.png`));
    const shortWin = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--frames', framesDir, '--pose', poseFile, '--windows', '0.0-0.3', '--out', out],
      { encoding: 'utf8' },
    );
    expect(shortWin.status).toBe(1);
    expect(shortWin.stderr).toContain('FAIL  CLOTH_WINDOW:');

    // Usage refusals (exit 2): both --rig and --frames, or neither
    expect(spawnSync(process.execPath, [CLI, 'cloth', '--out', out], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync(process.execPath, [CLI, 'cloth', '--rig', rigPath, '--frames', framesDir, '--out', out], { encoding: 'utf8' }).status).toBe(2);

    // Zero hip width refusal -> CLOTH_HIP
    const p = new Problems();
    expect(() =>
      buildClothTrack(
        [{ i: 0, t: 0, hipX: 0, hipY: 0, hipW: 0, tiltDeg: 0, hemL: -10, hemR: 10, hemLY: 20, hemRY: 20, hemBandCx: 0, skirtCx: 0, skirtTop: 0, skirtBottom: 20 }],
        { subject: 's', method: 'm', source: 'src', fps: 24, unit: 'picture px' },
        undefined,
        p,
      ),
    ).toThrow('CLOTH_HIP');
    expect(median([1, 2, 3])).toBe(2);
  }, 60_000);

  test('Mode 2 hip holds: prints HOLD lines per held span joint by joint (P1) and holds in camera-normalised space before applying each frame camera (P2)', () => {
    const dir = tempDir();
    const framesDir = join(dir, 'frames-cam');
    mkdirSync(framesDir, { recursive: true });
    const plate = new Plate(400, 600);
    plate.rect(180, 300, 40, 80, [70, 110, 190, 255]);
    const plates3: Array<{ name: string; plate: Plate }> = [];
    for (let i = 0; i < 3; i++) {
      const p = join(framesDir, `f${String(i).padStart(2, '0')}.png`);
      plate.writePng(p);
      plates3.push({ name: p, plate });
    }

    // P2 exact control: stationary normalised hip midpoint at x = 10 (`r_hip` at x = 0, `l_hip` at x = 20, hipW = 20),
    // camera translations tx = 0, 100, 200 on frames 0, 1, 2, with the middle sample (frame 1) missing.
    // Holding in camera-normalised space and then applying each frame's camera must yield picture hip_x = 10, 110, 210 (not 10, 10, 210).
    const camPosePath = join(dir, 'cam-hold.pose.json');
    const makeFrameJoints = (rAt: Pt | null, lAt: Pt | null) => ({
      nose: { state: 'observed' as const, at: [10, 120] as Pt, score: 0.99 },
      neck: { state: 'observed' as const, at: [10, 150] as Pt, score: 0.99 },
      r_hip: rAt === null ? { state: 'missing' as const } : { state: 'observed' as const, at: rAt, score: 0.99 },
      l_hip: lAt === null ? { state: 'missing' as const } : { state: 'observed' as const, at: lAt, score: 0.99 },
    });
    const camSeqText = JSON.stringify({
      spec: 'rig-pose-sequence/1',
      space: { units: 'picture-px', origin: 'top-left', y: 'down' },
      width: 400,
      height: 600,
      source: 'cam-hold-control',
      cameraSource: 'hand',
      camera: [
        { s: 1, tx: 0, ty: 0, inliers: 50 },
        { s: 1, tx: 100, ty: 0, inliers: 50 },
        { s: 1, tx: 200, ty: 0, inliers: 50 },
      ],
      frames: [
        { t: 0, people: [{ id: 'a', joints: makeFrameJoints([0, 300], [20, 300]) }] },
        { t: Number((1 / FPS).toFixed(5)), people: [{ id: 'a', joints: makeFrameJoints(null, null) }] },
        { t: Number((2 / FPS).toFixed(5)), people: [{ id: 'a', joints: makeFrameJoints([0, 300], [20, 300]) }] },
      ],
    });
    writeFileSync(camPosePath, camSeqText);
    const camSeq = readPoseSequence(camSeqText, camPosePath);
    const camRes = measureFramesCloth(plates3, camSeq, camPosePath, framesDir, { alphaMin: 16 });
    const picHipXs = camRes.doc.frames.map((f) => f.hip_x * camRes.doc.hipWidth.median + camRes.doc.origin[0]);
    expect(picHipXs[0]).toBeCloseTo(10, 5);
    expect(picHipXs[1]).toBeCloseTo(110, 5);
    expect(picHipXs[2]).toBeCloseTo(210, 5);
    expect(camRes.holds).toEqual([
      { point: 'r_hip', from: 1, to: 1, source: 0, why: 'missing' },
      { point: 'l_hip', from: 1, to: 1, source: 0, why: 'missing' },
    ]);

    // P1 control: missing hip spans print exact HOLD lines, joint by joint, before the track is written.
    const frames6Dir = join(dir, 'frames-6');
    mkdirSync(frames6Dir, { recursive: true });
    for (let i = 0; i < 6; i++) plate.writePng(join(frames6Dir, `f${String(i).padStart(2, '0')}.png`));
    const spanPosePath = join(dir, 'span-hold.pose.json');
    writeFileSync(
      spanPosePath,
      JSON.stringify({
        spec: 'rig-pose-sequence/1',
        space: { units: 'picture-px', origin: 'top-left', y: 'down' },
        width: 400,
        height: 600,
        source: 'span-hold-control',
        frames: [
          // frame 0: l_hip missing (held from first good frame 1)
          { t: 0, people: [{ id: 'a', joints: makeFrameJoints([185, 300], null) }] },
          // frame 1: r_hip missing (held from frame 0), l_hip good
          { t: Number((1 / FPS).toFixed(5)), people: [{ id: 'a', joints: makeFrameJoints(null, [215, 300]) }] },
          // frame 2: both good
          { t: Number((2 / FPS).toFixed(5)), people: [{ id: 'a', joints: makeFrameJoints([185, 300], [215, 300]) }] },
          // frames 3–4: r_hip missing for a 2-frame span (held from frame 2)
          { t: Number((3 / FPS).toFixed(5)), people: [{ id: 'a', joints: makeFrameJoints(null, [215, 300]) }] },
          { t: Number((4 / FPS).toFixed(5)), people: [{ id: 'a', joints: makeFrameJoints(null, [215, 300]) }] },
          // frame 5: both good
          { t: Number((5 / FPS).toFixed(5)), people: [{ id: 'a', joints: makeFrameJoints([185, 300], [215, 300]) }] },
        ],
      }),
    );
    const outSpan = join(dir, 'span.cloth.json');
    const lines: string[] = [];
    runCloth({ kind: 'frames', frames: frames6Dir, pose: spanPosePath, alphaMin: 16, out: outSpan }, (l) => lines.push(l));
    const holdLines = lines.filter((l) => l.startsWith('  HOLD   '));
    expect(holdLines).toEqual([
      '  HOLD   point "r_hip" frame 1 (t=0.042s): missing; held frame 0\'s value',
      '  HOLD   point "r_hip" frames 3–4 (t=0.125–0.167s): missing; held frame 2\'s value',
      '  HOLD   point "l_hip" frame 0 (t=0.000s): missing; held frame 1\'s value',
    ]);
    const lastHoldIdx = lines.findLastIndex((l) => l.startsWith('  HOLD   '));
    const wroteIdx = lines.findIndex((l) => l.startsWith('  wrote '));
    expect(lastHoldIdx).toBeGreaterThan(0);
    expect(wroteIdx).toBeGreaterThan(lastHoldIdx);
  });
});
