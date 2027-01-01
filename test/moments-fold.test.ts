import { expect, test } from 'bun:test';
import { nearestFoldFrame } from '../tools/moments-fold.ts';

test('fold times keep the first nearest frame across rounding, ties and clip edges', () => {
  const tracks = [[0], [0, 1, 1, 1, 3], [0, 0.000001, 0.000002, 1e20], [0, 1, 2, 3, 4, 5, 5]];
  for (const times of tracks) {
    for (const t of [-1, -0, 0, 1e-6, 0.5, 1, 1.5, 2, 2.001, 4.99, 5, 6, 1e18, Number.MAX_VALUE]) {
      let best = 0;
      for (let i = 1; i < times.length; i++) if (Math.abs(times[i]! - t) < Math.abs(times[best]! - t)) best = i;
      expect(Object.is(nearestFoldFrame(times, t), best)).toBe(true);
    }
  }
});
