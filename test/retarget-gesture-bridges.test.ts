import { afterEach, describe, made, rmSync } from './retarget-fixture.ts';
import { registerGestureBridges } from './retarget-gesture-bridges-cases.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#206: gesture-set bridges interpolate in joint space, apply set.support only from loShow, and include extended holds in covered', registerGestureBridges);
