import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { measureRigCloth, runCloth, type ClothTrackDocument } from '../src/cloth.ts';
import { parseWindows } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
import { gate, readBuild, runRigc } from '../src/rigc.ts';
import {
  CLI, FPS, N, FRAMES_COUNT, HIP_W_RIG, type Pt, made, tempDir, analyticalHipNorm, makeSkirtRig,
  makePoseForHip,
} from './cloth-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('rig-pose cloth (#34): Controls A & B, public stand-in reference, and planted mutants', () => {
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
