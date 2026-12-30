import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Plate, type RGBA } from '@rig-c/core/plate';
import { clean } from '../src/clean.ts';
import { readPoseSequence, writePoseSequence } from '../src/pose.ts';

export const ROOT = join(import.meta.dir, '..');
export const CLI = join(ROOT, 'cli.ts');
export const FPS = 24;
export const N = 120; // 5.0 s at 24 fps -> 121 frames (i = 0..120)
export const FRAMES_COUNT = N + 1;
export const HIP_W_RIG = 30; // leg_r0 (-15, 0) to leg_l0 (+15, 0) on wave rig
export const SKIRT_LEN = 60; // skirt bone length down from hip

export type Pt = [number, number];

export const made: string[] = [];
export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-cloth-test-'));
  made.push(d);
  return d;
}

/** Fill a convex or simple polygon on `plate` using even-odd scanlines. */
export function fillPolygon(plate: Plate, pts: readonly Pt[], colour: RGBA): void {
  const ys = pts.map((p) => p[1]);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(plate.height - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) {
    const xs: number[] = [];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k]!;
      const b = pts[(k + 1) % pts.length]!;
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
        xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xStart = Math.max(0, Math.round(xs[k]!));
      const xEnd = Math.min(plate.width - 1, Math.round(xs[k + 1]!));
      for (let x = xStart; x <= xEnd; x++) plate.set(x, y, colour);
    }
  }
}

/**
 * Analytical curve for Control A and the public stand-in reference:
 * - Hip sways sinusoidally in hip widths: `hipNorm(i) = A_hip * sin(omega * i)`
 * - Period is 32 frames (`0.75 Hz` at `24 fps`) so turnaround peaks land on exact integer frames (`8, 24, 40, 56, 72, 88, 104`).
 * - Hem follows `lagFrames` later with gain `gain` plus a quadrature carry after each stroke turn:
 *   `hemNorm(i) = gain * A_hip * sin(omega * (i - lagFrames)) - carryAmp * cos(omega * (i - lagFrames))`
 * Everything is evaluated from this function so tests derive expected figures from it directly.
 */
export const OMEGA = (2 * Math.PI) / 32; // period = 32 frames (0.75 Hz at 24 fps)
const AMP_HIP = 0.5; // 0.5 hip widths (peak-to-peak 1.0 hip width > 0.2 stroke threshold)
const LAG_FRAMES = 3;
const GAIN = 2.0;
const CARRY_AMP = 0.22;

export function analyticalHipNorm(i: number): number {
  return AMP_HIP * Math.sin(OMEGA * i);
}

export function analyticalHemNorm(i: number): number {
  // Primary delayed swing + quadrature carry that continues after hip turnaround
  return GAIN * AMP_HIP * Math.sin(OMEGA * (i - LAG_FRAMES)) - CARRY_AMP * Math.cos(OMEGA * (i - LAG_FRAMES));
}

/** Build a rig spec extending `examples/wave/rig/rig.json` with a `skirt` bone, `skirt` mesh slot, and optional physics constraint. */
export function makeSkirtRig(
  dir: string,
  physics?: { inertia: number; strength: number; damping: number; mix: number },
): { rigPath: string; mapPath: string } {
  const rigDir = join(dir, 'rig');
  mkdirSync(join(rigDir, 'images'), { recursive: true });
  const img = new Plate(80, 80);
  img.rect(0, 0, 80, 80, [220, 70, 90, 255]);
  img.writePng(join(rigDir, 'images', 'skirt.png'));

  const waveRig = JSON.parse(readFileSync(join(ROOT, 'examples', 'wave', 'rig', 'rig.json'), 'utf8')) as {
    bones: Array<Record<string, unknown>>;
  };
  const bones = [
    ...waveRig.bones,
    { name: 'skirt', parent: 'hip', x: 0, y: 0, rotation: -90, length: SKIRT_LEN },
  ];
  const slots = [{ name: 'skirt', bone: 'skirt', attachment: 'skirt' }];
  // Flared A-line skirt mesh: top edge (vertices 0, 3) weighted to `hip` at y=0, x=±10; bottom hem (vertices 1, 2) weighted to `skirt` tip at x=SKIRT_LEN, y=±35.
  // In `skirt` bone local space (rotation -90°, so +x points straight down and +y points right in Spine world):
  const skins = {
    default: {
      skirt: {
        skirt: {
          type: 'mesh',
          image: 'skirt.png',
          uvs: [0, 0, 0, 1, 1, 1, 1, 0],
          triangles: [0, 1, 2, 0, 2, 3],
          hull: 4,
          weights: [
            [{ bone: 'hip', x: -10, y: 0, weight: 1 }],
            [{ bone: 'skirt', x: SKIRT_LEN, y: -35, weight: 1 }],
            [{ bone: 'skirt', x: SKIRT_LEN, y: 35, weight: 1 }],
            [{ bone: 'hip', x: 10, y: 0, weight: 1 }],
          ],
        },
      },
    },
  };
  const constraints = physics === undefined
    ? []
    : [
        {
          type: 'physics',
          name: 'skirt_phys',
          bone: 'skirt',
          rotate: 1,
          inertia: physics.inertia,
          strength: physics.strength,
          damping: physics.damping,
          mass: 1,
          mix: physics.mix,
        },
      ];
  const rigPath = join(rigDir, 'rig.json');
  writeFileSync(
    rigPath,
    JSON.stringify(
      {
        spec: 'rigc-rig/1',
        name: 'wave',
        images: 'images',
        skeleton: { width: 400, height: 600 },
        bones,
        slots,
        skins,
        ...(constraints.length > 0 ? { constraints } : {}),
      },
      null,
      2,
    ),
  );
  const mapPath = join(dir, 'map.json');
  writeFileSync(mapPath, readFileSync(join(ROOT, 'examples', 'wave', 'map.json'), 'utf8'));
  return { rigPath, mapPath };
}

/**
 * Create a clean `rig-pose-sequence/1` matching a given per-frame `hipX(i)` (in picture px, relative to x=200)
 * with hip width `30 px` (`r_hip` at `hipX - 15`, `l_hip` at `hipX + 15`) and trunk length `75 px`.
 */
export function makePoseForHip(hipWorldX: (i: number) => number, frameCount = FRAMES_COUNT, width = 400, height = 600, hipHalf = 15): string {
  const frames = Array.from({ length: frameCount }, (_, i) => {
    const cx = width / 2 + hipWorldX(i);
    const cy = height - 200;
    const joints: Record<string, { state: 'observed'; at: Pt; score: number }> = {
      nose: { state: 'observed', at: [cx, cy - 180], score: 0.99 },
      neck: { state: 'observed', at: [cx, cy - 150], score: 0.99 },
      r_eye: { state: 'observed', at: [cx - 6, cy - 185], score: 0.99 },
      l_eye: { state: 'observed', at: [cx + 6, cy - 185], score: 0.99 },
      r_ear: { state: 'observed', at: [cx - 12, cy - 180], score: 0.99 },
      l_ear: { state: 'observed', at: [cx + 12, cy - 180], score: 0.99 },
      r_shoulder: { state: 'observed', at: [cx - 30, cy - 140], score: 0.99 },
      r_elbow: { state: 'observed', at: [cx - 40, cy - 70], score: 0.99 },
      r_wrist: { state: 'observed', at: [cx - 45, cy - 10], score: 0.99 },
      l_shoulder: { state: 'observed', at: [cx + 30, cy - 140], score: 0.99 },
      l_elbow: { state: 'observed', at: [cx + 40, cy - 70], score: 0.99 },
      l_wrist: { state: 'observed', at: [cx + 45, cy - 10], score: 0.99 },
      r_hip: { state: 'observed', at: [cx - hipHalf, cy], score: 0.99 },
      r_knee: { state: 'observed', at: [cx - hipHalf, cy + 80], score: 0.99 },
      r_ankle: { state: 'observed', at: [cx - hipHalf, cy + 150], score: 0.99 },
      l_hip: { state: 'observed', at: [cx + hipHalf, cy], score: 0.99 },
      l_knee: { state: 'observed', at: [cx + hipHalf, cy + 80], score: 0.99 },
      l_ankle: { state: 'observed', at: [cx + hipHalf, cy + 150], score: 0.99 },
    };
    return { t: Number((i / FPS).toFixed(5)), people: [{ id: 'a', joints }] };
  });
  const raw = readPoseSequence(
    JSON.stringify({
      spec: 'rig-pose-sequence/1',
      space: { units: 'picture-px', origin: 'top-left', y: 'down' },
      width,
      height,
      source: 'synthetic-cloth-control',
      frames,
    }),
    'synthetic.json',
  );
  // Window 1 (no smoothing) with --hold off preserves exact analytical positions while adding `cleaned`.
  return writePoseSequence(clean(raw, { loop: false, legs: 1, rest: 1, hipsInferred: false, hold: 'off' }, undefined, 'synthetic.json').seq);
}
