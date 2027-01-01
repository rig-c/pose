import type { Frame, Pt } from './pelvis-frame.ts';
import { Refusal } from './problems.ts';

/** Validate the pixel coordinates before using them as loop bounds or reading the frame. */
export function bandScanBounds({ w, h }: Frame, tops: readonly Pt[], top: number) {
  if (!Number.isSafeInteger(w) || w < 1 || !Number.isSafeInteger(h) || h < 1) {
    throw new Refusal([{ code: 'PELVIS_FRAME', text: `waistband frame is ${w}×${h}; expected positive safe integer pixel dimensions` }]);
  }
  if (!Number.isSafeInteger(top) || top < 0 || top >= h) {
    throw new Refusal([{ code: 'PELVIS_FRAME', text: `waistband scan starts at row ${top}; expected an integer row in [0, ${h - 1}]` }]);
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  for (let i = 0; i < tops.length; i++) {
    const point = Object.hasOwn(tops, i) ? tops[i] : undefined;
    if (!Array.isArray(point) || !Object.hasOwn(point, 0) || !Object.hasOwn(point, 1)) {
      throw new Refusal([{ code: 'PELVIS_FRAME', text: `waistband top ${i} has no complete pixel pair; expected its own x and y coordinates` }]);
    }
    const [x, y] = point;
    if (!Number.isSafeInteger(x) || x < 0 || x >= w || !Number.isSafeInteger(y) || y < top || y >= h) {
      throw new Refusal([{ code: 'PELVIS_FRAME', text: `waistband top ${i} is (${x}, ${y}); expected an integer pixel in columns [0, ${w - 1}] and rows [${top}, ${h - 1}]` }]);
    }
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
  }
  return { minX, maxX, minY };
}
