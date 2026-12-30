import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Plate, readPlate, type RGBA } from '@rig-c/core/plate';
import {
  buildClothTrack,
  measureFramesCloth,
  measureRigCloth,
  measureSkirtPlate,
  runCloth,
} from '../src/cloth.ts';
import { CLOTH, clothFigures, gaussSmooth, gradient, median, parseWindows, xcorrLag } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
import { readPoseSequence } from '../src/pose.ts';
import { Problems } from '../src/problems.ts';
import { gate, readBuild, runRigc } from '../src/rigc.ts';
import {
  CLI,
  FPS,
  N,
  FRAMES_COUNT,
  HIP_W_RIG,
  type Pt,
  made,
  tempDir,
  fillPolygon,
  analyticalHipNorm,
  analyticalHemNorm,
  makeSkirtRig,
  makePoseForHip,
} from './cloth-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('rig-pose cloth (#34): Controls A & B, public stand-in reference, and planted mutants', () => {
  test('Public stand-in reference (HQ Note 3): Plate-drawn swaying skirt frames + pose.json measured against its analytical curve', () => {
    const dir = tempDir();
    const framesDir = join(dir, 'frames');
    mkdirSync(framesDir, { recursive: true });
    const W = 400;
    const H = 600;
    const HIP_W_PX = 60; // r_hip at cx - 30, l_hip at cx + 30
    const SKIRT_H = 80;
    const SKIRT_COLOUR: RGBA = [70, 110, 190, 255];

    // Draw each frame's flared A-line skirt polygon on a 400x600 Plate:
    // Top waist spans [hipX - 15, hipX + 15] at y = 300.
    // Bottom hem spans [hemX - 60, hemX + 60] at y = 380.
    // Because the flare (60 - 15 = 45 px) exceeds max |hemX - hipX| (<= 38 px), in the lower half y in [340, 380]
    // both the left and right edges reach their extreme x at the bottom hem y=380 (`hemX - 60` and `hemX + 60`),
    // so the continuous midpoint of `[hem_l, hem_r]` is identically `hemX`!
    const plates: Array<{ name: string; plate: Plate }> = [];
    for (let i = 0; i < FRAMES_COUNT; i++) {
      const plate = new Plate(W, H);
      const hipX = W / 2 + analyticalHipNorm(i) * HIP_W_PX;
      const hemX = W / 2 + analyticalHemNorm(i) * HIP_W_PX;
      const poly: Pt[] = [
        [hipX - 15, 300],
        [hipX + 15, 300],
        [hemX + 60, 300 + SKIRT_H],
        [hemX + 60, 300 + SKIRT_H + 1],
        [hemX - 60, 300 + SKIRT_H + 1],
        [hemX - 60, 300 + SKIRT_H],
      ];
      fillPolygon(plate, poly, SKIRT_COLOUR);
      const name = `f${String(i).padStart(4, '0')}.png`;
      const path = join(framesDir, name);
      plate.writePng(path);
      plates.push({ name: path, plate });
    }

    const posePath = join(dir, 'standin.pose.json');
    const poseText = makePoseForHip((i) => analyticalHipNorm(i) * HIP_W_PX, FRAMES_COUNT, W, H, HIP_W_PX / 2);
    writeFileSync(posePath, poseText);
    const seq = readPoseSequence(poseText, posePath);
    const windows = parseWindows('0.5-4.5') as Array<{ name: string; from: number; to: number }>;

    // Analytical reference figures computed directly from `analyticalHipNorm` and `analyticalHemNorm`:
    const f0 = Math.round(0.5 * FPS);
    const f1 = Math.round(4.5 * FPS);
    const hipTrue = Array.from({ length: FRAMES_COUNT }, (_, i) => analyticalHipNorm(i));
    const hemTrue = Array.from({ length: FRAMES_COUNT }, (_, i) => analyticalHemNorm(i));
    const figTrue = clothFigures(hipTrue, hemTrue, f0, f1, CLOTH.stroke);

    // Measure the drawn public stand-in via `measureFramesCloth`:
    const measured = measureFramesCloth(plates, seq, posePath, framesDir, { alphaMin: 16, windows });
    const winMeas = measured.windows[0]!;

    // Per-frame error between rasterised pixels (`1 / 60 px` = `0.0167` hip widths per pixel) and continuous curve:
    const maxHipErr = Math.max(...measured.doc.frames.map((f, i) => Math.abs(f.hip_x - hipTrue[i]!)));
    const maxHemErr = Math.max(...measured.doc.frames.map((f, i) => Math.abs(f.hem_mid - hemTrue[i]!)));
    const lagErr = Math.abs(winMeas.lag - figTrue.lag);
    const swingErr = Math.abs(winMeas.swingRatio! - figTrue.swingRatio!);
    const overshootErr = Math.abs(winMeas.overshoot! - figTrue.overshoot!);

    console.log(
      `STANDIN_REFERENCE window A (0.5-4.5s, frames ${f0}-${f1 - 1}): ` +
        `analytical lag=${figTrue.lag.toFixed(4)} swing=${figTrue.swingRatio!.toFixed(4)} overshoot=${figTrue.overshoot!.toFixed(4)} | ` +
        `measured lag=${winMeas.lag.toFixed(4)} swing=${winMeas.swingRatio!.toFixed(4)} overshoot=${winMeas.overshoot!.toFixed(4)} | ` +
        `errors: |Δlag|=${lagErr.toFixed(4)}f, |Δswing|=${swingErr.toFixed(4)}, |Δovershoot|=${overshootErr.toFixed(4)}, max|Δhip_x|=${maxHipErr.toFixed(5)}hw, max|Δhem_mid|=${maxHemErr.toFixed(5)}hw`,
    );

    // `writePoseSequence` rounds joint coordinates to 2 decimal places (`0.005 px / 60 px = 8.3e-5 hw`):
    expect(maxHipErr).toBeLessThan(1e-4);
    // 1 px quantisation at 60 px hip width is <= 1/60 = 0.0167 hip widths:
    expect(maxHemErr).toBeLessThan(1 / HIP_W_PX + 1e-4);
    expect(lagErr).toBeLessThan(0.05);
    expect(swingErr).toBeLessThan(0.05);
    expect(overshootErr).toBeLessThan(0.02);
  });

  test('Planted Mutant 2 (sign-flipped xcorrLag) and Planted Mutant 3 (upper-half skirt band in measureRigCloth and measureFramesCloth) go red against Control A', () => {
    const dir = tempDir();
    const { rigPath, mapPath } = makeSkirtRig(dir);
    const f0 = Math.round(0.5 * FPS);
    const f1 = Math.round(4.5 * FPS);
    const hip = Array.from({ length: FRAMES_COUNT }, (_, i) => analyticalHipNorm(i));
    const hem = Array.from({ length: FRAMES_COUNT }, (_, i) => analyticalHemNorm(i));
    const control = clothFigures(hip, hem, f0, f1, CLOTH.stroke);
    expect(control.lag).toBeGreaterThan(1.5);

    // Build Control A's rig and rendered frames so Mutant 2 and Mutant 3 exercise the production readers directly:
    const motion = {
      spec: 'rigc-motion/1',
      archetype: 'wave',
      cut: 'wave',
      easings: {},
      animations: {
        dance: {
          duration: Number((N / FPS).toFixed(5)),
          tracks: [
            {
              bone: 'hip',
              property: 'translate',
              keys: Array.from({ length: FRAMES_COUNT }, (_, i) => ({
                t: Number((i / FPS).toFixed(5)),
                v: [Number((hip[i]! * HIP_W_RIG).toFixed(5)), 0],
              })),
            },
            {
              bone: 'skirt',
              property: 'translate',
              keys: Array.from({ length: FRAMES_COUNT }, (_, i) => ({
                t: Number((i / FPS).toFixed(5)),
                v: [Number(((hem[i]! - hip[i]!) * HIP_W_RIG).toFixed(5)), 0],
              })),
            },
          ],
        },
      },
    };
    const g = gate(rigPath, motion, join(dir, 'build-mut'), 'spine');
    expect(g.green, g.fails.join('\n')).toBe(true);
    const doc = readBuild(g.build);
    const map = readMap(readFileSync(mapPath, 'utf8'), mapPath);
    const windows = parseWindows('0.5-4.5') as Array<{ name: string; from: number; to: number }>;

    // Mutant 2: plant `xcorrLag` (`sign = -1`) and `measureRigCloth` (`plant: { lagSign: -1 }`) so Control A goes red:
    const dh = gradient(gaussSmooth(hip)).slice(f0, f1);
    const de = gradient(gaussSmooth(hem)).slice(f0, f1);
    expect(xcorrLag(dh, de, CLOTH.lagFrom, CLOTH.lagTo, 1).lag).toBeCloseTo(control.lag, 6);
    const flippedLag = xcorrLag(dh, de, CLOTH.lagFrom, CLOTH.lagTo, -1);
    expect(flippedLag.lag).toBeLessThan(0);
    expect(Math.abs(flippedLag.lag - control.lag)).toBeGreaterThan(3);
    const rigMut2 = measureRigCloth(doc, map, mapPath, {
      rigWhere: g.build,
      animation: 'dance',
      skirtSlots: ['skirt'],
      fps: FPS,
      windows,
      plant: { lagSign: -1 },
    });
    expect(rigMut2.windows[0]!.lag).toBeLessThan(0);
    expect(Math.abs(rigMut2.windows[0]!.lag - control.lag)).toBeGreaterThan(3);

    // Mutant 3: plant `half = 'upper'` in `measureSkirtTriangles`, `measureSkirtPlate`, `measureRigCloth` (Mode 1),
    // and `measureFramesCloth` (Mode 2) on Control A so both Mode 1 and Mode 2 go red against `control.swingRatio`:
    const rigUpper = measureRigCloth(doc, map, mapPath, {
      rigWhere: g.build,
      animation: 'dance',
      skirtSlots: ['skirt'],
      fps: FPS,
      windows,
      plant: { half: 'upper' },
    });
    expect(Math.abs(rigUpper.windows[0]!.swingRatio! - control.swingRatio!)).toBeGreaterThan(0.4);

    // Also render Control A's isolated skirt frames and run Mode 2 (`measureFramesCloth`) with `plant: { half: 'upper' }`:
    const renderOut = join(dir, 'render-mut');
    const ren = runRigc(['render', '--candidate', g.build, '--animation', 'dance', '--slot', 'skirt', '--fps', String(FPS), '--out', renderOut]);
    expect(ren.status, ren.out).toBe(0);
    const framesSidecar = JSON.parse(readFileSync(join(renderOut, 'frames.json'), 'utf8')) as {
      viewport: { x: number; y: number; width: number; height: number; scale: number; pixelWidth: number; pixelHeight: number };
      sets: Array<{ animation: string; dir: string }>;
    };
    const setDir = resolve(dirname(join(renderOut, 'frames.json')), framesSidecar.sets.find((s) => s.animation === 'dance')!.dir);
    const vp = framesSidecar.viewport;
    const pngs = readdirSync(setDir).filter((f) => f.toLowerCase().endsWith('.png') && !/contact|sheet/i.test(f)).sort();
    const plates = pngs.map((f) => {
      const p = join(setDir, f);
      return { name: p, plate: readPlate(p) };
    });
    const posePath = join(dir, 'pose-mut.json');
    const hipHalfPx = 15 * vp.scale;
    const framesPose = Array.from({ length: FRAMES_COUNT }, (_, i) => {
      const wx = hip[i]! * HIP_W_RIG;
      const cx = (wx - vp.x) * vp.scale;
      const cy = (vp.y + vp.height - 200) * vp.scale;
      const joints: Record<string, { state: 'observed'; at: Pt; score: number }> = {
        nose: { state: 'observed', at: [cx, cy - 180 * vp.scale], score: 0.99 },
        neck: { state: 'observed', at: [cx, cy - 150 * vp.scale], score: 0.99 },
        r_eye: { state: 'observed', at: [cx - 6 * vp.scale, cy - 185 * vp.scale], score: 0.99 },
        l_eye: { state: 'observed', at: [cx + 6 * vp.scale, cy - 185 * vp.scale], score: 0.99 },
        r_ear: { state: 'observed', at: [cx - 12 * vp.scale, cy - 180 * vp.scale], score: 0.99 },
        l_ear: { state: 'observed', at: [cx + 12 * vp.scale, cy - 180 * vp.scale], score: 0.99 },
        r_shoulder: { state: 'observed', at: [cx - 30 * vp.scale, cy - 140 * vp.scale], score: 0.99 },
        r_elbow: { state: 'observed', at: [cx - 40 * vp.scale, cy - 70 * vp.scale], score: 0.99 },
        r_wrist: { state: 'observed', at: [cx - 45 * vp.scale, cy - 10 * vp.scale], score: 0.99 },
        l_shoulder: { state: 'observed', at: [cx + 30 * vp.scale, cy - 140 * vp.scale], score: 0.99 },
        l_elbow: { state: 'observed', at: [cx + 40 * vp.scale, cy - 70 * vp.scale], score: 0.99 },
        l_wrist: { state: 'observed', at: [cx + 45 * vp.scale, cy - 10 * vp.scale], score: 0.99 },
        r_hip: { state: 'observed', at: [cx - hipHalfPx, cy], score: 0.99 },
        r_knee: { state: 'observed', at: [cx - hipHalfPx, cy + 80 * vp.scale], score: 0.99 },
        r_ankle: { state: 'observed', at: [cx - hipHalfPx, cy + 150 * vp.scale], score: 0.99 },
        l_hip: { state: 'observed', at: [cx + hipHalfPx, cy], score: 0.99 },
        l_knee: { state: 'observed', at: [cx + hipHalfPx, cy + 80 * vp.scale], score: 0.99 },
        l_ankle: { state: 'observed', at: [cx + hipHalfPx, cy + 150 * vp.scale], score: 0.99 },
      };
      return { t: Number((i / FPS).toFixed(5)), people: [{ id: 'a', joints }] };
    });
    const seq = readPoseSequence(
      JSON.stringify({
        spec: 'rig-pose-sequence/1',
        space: { units: 'picture-px', origin: 'top-left', y: 'down' },
        width: vp.pixelWidth,
        height: vp.pixelHeight,
        source: 'render-mut',
        frames: framesPose,
      }),
      posePath,
    );
    const framesLower = measureFramesCloth(plates, seq, posePath, setDir, { alphaMin: 16, windows });
    const framesUpper = measureFramesCloth(plates, seq, posePath, setDir, { alphaMin: 16, windows, plant: { half: 'upper' } });
    expect(Math.abs(framesLower.windows[0]!.swingRatio! - control.swingRatio!)).toBeLessThan(0.1);
    expect(Math.abs(framesUpper.windows[0]!.swingRatio! - control.swingRatio!)).toBeGreaterThan(0.4);
  }, 60_000);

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
