import { expect, test } from 'bun:test';
import type { Body18 } from '../src/joints.ts';
import { readMap, type JointMap, type Rest, type RestBone } from '../src/map.ts';
import type { Joint } from '../src/pose.ts';
import { SCALE_PAIR_GAIN, SCALE_PAIR_VARIATION, scalePairWarning } from '../src/scalepair.ts';
import { noRecommendation } from './scalepair-fixture.ts';

type Frame = Partial<Record<Body18, Joint>>;
const observed = (x: number, y: number): Joint => ({ state: 'observed', at: [x, y], score: 1 });

const framesOf = (lengths: number[]): Frame[] => lengths.map((l) => ({
  r_hip: observed(-10, 0), l_hip: observed(10, 0), neck: observed(0, -l),
  r_shoulder: observed(-30, -l), l_shoulder: observed(30, -l),
}));
function bone(name: string, worldX: number, worldY: number, length = 50): RestBone {
  return { name, parent: null, active: true, a: 1, b: 0, c: 0, d: 1, worldX, worldY,
    rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length };
}
const REST: Rest = new Map([
  ['hip', bone('hip', 0, 0)], ['chest', bone('chest', 0, 0)], ['neck', bone('neck', 0, 150)],
  ['sleeve_r0', bone('sleeve_r0', -30, 140)], ['sleeve_l0', bone('sleeve_l0', 30, 140)],
]);
function mapOf(): JointMap {
  return readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: [
    { name: 'trunk', bones: ['chest'], joints: ['mid_hip', 'neck'], aim: ['neck'] },
    { name: 'right', bones: ['sleeve_r0'], joints: ['r_shoulder', 'r_elbow'] },
    { name: 'left', bones: ['sleeve_l0'], joints: ['l_shoulder', 'l_elbow'] },
  ], translate: { bone: 'hip', joint: 'mid_hip', scale: { pose: ['mid_hip', 'neck'], rig: ['hip', 'neck'] } } }), 'fixture');
}

test('#384: inverse-length derivation, exact bound, below/above controls and no translation', () => {
  expect(SCALE_PAIR_GAIN).toBe(1.15);
  expect(SCALE_PAIR_VARIATION).toBeCloseTo(3 / 23, 15);
  expect(1 / (1 - SCALE_PAIR_VARIATION)).toBeCloseTo(1.15, 15);
  const m = mapOf();
  for (const lengths of [[100, 100], [100, 114], [100, 115], [100]]) expect(scalePairWarning(REST, m, framesOf(lengths), 0.3)).toBeNull();
  // Adjacent representable lengths either side of 115: do not gate on rounded percentages.
  const ulp = 64 * Number.EPSILON;
  expect(115 - ulp).toBeLessThan(115);
  expect(115 + ulp).toBeGreaterThan(115);
  expect(scalePairWarning(REST, m, framesOf([100, 115 - ulp]), 0.3)).toBeNull();
  const adjacent = scalePairWarning(REST, m, framesOf([100, 115 + ulp]), 0.3)!;
  expect(adjacent).not.toBeNull();
  const inequality = adjacent.match(/variation \(max-min\)\/max ([\d.]+)% > ([\d.]+)%/)!;
  expect(Number(inequality[1])).toBeGreaterThan(Number(inequality[2]));
  const line = scalePairWarning(REST, m, framesOf([100, 116]), 0.3)!;
  expect(line).toContain('mid_hip → neck (rig hip → neck)');
  expect(line).toContain('variation (max-min)/max 13.793103% > 13.043478%');
  noRecommendation(line);
  expect(line).toContain('advisory only, scale unchanged');
  m.translate = null;
  expect(scalePairWarning(REST, m, framesOf([100, 150]), 0.3)).toBeNull();
});

test('#384: lengths are Euclidean; in-plane lean is silent; collapse is measured without inventing a suggestion', () => {
  const frames = framesOf([100, 100, 100]);
  frames[1]!.neck = observed(60, -80);
  frames[2]!.neck = observed(100, 0);
  expect(scalePairWarning(REST, mapOf(), frames, 0.3)).toBeNull();
  const m = mapOf();
  m.chains = m.chains.slice(0, 1);
  const line = scalePairWarning(REST, m, framesOf([0, 100]), 0.3)!;
  expect(line).toContain('100.000000%');
  noRecommendation(line);
  expect(line).not.toContain('steadier mapped pair:');
  expect(scalePairWarning(REST, m, framesOf([0, 0]), 0.3)).toBeNull();
});

test('#384: missing/low-score/virtual points are not held into measured stability; other pairs cannot supply missing observations', () => {
  const frames = framesOf([100, 150, 120]);
  frames[1]!.neck = { state: 'missing' };
  frames[2]!.r_hip!.score = 0.1;
  expect(scalePairWarning(REST, mapOf(), frames, 0.3)).toBeNull();
  const partial = framesOf([100, 150, 120]);
  partial[1]!.r_shoulder = { state: 'missing' };
  noRecommendation(scalePairWarning(REST, mapOf(), partial, 0.3));
  partial[1]!.r_shoulder = { ...observed(-30, -150), score: 0.1 };
  noRecommendation(scalePairWarning(REST, mapOf(), partial, 0.3));
  const chosenMissing = framesOf([100, 150, 120, 140]);
  chosenMissing[3]!.neck = { state: 'missing' };
  chosenMissing[3]!.l_shoulder = observed(300, -140);
  // Other pairs cannot change which chosen-pair frames are observed.
  const missing = scalePairWarning(REST, mapOf(), chosenMissing, 0.3);
  noRecommendation(missing);
  expect(missing).toContain('3/4 good frames');
});

test('#384/#387: other map correspondences and collapsed alternative spans cannot change the warning; order is deterministic', () => {
  const frames = framesOf([100, 150, 120]);
  const m = mapOf();
  const line = scalePairWarning(REST, m, frames, 0.3);
  m.chains.reverse();
  expect(scalePairWarning(REST, m, frames, 0.3)).toBe(line);
  const conflict = mapOf();
  conflict.chains.push({ ...conflict.chains[1]!, name: 'conflict', bones: ['chest'] });
  expect(scalePairWarning(REST, conflict, frames, 0.3)).toBe(line);
  const collapsed = new Map(REST);
  collapsed.set('sleeve_l0', bone('sleeve_l0', -30, 140));
  expect(scalePairWarning(collapsed, mapOf(), frames, 0.3)).toBe(line);
  for (const f of frames) f.l_shoulder = f.r_shoulder;
  expect(scalePairWarning(REST, mapOf(), frames, 0.3)).toBe(line);
});

test('#387 option (b): neither a steadier mismatched correspondence nor a genuinely better pair is recommended', () => {
  const frames = framesOf([150, 150, 150]);
  for (const [i, width] of [60, 40, 50].entries()) {
    frames[i]!.r_shoulder = observed(-width / 2, -150);
    frames[i]!.l_shoulder = observed(width / 2, -150);
  }
  const map = mapOf();
  map.translate!.scale = { pose: ['r_shoulder', 'l_shoulder'], rig: ['sleeve_r0', 'sleeve_l0'] };
  const mismatch = new Map(REST);
  mismatch.set('chest', bone('chest', 0, 75));
  // The explicit trunk chain is perfectly steady but implies 75/150 = 0.5,
  // while hip-to-neck implies 150/150 = 1 and shoulders imply 60/50 = 1.2.
  const trunkScale = (mismatch.get('neck')!.worldY - mismatch.get('chest')!.worldY) / 150;
  const bodyScale = (mismatch.get('neck')!.worldY - mismatch.get('hip')!.worldY) / 150;
  expect(bodyScale / trunkScale).toBeGreaterThan(SCALE_PAIR_GAIN);
  const wrong = scalePairWarning(mismatch, map, frames, 0.3);
  noRecommendation(wrong);
  expect(wrong).toContain('r_shoulder → l_shoulder (rig sleeve_r0 → sleeve_l0)');
  expect(wrong).toContain('33.333333% > 13.043478%');
  expect(wrong).not.toContain('mid_hip → neck');
  // Matching shoulders are genuinely steadier than this chosen variable trunk;
  // option (b) still offers no replacement.
  const better = scalePairWarning(REST, mapOf(), framesOf([100, 150, 120]), 0.3);
  noRecommendation(better);
  expect(better).not.toContain('r_shoulder → l_shoulder');
  console.log(`SCALE_PAIR_387 generated mismatch: trunk variation 0%, implied ${trunkScale}; body ${bodyScale}; shoulders 40..60px, implied 1.2; recommends none; matching steady shoulders with variable trunk also recommends none`);
});
