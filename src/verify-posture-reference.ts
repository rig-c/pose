import type { Body18 } from './joints.ts';
import type { HipsInferred, Joint, Run } from './pose.ts';
import { pictureAngle, pointOn } from './retarget.ts';

function midpoint(a: number, b: number): number {
  const sum = a + b;
  return Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2;
}

// A difference of two finite coordinates can overflow before atan2 sees it.
function hipAngle(a: [number, number], b: [number, number]): number {
  if (Number.isFinite(b[0] - a[0]) && Number.isFinite(b[1] - a[1])) return pictureAngle(a, b);
  return pictureAngle([a[0] / 2, a[1] / 2], [b[0] / 2, b[1] / 2]);
}

/** Read the unheld reference samples and count which source supplied each tilt. */
export function postureReference(
  frames: ReadonlyArray<Partial<Record<Body18, Joint>>>, minScore: number, scale: number,
  measured: Extract<HipsInferred, { by: 'measured' }> | null,
  keyed: { source: string; tilt: ReadonlyArray<number | null> } | null,
) {
  const at = (i: number, j: Body18): [number, number] | null => {
    const joints = frames[i];
    if (joints === undefined || !Object.hasOwn(joints, j)) return null;
    const v = pointOn(joints, j, minScore);
    return typeof v === 'string' || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) ? null : v;
  };
  const refTilt: number[] = [];
  const refSway: number[] = [];
  const refSw: number[] = [];
  let inferred = 0;
  const inClass = (rs: Run[], i: number) => rs.some(([a, b]) => a <= i && i <= b);
  const counts = { read: 0, interpolated: 0, held: 0, scaled: 0, unmeasured: 0 };
  const declined: Run[] = [];
  let onTrack = 0;
  let invalidTilt: string | undefined;
  frames.forEach((f, i) => {
    const tv = keyed === null ? null : keyed.tilt[i];
    if (keyed !== null && (!Object.hasOwn(keyed.tilt, i) || (tv !== null && !Number.isFinite(tv)))) {
      invalidTilt ??= `track "${keyed.source}" frame ${i} has tilt ${tv}, expected finite degrees or null`;
    } else if (tv !== null) {
      onTrack++;
      refTilt.push(tv);
    } else if (keyed !== null) {
      const last = declined[declined.length - 1];
      if (last !== undefined && last[1] === i - 1) last[1] = i;
      else declined.push([i, i]);
    }
    const rh = at(i, 'r_hip');
    const lh = at(i, 'l_hip');
    if (rh === null || lh === null) return;
    if (tv === null) readHipLine(f, i, rh, lh);
    const rs = at(i, 'r_shoulder');
    const ls = at(i, 'l_shoulder');
    if (rs === null || ls === null) return;
    const sway = (midpoint(rh[0], lh[0]) - midpoint(rs[0], ls[0])) * scale;
    const width = Math.hypot(ls[0] - rs[0], ls[1] - rs[1]) * scale;
    if (!Number.isFinite(sway) || !Number.isFinite(width)) return;
    refSway.push(sway);
    refSw.push(width);
  });
  function readHipLine(f: Partial<Record<Body18, Joint>>, i: number, rh: [number, number], lh: [number, number]): void {
    if (rh[0] === lh[0] && rh[1] === lh[1]) return;
    const isInferred = f.r_hip?.state === 'inferred' || f.l_hip?.state === 'inferred';
    const cls = measured === null ? undefined : (['read', 'interpolated', 'held'] as const).find((c) => inClass(measured[c], i));
    const isScaled = measured !== null && measured.scaled !== undefined && inClass(measured.scaled, i);
    const isUnmeasured = measured !== null && measured.unmeasured !== undefined && inClass(measured.unmeasured, i);
    if (isInferred && cls !== undefined) {
      counts[cls]++;
      refTilt.push(hipAngle(rh, lh));
    } else if (isInferred && isScaled) {
      counts.scaled++;
      refTilt.push(hipAngle(rh, lh));
    } else if (isInferred && isUnmeasured) {
      counts.unmeasured++;
    } else if (isInferred) inferred++;
    else refTilt.push(hipAngle(rh, lh));
  }
  return { at, refTilt, refSway, refSw, counts, inferred, onTrack, declined, invalidTilt };
}
