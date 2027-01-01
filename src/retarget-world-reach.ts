import type { Chain } from './map-model.ts';
import { DEG, pictureAngle } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { fillLeading } from './retarget-readings.ts';
import { median } from './retarget-scale.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt } from './retarget-types.ts';

function ownPoint(series: readonly Pt[] | undefined, i: number): Pt | undefined {
  const sample = series !== undefined && Object.hasOwn(series, i) ? series[i] : undefined;
  return Array.isArray(sample) && sample.length === 2 && Object.hasOwn(sample, 0) && Object.hasOwn(sample, 1) ? sample : undefined;
}

/** Aim from the current posed origin, first before switch selection and again after ancestor range clamps. */
export function solveReaches(
  input: RetargetInput, targets: DirectTargets['targets'], depth: (b: string) => number, posedOrigin: (b: string, i: number) => Pt,
) {
  const { rest, map, n, series, t, travel, scale, p } = input;
  const reaches = map.chains.filter((c) => c.reach).sort((x, y) => depth(x.bones[0]!) - depth(y.bones[0]!));
  const reachAims = new Map<string, { aim: number[]; pair: number[]; length: number }>();
  /** #282: distance from the reach bone's posed origin to its anchor, on each frame of the last aim. */
  const reachGaps = new Map<string, number[]>();
  let aimReach: ((c: Chain) => void) | null = null;
  if (reaches.length > 0 && t !== null && scale !== null) {
    const s = scale.factor;
    const tb = rest.get(t.bone)!;
    aimReach = (c: Chain): void => {
      const b = c.bones[0]!;
      const anchor = series.get(c.joints[0]!);
      const end = series.get(c.joints[1]!);
      const angles: number[] = [];
      const pair: number[] = [];
      const lengths: number[] = [];
      const gaps: number[] = [];
      for (let i = 0; i < n; i++) {
        const label = `chain "${c.name}" — bone "${b}" frame ${i}`;
        const offset = ownPoint(travel, i);
        const from = ownPoint(anchor, i);
        const to = ownPoint(end, i);
        if (offset === undefined || !offset.every(Number.isFinite)) {
          p.add('POSE_LANDS', `${label}: travel of "${tb.name}" is ${offset}; expected two own finite world coordinates`);
          return;
        }
        if (from === undefined || to === undefined || !from.every(Number.isFinite) || !to.every(Number.isFinite)) {
          p.add('POSE_LANDS', `${label}: reach pair ${c.joints[0]} → ${c.joints[1]} is [${from}] → [${to}]; expected two finite picture points`);
          return;
        }

        const o = posedOrigin(b, i);
        const gap = Math.hypot(o[0] - (tb.worldX + offset[0]), o[1] - (tb.worldY + offset[1]));
        const dx = to[0] - from[0];
        const dy = to[1] - from[1];
        const length = Math.hypot(dx, dy) * s;
        const tx = tb.worldX + offset[0] + dx * s;
        const ty = tb.worldY + offset[1] - dy * s;
        const d = Math.hypot(tx - o[0], ty - o[1]);
        if (!Number.isFinite(gap) || !Number.isFinite(length) || !Number.isFinite(d)) {
          p.add('POSE_LANDS', `${label}: reach distance ${d}, origin gap ${gap}, scaled pair length ${length}; expected finite world lengths`);
          return;
        }
        angles.push(d > 1e-9 ? Math.atan2(ty - o[1], tx - o[0]) * DEG : (angles[i - 1] ?? NaN));
        gaps.push(gap);
        pair.push(pictureAngle(from, to));
        lengths.push(length);
      }
      const length = median(lengths);
      if (n > 0 && !Number.isFinite(length)) {
        p.add('POSE_LANDS', `chain "${c.name}" — bone "${b}" has median scaled pair length ${length} over ${n} frames; expected a finite world length`);
        return;
      }
      fillLeading(angles, () => p.add('POSE_SEGMENT_ZERO', `chain "${c.name}" — bone "${b}" reaches for ${c.joints[1]}, which the pose puts on the bone's posed origin on every frame; it has no direction`));
      targets.set(b, angles);
      reachGaps.set(c.name, gaps);
      // #236: the aim as reached, before its own range clamp, beside the pair's own angle (a reading).
      reachAims.set(c.name, { aim: [...angles], pair, length });
    };
    for (const c of reaches) aimReach(c);
  }
  p.throwIfAny();
  return { aimReach, reachAims, reachGaps };
}
