import type { CompiledDocument } from '@rig-c/core/core';
import type { ClothWindow, CLOTH_SPEC } from './compare.ts';

export type CorePhysicsRecord = Extract<NonNullable<CompiledDocument['constraints'][number]['record']>, { kind: 'physics' }>;

export type CorePhysicsTimeline = NonNullable<CompiledDocument['animations'][number]['constraints']['physicsKeyed']>[number];

export interface ClothFrameRow {
  i: number;
  t: number;
  hip_x: number;
  hip_y: number;
  hip_w: number;
  tilt_deg: number;
  hem_mid: number;
  hem_l: number;
  hem_r: number;
  hem_l_y: number;
  hem_r_y: number;
  hem_band_cx: number;
  skirt_cx: number;
  skirt_top: number;
  skirt_bottom: number;
}

export interface ClothSwingWindow {
  name: string;
  t: [number, number];
  frames: [number, number];
  stroke: number;
  lag: number;
  xcorrPeak: number;
  swingRatio: number | null;
  overshoot: number | null;
  strokes: number;
}

export interface ClothTrackDocument {
  spec: typeof CLOTH_SPEC;
  subject: string;
  method: string;
  source: string;
  fps: number;
  frames_count: number;
  units: 'hip-widths';
  hipWidth: { median: number; unit: 'picture px' | 'rig world units' };
  origin: [number, number];
  axes: { x: 'right'; y: 'down' };
  skirtSwing?: Record<string, { t: [number, number]; frames: [number, number]; stroke: number; lag: number; xcorrPeak: number; swingRatio: number | null; overshoot: number | null; strokes: number }>;
  frames: ClothFrameRow[];
}

export interface RigClothArgs {
  kind: 'rig';
  rig: string;
  map: string;
  skirtSlots: string[];
  animation: string;
  fps: number;
  windows?: ClothWindow[];
  out: string;
}

export interface FramesClothArgs {
  kind: 'frames';
  frames: string;
  pose: string;
  person?: string;
  alphaMin: number;
  windows?: ClothWindow[];
  out: string;
}

export type ClothArgs = RigClothArgs | FramesClothArgs;

export interface RawFrame {
  i: number;
  t: number;
  hipX: number;
  hipY: number;
  hipW: number;
  tiltDeg: number;
  hemL: number;
  hemR: number;
  hemLY: number;
  hemRY: number;
  hemBandCx: number;
  skirtCx: number;
  skirtTop: number;
  skirtBottom: number;
}

export type Pt = [number, number];

export interface ClothPlant {
  /** `'upper'` plants the upper-half skirt band (`y <= y_mid`) in place of the lower half (`y >= y_mid`). */
  half?: 'lower' | 'upper';
  /** `-1` plants the sign-flipped cross-correlation (`Y[i - L]`) in `xcorrLag`. */
  lagSign?: 1 | -1;
  /** Custom physics clock step (`dt => dt` plants the unshifted frame clock in place of `physicsClockStep`). */
  clock?: (dt: number) => number;
}

export interface SkirtPhysicsLinkParams {
  inertia: number;
  strength: number;
  damping: number;
  mass: number;
  mix: number;
}

export interface SkirtPhysicsGridEntry {
  family: 'cone' | 'uniform' | 'taper';
  root: SkirtPhysicsLinkParams;
  lower: SkirtPhysicsLinkParams;
}

export interface FittedPhysicsConstraint extends SkirtPhysicsLinkParams {
  name: string;
  bone: string;
  link: number;
}

export interface ClothFitWindowReport {
  t: [number, number];
  frames: [number, number];
  reference: { lag: number; swingRatio: number; overshoot: number };
  fitted: { lag: number; swingRatio: number; overshoot: number };
  bands: { lag: [number, number]; swingRatio: [number, number]; overshoot: [number, number] };
  pass: { lag: boolean; swingRatio: boolean; overshoot: boolean };
}

export interface ClothFitReport {
  slots: string[];
  constraints: Record<string, { bone: string; link: number; inertia: number; strength: number; damping: number; mass: number; mix: number }>;
  family: 'rig' | 'cone' | 'uniform' | 'taper';
  candidate: number;
  evaluated: number;
  foldFree: number;
  score: number;
  passes: number;
  checks: number;
  maxLinkDeg: number;
  folds: { frames: number; worstTriangles: number };
  windows: Record<string, ClothFitWindowReport>;
}

export interface ClothFitResult {
  report: ClothFitReport;
  constraints: FittedPhysicsConstraint[];
  lines: string[];
}

export interface ClothFitPlant {
  /** Skip the fold-free filter during candidate selection so a folding candidate can win. */
  ignoreFolds?: boolean;
}

export interface FitSkirtPhysicsOptions {
  rigWhere: string;
  animation: string;
  skirtSlots?: readonly string[];
  windows?: readonly ClothWindow[];
  retargetScale?: number | null;
  grid?: ReadonlyArray<SkirtPhysicsGridEntry>;
  plant?: ClothFitPlant;
}
