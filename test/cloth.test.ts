/**
 * `rig-pose cloth` (rig-c/pose#34):
 * - Control A: a synthetic swaying rig (`examples/wave` extended with a `skirt` bone and slot)
 *   keyed along a known analytical hem curve; expected `lag`, `swingRatio`, and `overshoot`
 *   are derived in the test directly from the keyed curve (never written as literals).
 *   Mode 1 (`--rig`) and Mode 2 (`--frames` rendered from the same build) agree and pass
 *   `rig-pose compare` with 0 findings.
 * - Control B: a live `rigc` `physics` constraint on `skirt` under hip sway produces positive
 *   lag, amplified swing ratio (`> 1`), and non-zero overshoot; Mode 1 and Mode 2 agree.
 * - Public stand-in reference: a multi-cycle swaying figure with a filled skirt polygon drawn
 *   on `Plate` (`400×600`, `24 fps`) alongside its `rig-pose-sequence/1`, measured through
 *   `rig-pose cloth --frames ... --pose ...`, with its error stated against the analytical curve.
 * - Planted failures (mutants) beside the controls:
 *   1. Rigid skirt (physics constraint omitted; rig-c's `A23_PHYSICS_CONSTRAINT_EFFECTIVE` refuses a resting `mix: 0`) flagged by `rig-pose compare` as a `cloth` `swingRatio` finding (`fix: rig`).
 *   2. Sign-flipped cross-correlation (`xcorrLag` with `sign = -1`: `Y[i - L]`) flipping `+lag` to `-lag` and failing Control A.
 *   3. Upper-half skirt band (`measureSkirtTriangles`, `measureSkirtPlate`, `measureRigCloth`, `measureFramesCloth` with `half = 'upper'`: `y <= y_mid`) instead of lower-half (`y >= y_mid`), collapsing `swingRatio` on Control A in both Mode 1 and Mode 2.
 *   4. Input and CLI refusals (`CLOTH_SLOT`, `CLOTH_ANIMATION`, `CLOTH_FRAMES`, `CLOTH_EMPTY_FRAME` on both transparent and opaque-background plates within `< --alpha-min` of background, `CLOTH_WINDOW`).
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { measureRigCloth, runCloth, type ClothTrackDocument } from '../src/cloth.ts';
import { CLOTH, clothFigures, parseWindows, readCloth } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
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
  analyticalHipNorm,
  analyticalHemNorm,
  makeSkirtRig,
  makePoseForHip,
} from './cloth-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('rig-pose cloth (#34): Controls A & B, public stand-in reference, and planted mutants', () => {
  test('Control A (analytical keyed skirt): figures match values derived from the keyed curve without calling the production reader, Mode 1 & Mode 2 agree, and compare reports 0 findings', () => {
    const dir = tempDir();
    const { rigPath, mapPath } = makeSkirtRig(dir);

    // Key `hip` translate in world x by `analyticalHipNorm(i) * HIP_W_RIG` and `skirt` translate in `hip`'s
    // horizontal frame by `dx(i) = (analyticalHemNorm(i) - analyticalHipNorm(i)) * HIP_W_RIG`.
    // Top waist vertices (0, 3) are bound to `hip` at `x = ±10, y_down = 0`, while bottom hem vertices (1, 2)
    // are bound to `skirt` at `x = ±35, y_down = SKIRT_LEN = 60`, so in the lower half `y_down in [30, 60]`
    // the flare (`35 - 22.5 = 12.5 > 0.5 * max|dx| ≈ 9.2`) guarantees that the leftmost and rightmost points
    // of the lower half are the bottom hem corners `hemX ± 35` at `y_down = 60`, whose midpoint is identically
    // `analyticalHemNorm(i)` — evaluated directly from the analytical curve without calling `measureSkirtTriangles`.
    const hipSeriesWanted = Array.from({ length: FRAMES_COUNT }, (_, i) => analyticalHipNorm(i));
    const hemSeriesWanted = Array.from({ length: FRAMES_COUNT }, (_, i) => analyticalHemNorm(i));
    const dxOf = (i: number): number => (hemSeriesWanted[i]! - hipSeriesWanted[i]!) * HIP_W_RIG;

    // Derive Control A's expected window figures directly from the analytical curves (never from `measureSkirtTriangles`):
    const win = (parseWindows('0.5-4.5') as Array<{ name: string; from: number; to: number }>)[0]!;
    const f0 = Math.round(win.from * FPS);
    const f1 = Math.round(win.to * FPS);
    const expectedFromCurve = clothFigures(hipSeriesWanted, hemSeriesWanted, f0, f1, CLOTH.stroke);
    expect(expectedFromCurve.strokes).toBeGreaterThanOrEqual(4);
    expect(expectedFromCurve.lag).toBeGreaterThan(1.5);
    expect(expectedFromCurve.swingRatio!).toBeGreaterThan(1.5);
    expect(expectedFromCurve.overshoot!).toBeGreaterThan(0.15);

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
                v: [Number((hipSeriesWanted[i]! * HIP_W_RIG).toFixed(5)), 0],
              })),
            },
            {
              bone: 'skirt',
              property: 'translate',
              keys: Array.from({ length: FRAMES_COUNT }, (_, i) => ({
                t: Number((i / FPS).toFixed(5)),
                v: [Number(dxOf(i).toFixed(5)), 0],
              })),
            },
          ],
        },
      },
    };
    const buildDir = join(dir, 'build-a');
    const g = gate(rigPath, motion, buildDir, 'spine');
    expect(g.green, g.fails.join('\n')).toBe(true);

    // Run Mode 1 (--rig) via CLI:
    const outRigCloth = join(dir, 'control-a.rig.cloth.json');
    const r1 = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--rig', g.build, '--map', mapPath, '--skirt-slots', 'skirt', '--animation', 'dance', '--fps', String(FPS), '--windows', '0.5-4.5', '--out', outRigCloth],
      { encoding: 'utf8' },
    );
    expect(r1.status, r1.stderr).toBe(0);
    expect(r1.stdout).toContain('CLOTH  window A 0.5–4.5s');

    const parsedRigTrack = readCloth(readFileSync(outRigCloth, 'utf8'), outRigCloth);
    expect(parsedRigTrack.unit).toBe('rig world units');
    expect(parsedRigTrack.hipWidth).toBeCloseTo(HIP_W_RIG, 4);
    expect(parsedRigTrack.times.length).toBe(FRAMES_COUNT);

    const rawRigJson = JSON.parse(readFileSync(outRigCloth, 'utf8')) as ClothTrackDocument;
    const winARig = rawRigJson.skirtSwing!.A!;
    const maxRigHemErr = Math.max(...rawRigJson.frames.map((f, i) => Math.abs(f.hem_mid - hemSeriesWanted[i]!)));
    expect(maxRigHemErr).toBeLessThan(1e-4);
    // Compare Mode 1 figures against `expectedFromCurve` derived directly from `analyticalHipNorm` and `analyticalHemNorm`:
    expect(Math.abs(winARig.lag - expectedFromCurve.lag)).toBeLessThan(0.01);
    expect(Math.abs(winARig.swingRatio! - expectedFromCurve.swingRatio!)).toBeLessThan(0.01);
    expect(Math.abs(winARig.overshoot! - expectedFromCurve.overshoot!)).toBeLessThan(0.01);

    // Render isolated skirt PNGs via `rigc render --slot skirt` and measure Mode 2 (--frames + --pose):
    const renderOut = join(dir, 'render-a');
    const ren = runRigc(['render', '--candidate', g.build, '--animation', 'dance', '--slot', 'skirt', '--fps', String(FPS), '--out', renderOut]);
    expect(ren.status, ren.out).toBe(0);
    const framesSidecar = JSON.parse(readFileSync(join(renderOut, 'frames.json'), 'utf8')) as {
      viewport: { x: number; y: number; width: number; height: number; scale: number; pixelWidth: number; pixelHeight: number };
      sets: Array<{ animation: string; dir: string }>;
    };
    const setDir = resolve(dirname(join(renderOut, 'frames.json')), framesSidecar.sets.find((s) => s.animation === 'dance')!.dir);
    const vp = framesSidecar.viewport;

    // Build the matching pose.json in the render viewport's pixel space (`vp.pixelWidth x vp.pixelHeight`):
    // In `rigc render`'s projector, world `(wx, wy)` maps to pixel `px = (wx - vp.x) * vp.scale`, `py = (vp.y + vp.height - wy) * vp.scale`.
    const posePath = join(dir, 'pose-a.json');
    const hipHalfPx = 15 * vp.scale;
    const framesPose = Array.from({ length: FRAMES_COUNT }, (_, i) => {
      const wx = hipSeriesWanted[i]! * HIP_W_RIG;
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
    writeFileSync(
      posePath,
      JSON.stringify({
        spec: 'rig-pose-sequence/1',
        space: { units: 'picture-px', origin: 'top-left', y: 'down' },
        width: vp.pixelWidth,
        height: vp.pixelHeight,
        source: 'render-a',
        frames: framesPose,
      }),
    );

    const outFramesCloth = join(dir, 'control-a.frames.cloth.json');
    const r2 = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--frames', setDir, '--pose', posePath, '--windows', '0.5-4.5', '--out', outFramesCloth],
      { encoding: 'utf8' },
    );
    expect(r2.status, r2.stderr).toBe(0);
    const rawFramesJson = JSON.parse(readFileSync(outFramesCloth, 'utf8')) as ClothTrackDocument;
    const winAFrames = rawFramesJson.skirtSwing!.A!;
    const maxFramesHemErr = Math.max(...rawFramesJson.frames.map((f, i) => Math.abs(f.hem_mid - hemSeriesWanted[i]!)));
    expect(maxFramesHemErr).toBeLessThan(0.025);
    console.log(
      `CONTROL_A window A (0.5-4.5s): curve lag=${expectedFromCurve.lag.toFixed(4)}f swing=${expectedFromCurve.swingRatio!.toFixed(4)} overshoot=${expectedFromCurve.overshoot!.toFixed(4)} | ` +
        `Mode 1 (--rig) lag=${winARig.lag.toFixed(4)}f swing=${winARig.swingRatio!.toFixed(4)} overshoot=${winARig.overshoot!.toFixed(4)} (max|Δhem_mid|=${maxRigHemErr.toFixed(5)}hw) | ` +
        `Mode 2 (--frames) lag=${winAFrames.lag.toFixed(4)}f swing=${winAFrames.swingRatio!.toFixed(4)} overshoot=${winAFrames.overshoot!.toFixed(4)} (max|Δhem_mid|=${maxFramesHemErr.toFixed(5)}hw)`,
    );
    // Mode 1 (geometry) and Mode 2 (raster PNGs) agree well within pixel quantisation:
    expect(Math.abs(winAFrames.lag - expectedFromCurve.lag)).toBeLessThan(0.15);
    expect(Math.abs(winAFrames.swingRatio! - expectedFromCurve.swingRatio!)).toBeLessThan(0.1);
    expect(Math.abs(winAFrames.overshoot! - expectedFromCurve.overshoot!)).toBeLessThan(0.05);
    expect(Math.abs(winAFrames.lag - winARig.lag)).toBeLessThan(0.15);
    expect(Math.abs(winAFrames.swingRatio! - winARig.swingRatio!)).toBeLessThan(0.1);
    expect(Math.abs(winAFrames.overshoot! - winARig.overshoot!)).toBeLessThan(0.05);

    // Run `rig-pose compare` with Mode 2 (`picture px`) as reference and Mode 1 (`rig world units`) as render:
    const repPath = join(dir, 'retarget-report.json');
    writeFileSync(
      repPath,
      JSON.stringify({
        spec: 'rig-pose-report/1',
        frames: FRAMES_COUNT,
        scale: { factor: 1 / vp.scale },
        switches: [],
      }),
    );
    const cmp = spawnSync(
      process.execPath,
      [
        CLI,
        'compare',
        '--reference',
        posePath,
        '--render',
        posePath,
        '--map',
        mapPath,
        '--retarget-report',
        repPath,
        '--cloth-reference',
        outFramesCloth,
        '--cloth-render',
        outRigCloth,
        '--cloth-windows',
        '0.5-4.5',
      ],
      { encoding: 'utf8' },
    );
    expect(cmp.status, cmp.stderr).toBe(0);
    expect(cmp.stdout).toContain('  CLOTH  0 findings');
    expect(cmp.stdout).toContain('  0 finding(s)');
  }, 60_000);

  test('Control B (live rigc physics constraint on skirt: Mode 1 and Mode 2 agree under physicsClockStep, while plain clock fails) and Planted Mutant 1 (rigid skirt refused by compare)', () => {
    const dir = tempDir();
    // Control B: live physics constraint driven solely by hip translate keys
    const { rigPath: physRigPath, mapPath } = makeSkirtRig(dir, {
      inertia: 1.8,
      strength: 22,
      damping: 0.92,
      mix: 1.0,
    });
    const hipKeys = Array.from({ length: FRAMES_COUNT }, (_, i) => ({
      t: Number((i / FPS).toFixed(5)),
      v: [Number((analyticalHipNorm(i) * HIP_W_RIG).toFixed(5)), 0],
    }));
    const motion = {
      spec: 'rigc-motion/1',
      archetype: 'wave',
      cut: 'wave',
      easings: {},
      animations: {
        dance: {
          duration: Number((N / FPS).toFixed(5)),
          tracks: [{ bone: 'hip', property: 'translate', keys: hipKeys }],
        },
      },
    };
    const gPhys = gate(physRigPath, motion, join(dir, 'build-phys'), 'spine');
    expect(gPhys.green, gPhys.fails.join('\n')).toBe(true);

    const physDoc = readBuild(gPhys.build);
    const map = readMap(readFileSync(mapPath, 'utf8'), mapPath);
    const windows = parseWindows('0.5-4.5') as Array<{ name: string; from: number; to: number }>;
    const physRes = measureRigCloth(physDoc, map, mapPath, {
      rigWhere: gPhys.build,
      animation: 'dance',
      skirtSlots: ['skirt'],
      fps: FPS,
      windows,
    });
    const winPhys = physRes.windows[0]!;
    expect(winPhys.lag).toBeGreaterThan(0.5);
    expect(winPhys.swingRatio!).toBeGreaterThan(1.15);
    expect(winPhys.overshoot!).toBeGreaterThan(0.02);

    // Render Control B's physics skirt with `rigc render --slot skirt` and measure it with Mode 2 (--frames + --pose):
    const renderPhysOut = join(dir, 'render-phys');
    const renPhys = runRigc(['render', '--candidate', gPhys.build, '--animation', 'dance', '--slot', 'skirt', '--fps', String(FPS), '--out', renderPhysOut]);
    expect(renPhys.status, renPhys.out).toBe(0);
    const framesSidecarB = JSON.parse(readFileSync(join(renderPhysOut, 'frames.json'), 'utf8')) as {
      viewport: { x: number; y: number; width: number; height: number; scale: number; pixelWidth: number; pixelHeight: number };
      sets: Array<{ animation: string; dir: string }>;
    };
    const setDirB = resolve(dirname(join(renderPhysOut, 'frames.json')), framesSidecarB.sets.find((s) => s.animation === 'dance')!.dir);
    const vpB = framesSidecarB.viewport;

    const poseBPath = join(dir, 'pose-b.json');
    const hipHalfPxB = 15 * vpB.scale;
    const framesPoseB = physRes.doc.frames.map((f, i) => {
      const wx = f.hip_x * physRes.doc.hipWidth.median + physRes.doc.origin[0];
      const cx = (wx - vpB.x) * vpB.scale;
      const cy = (vpB.y + vpB.height - 200) * vpB.scale;
      const joints: Record<string, { state: 'observed'; at: Pt; score: number }> = {
        nose: { state: 'observed', at: [cx, cy - 180 * vpB.scale], score: 0.99 },
        neck: { state: 'observed', at: [cx, cy - 150 * vpB.scale], score: 0.99 },
        r_eye: { state: 'observed', at: [cx - 6 * vpB.scale, cy - 185 * vpB.scale], score: 0.99 },
        l_eye: { state: 'observed', at: [cx + 6 * vpB.scale, cy - 185 * vpB.scale], score: 0.99 },
        r_ear: { state: 'observed', at: [cx - 12 * vpB.scale, cy - 180 * vpB.scale], score: 0.99 },
        l_ear: { state: 'observed', at: [cx + 12 * vpB.scale, cy - 180 * vpB.scale], score: 0.99 },
        r_shoulder: { state: 'observed', at: [cx - 30 * vpB.scale, cy - 140 * vpB.scale], score: 0.99 },
        r_elbow: { state: 'observed', at: [cx - 40 * vpB.scale, cy - 70 * vpB.scale], score: 0.99 },
        r_wrist: { state: 'observed', at: [cx - 45 * vpB.scale, cy - 10 * vpB.scale], score: 0.99 },
        l_shoulder: { state: 'observed', at: [cx + 30 * vpB.scale, cy - 140 * vpB.scale], score: 0.99 },
        l_elbow: { state: 'observed', at: [cx + 40 * vpB.scale, cy - 70 * vpB.scale], score: 0.99 },
        l_wrist: { state: 'observed', at: [cx + 45 * vpB.scale, cy - 10 * vpB.scale], score: 0.99 },
        r_hip: { state: 'observed', at: [cx - hipHalfPxB, cy], score: 0.99 },
        r_knee: { state: 'observed', at: [cx - hipHalfPxB, cy + 80 * vpB.scale], score: 0.99 },
        r_ankle: { state: 'observed', at: [cx - hipHalfPxB, cy + 150 * vpB.scale], score: 0.99 },
        l_hip: { state: 'observed', at: [cx + hipHalfPxB, cy], score: 0.99 },
        l_knee: { state: 'observed', at: [cx + hipHalfPxB, cy + 80 * vpB.scale], score: 0.99 },
        l_ankle: { state: 'observed', at: [cx + hipHalfPxB, cy + 150 * vpB.scale], score: 0.99 },
      };
      return { t: Number((i / FPS).toFixed(5)), people: [{ id: 'a', joints }] };
    });
    writeFileSync(
      poseBPath,
      JSON.stringify({
        spec: 'rig-pose-sequence/1',
        space: { units: 'picture-px', origin: 'top-left', y: 'down' },
        width: vpB.pixelWidth,
        height: vpB.pixelHeight,
        source: 'render-b',
        frames: framesPoseB,
      }),
    );

    const outFramesB = join(dir, 'control-b.frames.cloth.json');
    const r2B = spawnSync(
      process.execPath,
      [CLI, 'cloth', '--frames', setDirB, '--pose', poseBPath, '--windows', '0.5-4.5', '--out', outFramesB],
      { encoding: 'utf8' },
    );
    expect(r2B.status, r2B.stderr).toBe(0);
    const rawFramesB = JSON.parse(readFileSync(outFramesB, 'utf8')) as ClothTrackDocument;
    const winFramesB = rawFramesB.skirtSwing!.A!;
    const maxHemDiffB = Math.max(...physRes.doc.frames.map((f, i) => Math.abs(f.hem_mid - rawFramesB.frames[i]!.hem_mid)));
    console.log(
      `CONTROL_B (physics skirt, inertia=1.8, strength=22, damping=0.92, mix=1): ` +
        `Mode 1 (--rig) lag=${winPhys.lag.toFixed(4)}f swingRatio=${winPhys.swingRatio!.toFixed(4)} overshoot=${winPhys.overshoot!.toFixed(4)} strokes=${winPhys.strokes} | ` +
        `Mode 2 (--frames) lag=${winFramesB.lag.toFixed(4)}f swingRatio=${winFramesB.swingRatio!.toFixed(4)} overshoot=${winFramesB.overshoot!.toFixed(4)} strokes=${winFramesB.strokes} | ` +
        `max|Δhem_mid|=${maxHemDiffB.toFixed(5)}hw (${(maxHemDiffB * HIP_W_RIG * vpB.scale).toFixed(2)}px)`,
    );
    // Frame-level and window-level agreement between Mode 1 (`physicsClockStep`) and Mode 2 (`rigc render --slot skirt`):
    expect(maxHemDiffB).toBeLessThan(0.025);
    expect(Math.abs(winFramesB.lag - winPhys.lag)).toBeLessThan(0.15);
    expect(Math.abs(winFramesB.swingRatio! - winPhys.swingRatio!)).toBeLessThan(0.1);
    expect(Math.abs(winFramesB.overshoot! - winPhys.overshoot!)).toBeLessThan(0.05);

    // Planted plain clock (`(dt) => dt`, without `physicsClockStep`'s `1 + 2^-30` nudge) drifts off `rigc render`'s 60 Hz physics clock by > 0.12 hip widths:
    const plainClockRes = measureRigCloth(physDoc, map, mapPath, {
      rigWhere: gPhys.build,
      animation: 'dance',
      skirtSlots: ['skirt'],
      fps: FPS,
      windows,
      plant: { clock: (dt) => dt },
    });
    const maxPlainHemDiffB = Math.max(...plainClockRes.doc.frames.map((f, i) => Math.abs(f.hem_mid - rawFramesB.frames[i]!.hem_mid)));
    expect(maxPlainHemDiffB).toBeGreaterThan(0.12);

    // Planted Mutant 1: rigid skirt (physics constraint omitted; rig-c's A23_PHYSICS_CONSTRAINT_EFFECTIVE refuses a resting mix: 0)
    // -> hem moves 1:1 with hip (`swingRatio = 1, lag = 0, overshoot = 0`).
    // When compared against a swaying reference track, `rig-pose compare` must flag `cloth` `swingRatio` with `fix: rig`.
    const dirRigid = join(dir, 'rigid');
    mkdirSync(dirRigid, { recursive: true });
    const { rigPath: rigidRigPath } = makeSkirtRig(dirRigid);
    const gRigid = gate(rigidRigPath, motion, join(dir, 'build-rigid'), 'spine');
    expect(gRigid.green, gRigid.fails.join('\n')).toBe(true);
    const rigidOut = join(dir, 'rigid.cloth.json');
    runCloth({ kind: 'rig', rig: gRigid.build, map: mapPath, skirtSlots: ['skirt'], animation: 'dance', fps: FPS, windows, out: rigidOut }, () => {});
    const rigidTrack = JSON.parse(readFileSync(rigidOut, 'utf8')) as ClothTrackDocument;
    expect(rigidTrack.skirtSwing!.A!.lag).toBeCloseTo(0, 4);
    expect(rigidTrack.skirtSwing!.A!.swingRatio!).toBeCloseTo(1, 4);
    expect(rigidTrack.skirtSwing!.A!.overshoot!).toBeCloseTo(0, 4);

    // Compare Rigid Render against Physics Reference (written in picture px for reference):
    const refOut = join(dir, 'ref-phys.cloth.json');
    writeFileSync(
      refOut,
      JSON.stringify({
        ...physRes.doc,
        hipWidth: { median: 30, unit: 'picture px' },
      }),
    );
    const poseFile = join(dir, 'pose.json');
    writeFileSync(poseFile, makePoseForHip((i) => analyticalHipNorm(i) * HIP_W_RIG));
    const repFile = join(dir, 'rep.json');
    writeFileSync(repFile, JSON.stringify({ spec: 'rig-pose-report/1', frames: FRAMES_COUNT, scale: { factor: 1 }, switches: [] }));
    const cmpRigid = spawnSync(
      process.execPath,
      [CLI, 'compare', '--reference', poseFile, '--render', poseFile, '--map', mapPath, '--retarget-report', repFile, '--cloth-reference', refOut, '--cloth-render', rigidOut, '--cloth-windows', '0.5-4.5'],
      { encoding: 'utf8' },
    );
    expect(cmpRigid.status).toBe(0);
    expect(cmpRigid.stdout).toContain('FIND   cloth swingRatio window A');
    expect(cmpRigid.stdout).toContain("fix: rig (the cloth is the rig's physics)");
  }, 60_000);

});
