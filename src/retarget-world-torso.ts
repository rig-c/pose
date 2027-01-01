import { rigPoint } from './map-points.ts';
import { Refusal } from './problems.ts';
import { DEG, r6 } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import { r3, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Animation, MotionKey, Pt, TorsoAnchor } from './retarget-types.ts';

interface TorsoPose {
  posedOrigin: (b: string, i: number) => Pt;
  posedPoint: (spec: string, i: number) => Pt;
  turnAbove: (b: string, i: number) => number;
  mappedAbove: (b: string) => string | null;
  turn: (b: string, i: number) => number;
}

/** #344: keep the first spine bone over the pelvis and follow the measured neck sway. */
export function torsoAnchor(input: RetargetInput, a: NonNullable<DirectTargets['anchorOf']>, pose: TorsoPose) {
  const { rest, n, series, scale, keyTimes } = input;
  const { posedOrigin, posedPoint, turnAbove, mappedAbove, turn } = pose;
  let raw = false;
  let reading: { x: number; factor: number; path: number[] } | null = null;
  const refuse = (text: string): never => {
    throw new Refusal([{ code: 'POSE_LANDS', text: `torso anchor bone "${a.bone}" above pelvis "${a.pelvis}": ${text}` }]);
  };
  const unshifted = <T>(read: () => T): T => {
    const prior = raw;
    raw = true;
    try {
      return read();
    } finally {
      raw = prior;
    }
  };
  const appliesTo = (b: string) => b === a.bone && !raw;
  const shift = (i: number, at: Pt, po: Pt, oy: number): Pt => {
    if (reading === null) {
      const hipX = unshifted(() => Array.from({ length: n }, (_, k) => posedOrigin(a.pelvis, k)[0] - rest.get(a.pelvis)!.worldX));
      const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
      const sd = (xs: readonly number[]) => {
        const m = mean(xs);
        return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
      };
      const drawnHip = series.get(a.joints[0])!.map((p) => p[0]);
      const drawnNeck = series.get(a.joints[1])!.map((p) => p[0]);
      const sdHip = sd(drawnHip);
      const factor = sdHip > 1e-6 ? sd(hipX) / sdHip : (scale?.factor ?? 1);
      const x = rigPoint(rest, a.point)![0] + mean(hipX);
      const m = mean(drawnNeck);
      if (![sdHip, factor, x, m].every(Number.isFinite)) {
        refuse(`hip deviation ${sdHip}, scale factor ${factor}, anchor x ${x}, neck mean ${m}; expected finite sway readings`);
      }
      reading = { x, factor, path: drawnNeck.map((x0) => x + (x0 - m) * factor) };
    }
    const top = unshifted(() => posedPoint(a.point, i));
    const delta: Pt = [reading.path[i]! - top[0], po[1] + oy - at[1]];
    if (!delta.every(Number.isFinite)) refuse(`frame ${i} point "${a.point}" needs shift [${delta}]; expected finite world coordinates`);
    return delta;
  };

  // Placement and the final keys use the same lazily measured anchor path.
  const key = (tracks: Animation['tracks']): TorsoAnchor => {
    const pr = rest.get(a.pelvis)!;
    const det = pr.a * pr.d - pr.b * pr.c;
    if (!Number.isFinite(det) || det === 0) refuse(`setup matrix determinant ${det}; a finite nonzero determinant is required to key the counter-translation`);
    if (a.bone !== a.trunk) {
      const above = mappedAbove(a.bone);
      let prev = 0;
      const keys: MotionKey[] = [];
      for (let i = 0; i < n; i++) {
        const raw = turn(a.bone, i) - (above === null ? 0 : turn(above, i));
        prev = i === 0 ? wrap(raw) : prev + wrap(raw - prev);
        keys.push({ t: keyTimes[i]!, v: [r3(prev)] });
      }
      tracks.push({ bone: a.bone, property: 'rotate', keys });
    }

    const keys: MotionKey[] = [];
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const held = posedOrigin(a.bone, i);
      const free = unshifted(() => posedOrigin(a.bone, i));
      const wx = held[0] - free[0];
      const wy = held[1] - free[1];
      xs.push(wx);
      // Into the pelvis's turned frame, then through its setup matrix: the translate is in the parent's local axes.
      const r = -turnAbove(a.pelvis, i) / DEG;
      const ux = Math.cos(r) * wx - Math.sin(r) * wy;
      const uy = Math.sin(r) * wx + Math.cos(r) * wy;
      const v = [r3((pr.d * ux - pr.b * uy) / det), r3((-pr.c * ux + pr.a * uy) / det)];
      if (!v.every(Number.isFinite)) refuse(`frame ${i} counter-translation [${v}]; expected finite local key coordinates`);
      keys.push({ t: keyTimes[i]!, v });
    }
    tracks.push({ bone: a.bone, property: 'translate', keys });
    const measured = reading!;
    return { gait: 'walk', bone: a.bone, point: a.point, joint: a.joints[1], x: r3(measured.x), factor: r6(measured.factor), neck: r3(Math.max(...measured.path) - Math.min(...measured.path)), sway: r3(Math.max(...xs) - Math.min(...xs)) };
  };
  return { appliesTo, shift, key };
}
