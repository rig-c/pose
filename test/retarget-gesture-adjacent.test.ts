import { afterEach, describe, made, rmSync } from './retarget-fixture.ts';
import { registerAdjacentGestures } from './retarget-gesture-adjacent-cases.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#218: adjacent gesture-set bridges interpolate across the full gap in joint space, inner-reach wrist steps preserve upper-arm clamp sign, and short stance spans before flight arch-blend hip y', registerAdjacentGestures);
