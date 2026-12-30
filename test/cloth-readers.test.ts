import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Plate, readPlate, type RGBA } from '@rig-c/core/plate';
import { measureFramesCloth, measureRigCloth, measureSkirtPlate } from '../src/cloth.ts';
import { CLOTH, clothFigures, gaussSmooth, gradient, parseWindows, xcorrLag } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
import { readPoseSequence } from '../src/pose.ts';
import { gate, readBuild, runRigc } from '../src/rigc.ts';
import { FPS, N, FRAMES_COUNT, HIP_W_RIG, type Pt, made, tempDir, fillPolygon, analyticalHipNorm, analyticalHemNorm, makeSkirtRig, makePoseForHip } from './cloth-fixture.ts';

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
});
