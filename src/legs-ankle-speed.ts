import { DEPTH_BAND, SIDES, STEP_SPEED, STILL_FRAMES, STILL_SPEED, percentile, type Feet, type Pt, type Side } from './legs-model.ts';

/** Movement and replant tests for the height-based support reading. */
export function stepSpeeds(ankle: Record<Side, readonly Pt[]>, legLength: Feet['legLength'], inPlace: boolean) {
  // Ankle speeds, leg lengths a frame (0 on the first frame).
  const speed = {} as Record<Side, number[]>;
  for (const s of SIDES) speed[s] = ankle[s].map((a, i) => (i === 0 ? 0 : Math.hypot(a[0] - ankle[s][i - 1]![0], a[1] - ankle[s][i - 1]![1]) / legLength[s]));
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
  const step = (s: Side, i: number): number | null => (i < 1 || i >= n || jump[i] || jump[i - 1] ? null : ankle[s][i]![1] - ankle[s][i - 1]![1]);
  const ground = {} as Record<Side, number>;
  for (const s of SIDES) {
    const xs: number[] = [];
    for (let i = 1; i < n; i++) {
      const v = step(s, i);
      if (v !== null) xs.push(v);
    }
    ground[s] = xs.length === 0 ? 0 : percentile(xs, 0.5);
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
