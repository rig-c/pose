import type { Feet } from './legs.ts';
import { sortedMedian } from './measurement-math.ts';
import { dist2, r6 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { finiteReading } from './retarget-legs-input.ts';

function midpoint(a: number, b: number): number {
  const sum = a + b;
  return Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2;
}

/** #172: scale the trunk against its standing length, limiting extension by eye height when available. */
export function readTrunkScale(input: RetargetInput, feet: Feet | null, inPlace: boolean, rawFigureHeight: number[], fixedCamera: boolean) {
  const { map, opts, series, n, heldPt, p } = input;
  const limits = opts.legScale;
  const none = { trunkScaleBone: null, trunkScale: null };
  if (limits === undefined || limits === 'off' || inPlace || p.any) return none;
  const isTrunkPair = (a: string, b: string): boolean => (a === 'mid_hip' && (b === 'neck' || b === 'mid_shoulder')) || (b === 'mid_hip' && (a === 'neck' || a === 'mid_shoulder'));
  const chain = map.chains.find(c => c.bones.length === 1 && isTrunkPair(c.joints[0]!, c.joints[1]!));
  if (chain === undefined) return none;

  const bone = chain.bones[0]!;
  const from = series.get(chain.joints[0]!)!;
  const to = series.get(chain.joints[1]!)!;
  const normalized = (l: number, i: number): number => {
    const scale = n > 25 && rawFigureHeight[0]! > 1e-6 && rawFigureHeight[i]! > 1e-6 ? rawFigureHeight[i]! / rawFigureHeight[0]! : 1;
    return finiteReading(l / scale, `trunk bone "${bone}" normalized length on frame ${i}`);
  };
  const lengths = from.map((f, i) => normalized(dist2(f, to[i]!), i));
  const standing = sortedMedian([...lengths].sort((a, b) => a - b));
  if (standing <= 1e-6) return none;
  const ratios = lengths.map((l, i) => finiteReading(l / standing, `trunk bone "${bone}" ratio on frame ${i}`));
  const re = heldPt('r_eye');
  const le = heldPt('l_eye');
  if (re !== null && le !== null) {
    const heights = series.get('mid_hip')!.map((h, i) => normalized(dist2(h, [
      midpoint(re[i]![0], le[i]![0]), midpoint(re[i]![1], le[i]![1]),
    ]), i));
    const eyeHeight = sortedMedian([...heights].sort((a, b) => a - b));
    if (eyeHeight > 1e-6) {
      ratios.forEach((r, i) => {
        if (r > 1) {
          const extension = finiteReading(heights[i]! / eyeHeight, `eye height ratio on frame ${i}`);
          ratios[i] = Math.min(r, Math.max(1, extension));
        }
      });
    }
  }
  const minR = Math.max(0.5, ratios.reduce((a, b) => Math.min(a, b)));
  const supFloor = Math.min(limits[0], minR);
  const sy = ratios.map((r, i) => {
    const supported = opts.plantFeet === true && feet !== null && (feet.support[i] !== null || feet.tracked?.some((tr) => i >= tr.frames[0] && i <= tr.frames[1]) === true);
    const lo = supported ? supFloor : limits[0];
    return Math.min(Math.max(r, lo), limits[1]);
  });
  if ((fixedCamera || (n <= 160 && minR < 0.9)) && ratios.some((v) => Math.abs(v - 1) > 0.04) && sy.some((v) => Math.abs(r6(v) - 1) > 0)) {
    return { trunkScaleBone: bone, trunkScale: sy };
  }
  return none;
}
