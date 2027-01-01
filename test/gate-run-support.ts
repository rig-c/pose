import { readFileSync } from 'node:fs';
import { poseRawSetup } from '@rig-c/core/core';
import { readPoseSequence } from '../src/pose.ts';
import { pointAt } from '../src/map.ts';
import { poseFrames } from '../src/verify.ts';
import { RUN_FLOOR } from '../examples/walk/make-depth.ts';
import { run as groundedRun } from './flight-fixture.ts';
import type { RefRunOutput } from './gate-fixture.ts';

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
