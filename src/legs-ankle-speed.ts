import { DEPTH_BAND, SIDES, STEP_SPEED, STILL_FRAMES, STILL_SPEED, percentile, type Feet, type Pt, type Side } from './legs-model.ts';
import { Refusal } from './problems.ts';

/** Keep an overflowing step out of the movement decision and the ground percentile. */
function verticalStep(points: readonly Pt[], side: Side, i: number): number {
  const from = points[i - 1]![1];
  const to = points[i]![1];
  const step = to - from;
  if (!Number.isFinite(step)) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `ground step for side "${side}" into frame ${i} is ${step}px (${from} → ${to}); support needs finite vertical steps` }]);
  }
  return step;
}

/** Movement and replant tests for the height-based support reading. */
export function stepSpeeds(ankle: Record<Side, readonly Pt[]>, legLength: Feet['legLength'], inPlace: boolean) {
  // Ankle speeds, leg lengths a frame (0 on the first frame).
  const speed = {} as Record<Side, number[]>;
  for (const s of SIDES) speed[s] = ankle[s].map((point, i) => {
    if (i === 0) return 0;
    const previous = ankle[s][i - 1]!;
    const dy = inPlace ? point[1] - previous[1] : verticalStep(ankle[s], s, i);
    const value = Math.hypot(point[0] - previous[0], dy) / legLength[s];
    if (!inPlace && !Number.isFinite(value)) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `ankle speed for side "${s}" into frame ${i} is ${value} leg lengths per frame ([${previous}] → [${point}], leg length ${legLength[s]}px); support needs a finite speed` }]);
    }
    return value;
  });
  // In place (rig-c/pose#92) the supporting foot follows its own track instead of being held, so a
  // moving ankle has no plant to drag and nothing is released: no step, and every foot is free.
  const moving = (s: Side, i: number) => !inPlace && speed[s][i]! > STEP_SPEED;
  const still = (s: Side, i: number) => {
    for (let k = i - STILL_FRAMES + 1; k <= i; k++) if (k >= 0 && !(speed[s][k]! < STILL_SPEED)) return false;
    return true;
  };
  return { moving, still };
}

/** Compare each ankle's vertical steps outside jumps with the ground's motion. */
export function groundSpeeds(ankle: Record<Side, readonly Pt[]>, feet: Pick<Feet, 'legLength' | 'jumps'>, n: number) {
  const jump = new Array<boolean>(n).fill(false);
  for (const [a, b] of feet.jumps) for (let i = a; i <= b; i++) jump[i] = true;
  const step = (s: Side, i: number): number | null => (i < 1 || i >= n || jump[i] || jump[i - 1] ? null : verticalStep(ankle[s], s, i));
  const ground = {} as Record<Side, number>;
  for (const s of SIDES) {
    const xs: number[] = [];
    for (let i = 1; i < n; i++) {
      const v = step(s, i);
      if (v !== null) xs.push(v);
    }
    ground[s] = xs.length === 0 ? 0 : percentile(xs, 0.5);
    if (!Number.isFinite(ground[s])) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `ground speed for side "${s}" is ${ground[s]}px per frame; support needs a finite median vertical step` }]);
    }
  }
  const withGround = (s: Side, i: number): boolean => {
    const v = step(s, i);
    return v !== null && Math.abs(v - ground[s]) < STILL_SPEED * feet.legLength[s];
  };
  const mean = (feet.legLength.r + feet.legLength.l) / 2;
  // rig-c/pose#369: a foot higher than the other by DEPTH_BAND leg lengths or more is off the floor, whatever its speed.
  const aloft = (s: Side, i: number) => ankle[s === 'r' ? 'l' : 'r'][i]![1] - ankle[s][i]![1] >= DEPTH_BAND * mean;
  return { jump, ground, withGround, mean, aloft };
}
