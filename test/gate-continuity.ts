import { readFileSync } from 'node:fs';
import { poseRawAnimation, poseRawSetup, type RawBone } from '@rig-c/core/core';
import { readPoseSequence } from '../src/pose.ts';
import { pointAt } from '../src/map.ts';
import { poseFrames } from '../src/verify.ts';
import { RUN_FLOOR } from '../examples/walk/make-depth.ts';
import { run as groundedRun } from './flight-fixture.ts';
import { DEG, wrap, type TrackSpec, type RefRunOutput } from './gate-fixture.ts';

interface SupportHeightVerdict {
  grounded: number;
  airborne: number;
  worst: number;
  frame: number;
  bone: string;
  failures: string[];
}

/**
 * #375: the generator's true supporting foot against the declared world floor.
 * RUN_FLOOR = -150 in the generator's y-up space (picture y = 400 - Y).
 * --floor 0 translates that plane to world y = 0; it does not estimate a floor
 * from output. L is mean setup thigh-root -> shin-tip distance. Neither the
 * grounded frame set nor the floor depends on report.jumps/supports/floor.
 */
export function checkRunSupport(out: RefRunOutput, posed = poseFrames(
  out.buildDoc, 'dance', readPoseSequence(readFileSync(out.ref.posePath, 'utf8'), 'fixture').frames.map((f) => f.t),
)): SupportHeightVerdict {
  const truth = groundedRun();
  const lengths = new Map(out.buildDoc.bones.map((b) => [b.name, b.length ?? 0]));
  const setup = new Map(poseRawSetup(out.buildDoc).bones.map((b) => [b.name, b]));
  const legLength = ['r', 'l'].map((side) => {
    const root = setup.get(`leg_${side}0`)!;
    const tip = pointAt(setup, lengths, `leg_${side}1:tip`)!;
    return Math.hypot(root.worldX - tip[0], root.worldY - tip[1]);
  }).reduce((a, b) => a + b) / 2;
  const verdict: SupportHeightVerdict = { grounded: 0, airborne: 0, worst: 0, frame: 0, bone: 'none', failures: [] };
  if (posed.length !== truth.length || !(legLength > 0 && Number.isFinite(legLength))) {
    throw new Error(`GATE_SUPPORT_FOOT_HEIGHT: run has ${posed.length} posed frames for ${truth.length} truth frames, setup leg length ${legLength}; require matching frames and a positive finite length`);
  }
  for (let i = 0; i < truth.length; i++) {
    const frame = truth[i]!;
    if (frame.lifted.length === 2) { verdict.airborne++; continue; }
    if (frame.lifted.length !== 1) throw new Error(`GATE_SUPPORT_FOOT_HEIGHT: run truth frame ${i} requires one support or flight`);
    const side = frame.lifted[0] === 'r' ? 'l' : 'r';
    // Guard the fixture's ground truth too: picture y = 400 - RUN_FLOOR.
    if (Math.abs(frame.joints[`${side}_ankle`]![1] - (400 - RUN_FLOOR)) > 1e-9) {
      throw new Error(`GATE_SUPPORT_FOOT_HEIGHT: run truth frame ${i} ankle ${side} is not on generator floor ${RUN_FLOOR}`);
    }
    verdict.grounded++;
    const bone = `leg_${side}1:tip`;
    const tip = pointAt(posed[i]!, lengths, bone);
    const y = tip?.[1] ?? NaN;
    const error = Math.abs(y) / legLength;
    if (error > verdict.worst) { verdict.worst = error; verdict.frame = i; verdict.bone = bone; }
    if (!(error <= 0.01)) verdict.failures.push(
      `GATE_SUPPORT_FOOT_HEIGHT: run bone "${bone}" frame ${i} (generator support ${side}) height ${y.toFixed(6)}, required world floor 0 ± 0.01 L; error ${error.toFixed(6)} L`,
    );
  }
  return verdict;
}

export function trackId(t: TrackSpec): string {
  if (t.bone !== undefined) return `${t.bone}.${t.property}`;
  if (t.slot !== undefined) return `slot:${t.slot}.${t.property}`;
  return t.property;
}

export interface ContinuityVerdict {
  ref: string;
  maxDelta: number;
  maxDeltaWhere: string;
  maxBridgeElbow: number;
  maxBridgeWhere: string;
  maxSwitchDelta: number;
  maxSwitchWhere: string;
  clampSaturations: number;
  foldsStatus: 'PASS' | 'FAIL' | 'SKIP';
  foldedFrames: number | null;
  meshCount: number;
  failures: string[];
}

const DEGENERATE_SHARE = 2 ** -30;

function cross2(xy: readonly number[], triangles: readonly number[], t: number): number {
  const a = triangles[3 * t]! * 2;
  const b = triangles[3 * t + 1]! * 2;
  const c = triangles[3 * t + 2]! * 2;
  return (xy[b]! - xy[a]!) * (xy[c + 1]! - xy[a + 1]!) - (xy[c]! - xy[a]!) * (xy[b + 1]! - xy[a + 1]!);
}

function longestEdge(xy: readonly number[], triangles: readonly number[], t: number): number {
  const ids = [triangles[3 * t]! * 2, triangles[3 * t + 1]! * 2, triangles[3 * t + 2]! * 2] as const;
  let most = 0;
  for (const [i, j] of [
    [0, 1],
    [1, 2],
    [2, 0],
  ] as const) {
    const dx = xy[ids[j]]! - xy[ids[i]]!;
    const dy = xy[ids[j] + 1]! - xy[ids[i] + 1]!;
    most = Math.max(most, Math.hypot(dx, dy));
  }
  return most;
}

function maxMagnitude(xy: readonly number[]): number {
  let most = 0;
  for (const v of xy) most = Math.max(most, Math.abs(v));
  return most;
}

function triSign(xy: readonly number[], triangles: readonly number[], t: number, scale: number): -1 | 0 | 1 {
  const twice = cross2(xy, triangles, t);
  const edge = longestEdge(xy, triangles, t);
  if (edge === 0 || Math.abs(twice) / edge <= DEGENERATE_SHARE * scale) return 0;
  return twice > 0 ? 1 : -1;
}

export interface ContinuityOptions {
  /** Maximum per-frame `|Δ|` (°/frame) allowed across all continuous (non-reindexed) `rotate` frames. */
  deltaCeiling?: number;
  /** Maximum local elbow angle (`|rot|`, °) allowed inside a gesture-set bridge (`< 180°`). */
  bridgeElbowCeiling?: number;
  /** Maximum per-frame `|Δ|` (°/frame) allowed on a support-arm rotate track at an attachment switch frame. */
  switchDeltaCeiling?: number;
}

/**
 * Evaluate standing continuity assertions on one reference output:
 * 1. `GATE_DELTA_CEILING`: per-frame `|Δ|` of every continuous `rotate` track <= `deltaCeiling` (default `45°/f`).
 * 2. `GATE_BRIDGE_ELBOW_INVERT`: elbow local angle (`sleeve_r1.rotate`, `sleeve_l1.rotate`) never
 *    crosses `±180°` (or exceeds `bridgeElbowCeiling`, default `148°`) inside a gesture-set bridge.
 * 3. `GATE_SWITCH_DELTA`: no attachment switch frame with `|Δ|` on the support arm (`sleeve_l0`, `sleeve_l1`)
 *    above `switchDeltaCeiling` (default `25°/f`).
 * 4. `GATE_CLAMP_SATURATION`: clamp saturations at `±20°` on symmetric gesture sets counted (`0` required).
 * 5. `GATE_REFERENCE_FOLDS` (#231): `folds = 0` across all mesh attachments on every posed frame;
 *    a reference with no mesh attachments reports `SKIP` (never counted as a pass).
 */
export function checkContinuity(out: RefRunOutput, opts: ContinuityOptions = {}): ContinuityVerdict {
  const deltaCeiling = opts.deltaCeiling ?? 45;
  const bridgeElbowCeiling = opts.bridgeElbowCeiling ?? 148;
  const switchDeltaCeiling = opts.switchDeltaCeiling ?? 25;
  const failures: string[] = [];

  const mapDoc = JSON.parse(readFileSync(out.ref.mapPath, 'utf8')) as {
    alternates?: Array<{ name: string; symmetric?: boolean; support?: string | string[]; drawn: Record<string, number> }>;
  };
  const supportSetNames = new Set(
    (mapDoc.alternates ?? []).filter((a) => a.support !== undefined).map((a) => a.name),
  );

  // Gesture-set switches from report.json: identify bridge frames (gaps <= 10 frames between switches)
  // and switch boundary frames.
  const switches = (out.report.switches as Array<{ set: string; frames: [number, number] }> | undefined) ?? [];
  const bridgeFrames = new Set<number>();
  const switchFrames = new Set<number>();
  const supportSwitchFrames = new Set<number>();
  for (let s = 0; s < switches.length; s++) {
    const cur = switches[s]!;
    if (cur.frames[0] > 0) {
      switchFrames.add(cur.frames[0]);
      if (supportSetNames.has(cur.set)) supportSwitchFrames.add(cur.frames[0]);
    }
    if (cur.frames[1] + 1 < out.ref.n) {
      switchFrames.add(cur.frames[1] + 1);
      if (supportSetNames.has(cur.set)) supportSwitchFrames.add(cur.frames[1] + 1);
    }
    if (s > 0) {
      const prev = switches[s - 1]!;
      const gap = cur.frames[0] - prev.frames[1] - 1;
      if (gap > 0 && gap <= 10) {
        for (let f = prev.frames[1] + 1; f < cur.frames[0]; f++) bridgeFrames.add(f);
      }
    }
  }
  const armBones = new Set(['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1']);

  let maxDelta = 0;
  let maxDeltaWhere = 'none';
  for (const t of out.tracks) {
    if (t.property !== 'rotate' || t.bone === undefined) continue;
    const id = trackId(t);
    const isSwitchedArm = switches.length > 0 && armBones.has(t.bone);
    for (let f = 1; f < t.keys.length; f++) {
      // On a switched arm bone, attachment re-indexing happens at switch/bridge boundaries;
      // check GATE_DELTA_CEILING on non-boundary frames (and on all frames of non-switched tracks).
      if (isSwitchedArm && (switchFrames.has(f) || bridgeFrames.has(f) || bridgeFrames.has(f - 1))) continue;
      const prev = (t.keys[f - 1]!.v as number[])[0]!;
      const curr = (t.keys[f]!.v as number[])[0]!;
      const d = Math.abs(wrap(curr - prev));
      if (d > maxDelta) {
        maxDelta = d;
        maxDeltaWhere = `${id} f${f}`;
      }
      if (d > deltaCeiling) {
        failures.push(
          `GATE_DELTA_CEILING: ${out.ref.name} track "${id}" frame ${f} stepped by ${d.toFixed(2)}° (ceiling ${deltaCeiling.toFixed(2)}°)`,
        );
      }
    }
  }

  let maxBridgeElbow = 0;
  let maxBridgeWhere = 'none';
  for (const elbow of ['sleeve_r1', 'sleeve_l1']) {
    const tr = out.tracks.find((t) => t.bone === elbow && t.property === 'rotate');
    if (tr === undefined) continue;
    for (const f of bridgeFrames) {
      if (f < 0 || f >= tr.keys.length) continue;
      const rot = Math.abs(wrap((tr.keys[f]!.v as number[])[0]!));
      if (rot > maxBridgeElbow) {
        maxBridgeElbow = rot;
        maxBridgeWhere = `${elbow}.rotate f${f}`;
      }
      if (rot > bridgeElbowCeiling) {
        failures.push(
          `GATE_BRIDGE_ELBOW_INVERT: ${out.ref.name} "${elbow}.rotate" frame ${f} inside bridge reached |localRot| = ${rot.toFixed(2)}° (> ${bridgeElbowCeiling.toFixed(2)}°, crossing toward ±180°)`,
        );
      }
    }
  }

  let maxSwitchDelta = 0;
  let maxSwitchWhere = 'none';
  for (const supBone of ['sleeve_l0', 'sleeve_l1']) {
    const tr = out.tracks.find((t) => t.bone === supBone && t.property === 'rotate');
    if (tr === undefined) continue;
    for (const f of supportSwitchFrames) {
      if (f <= 0 || f >= tr.keys.length) continue;
      const prev = (tr.keys[f - 1]!.v as number[])[0]!;
      const curr = (tr.keys[f]!.v as number[])[0]!;
      const d = Math.abs(wrap(curr - prev));
      if (d > maxSwitchDelta) {
        maxSwitchDelta = d;
        maxSwitchWhere = `${supBone}.rotate f${f}`;
      }
      if (d > switchDeltaCeiling) {
        failures.push(
          `GATE_SWITCH_DELTA: ${out.ref.name} "${supBone}.rotate" switch frame ${f} stepped by ${d.toFixed(2)}° (> ±3 window ceiling ${switchDeltaCeiling.toFixed(2)}°)`,
        );
      }
    }
  }

  const poses = poseRawAnimation(
    out.buildDoc,
    'dance',
    Array.from({ length: out.ref.n - 1 }, () => out.ref.dt),
    {},
    'animation',
  );

  // Count ±20° clamp saturations on symmetric gesture-set frames.
  const symSets = new Map<string, Record<string, number>>();
  for (const alt of mapDoc.alternates ?? []) {
    if (alt.symmetric === true) symSets.set(alt.name, alt.drawn);
  }
  let clampSaturations = 0;
  if (symSets.size > 0) {
    const byName = (bones: readonly RawBone[]) => new Map(bones.map((b) => [b.name, b]));
    for (const sw of switches) {
      const drawn = symSets.get(sw.set);
      if (drawn === undefined) continue;
      for (let f = sw.frames[0]; f <= sw.frames[1]; f++) {
        const b = byName(poses[f]!.bones);
        for (const [bone, dr] of Object.entries(drawn)) {
          const bn = b.get(bone);
          if (bn === undefined) continue;
          const wRot = Math.atan2(bn.c, bn.a) * DEG;
          const turn = Math.abs(wrap(wRot - dr));
          if (turn >= 20 - 1e-3) {
            clampSaturations++;
            failures.push(
              `GATE_CLAMP_SATURATION: ${out.ref.name} symmetric set "${sw.set}" bone "${bone}" frame ${f} saturated ±20° turn clamp (${turn.toFixed(2)}°)`,
            );
          }
        }
      }
    }
  }

  // #231: standing GATE_REFERENCE_FOLDS check across all mesh attachments; SKIP when the rig has no meshes.
  const setupPose = poseRawSetup(out.buildDoc);
  const setupMeshes = new Map<string, { slot: string; attachment: string; signs: Int8Array; frames: number[] }>();
  for (const d of setupPose.drawn) {
    if (d.kind !== 'mesh') continue;
    const triCount = Math.floor(d.triangles.length / 3);
    const scale = maxMagnitude(d.vertices);
    const signs = new Int8Array(triCount);
    for (let t = 0; t < triCount; t++) signs[t] = triSign(d.vertices, d.triangles, t, scale);
    setupMeshes.set(`${d.slot}:${d.attachment}`, { slot: d.slot, attachment: d.attachment, signs, frames: [] });
  }
  const meshCount = setupMeshes.size;
  let foldsStatus: 'PASS' | 'FAIL' | 'SKIP' = 'SKIP';
  let foldedFrames: number | null = null;
  if (meshCount > 0) {
    const foldedFrameSet = new Set<number>();
    for (let f = 0; f < poses.length; f++) {
      for (const d of poses[f]!.drawn) {
        if (d.kind !== 'mesh') continue;
        const entry = setupMeshes.get(`${d.slot}:${d.attachment}`);
        if (entry === undefined) continue;
        const triCount = Math.floor(d.triangles.length / 3);
        const scale = maxMagnitude(d.vertices);
        let frameFolded = false;
        for (let t = 0; t < triCount; t++) {
          const s0 = entry.signs[t]!;
          if (s0 === 0) continue;
          const sf = triSign(d.vertices, d.triangles, t, scale);
          if (sf === -s0) {
            frameFolded = true;
            break;
          }
        }
        if (frameFolded) {
          entry.frames.push(f);
          foldedFrameSet.add(f);
        }
      }
    }
    foldedFrames = foldedFrameSet.size;
    foldsStatus = foldedFrames === 0 ? 'PASS' : 'FAIL';
    for (const entry of setupMeshes.values()) {
      if (entry.frames.length > 0) {
        failures.push(
          `GATE_REFERENCE_FOLDS: ${out.ref.name} mesh "${entry.attachment}" (slot "${entry.slot}") folded on ${entry.frames.length} frame(s) [${entry.frames.join(', ')}] (0 required)`,
        );
      }
    }
  }

  return {
    ref: out.ref.name,
    maxDelta,
    maxDeltaWhere,
    maxBridgeElbow,
    maxBridgeWhere,
    maxSwitchDelta,
    maxSwitchWhere,
    clampSaturations,
    foldsStatus,
    foldedFrames,
    meshCount,
    failures,
  };
}
