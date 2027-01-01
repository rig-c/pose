import { aimEnds, rigPoint, type Rest, type RestBone } from './map.ts';
import { sortedMedian } from './measurement-math.ts';
import { Refusal, typeName } from './problems.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { NodWindow, Pt } from './retarget-types.ts';

export function nodProblem(bone: string, text: string, code = 'POSE_LANDS'): never {
  throw new Refusal([{ code, text: `bone "${bone}" nod ${text}` }]);
}

/** The nearest parent first, for the scaled-ancestor exclusion and the setup neck length. */
export function nodAncestors(rest: Rest, bone: string): RestBone[] {
  const path: RestBone[] = [];
  let name: string | null = bone;
  while (name !== null) {
    const b: RestBone | undefined = rest.get(name);
    if (b === undefined) nodProblem(bone, `needs setup bone "${name}", which is absent`, 'MAP_BONE_EXISTS');
    if (path.length >= rest.size) nodProblem(bone, `has a cycle at "${name}", expected a parent path to the root`);
    path.push(b);
    name = b.parent;
  }
  return path.slice(1);
}

export function neckLength(bone: RestBone, ancestors: readonly RestBone[]): number {
  const length = (a: RestBone) => {
    const d = Math.hypot(bone.worldX - a.worldX, bone.worldY - a.worldY);
    if (!Number.isFinite(d)) nodProblem(bone.name, `setup distance to "${a.name}" is ${d}, expected a finite length`);
    return d;
  };
  const neck = ancestors.find(a => a.name === 'neck');
  if (neck !== undefined) {
    const d = length(neck);
    if (d > 1e-6) return d;
  }
  for (const a of ancestors) {
    const d = length(a);
    if (d > 1e-6) return d;
  }
  return 0;
}

const median = (xs: number[]) => sortedMedian(xs.sort((a, b) => a - b));

/** All three points have already been held. A hole here cannot stand for a missing observation. */
export function nodReference(input: RetargetInput, bone: string, aim: string, neck: Pt[]) {
  const { n, keyTimes, scale, rest, series } = input;
  if (!Number.isSafeInteger(n) || n < 1) nodProblem(bone, `has ${n} frames, expected at least one`, 'POSE_FRAMES');
  const right = series.get('r_eye');
  const left = series.get('l_eye');
  const point = (xs: Pt[] | undefined, name: string, i: number): Pt => {
    const p = xs !== undefined && Object.hasOwn(xs, i) ? xs[i] : undefined;
    if (!Array.isArray(p) || p.length !== 2 || !Object.hasOwn(p, 0) || !Object.hasOwn(p, 1)) {
      nodProblem(bone, `frame ${i} has ${name} ${typeName(p)}, expected a held [x, y] with both coordinates present`);
    }
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
      nodProblem(bone, `frame ${i} has ${name} [${p}], expected a held point with finite coordinates`);
    }
    return p;
  };
  const measureEyes = scale === null && aim.includes('>');
  const distances: number[] = [];
  const refEN: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = keyTimes[i]!;
    if (!Object.hasOwn(keyTimes, i) || !Number.isFinite(t) || (i > 0 && t <= keyTimes[i - 1]!)) {
      nodProblem(bone, `frame ${i} has time ${t}s, expected finite increasing key times`, 'POSE_TIME');
    }
    const r = point(right, 'r_eye', i);
    const l = point(left, 'l_eye', i);
    const y = point(neck, 'neck', i)[1];
    const sum = r[1] + l[1];
    const height = -((Number.isFinite(sum) ? sum / 2 : r[1] / 2 + l[1] / 2) - y);
    if (!Number.isFinite(height)) nodProblem(bone, `frame ${i} eye height above neck is ${height}px, expected a finite distance`);
    refEN.push(height);
    if (measureEyes) {
      const d = Math.hypot(l[0] - r[0], l[1] - r[1]);
      if (!Number.isFinite(d)) nodProblem(bone, `frame ${i} eye distance is ${d}px, expected a finite distance`, 'POSE_SCALE');
      distances.push(d);
    }
  }
  let nodScale = scale === null ? null : scale.factor;
  if (measureEyes) {
    const [pa, pb] = aimEnds(bone, aim);
    const a = rigPoint(rest, pa);
    const b = rigPoint(rest, pb);
    if (a === null || b === null) nodProblem(bone, `aim "${aim}" needs both setup eye points, missing "${a === null ? pa : pb}"`, 'POSE_SCALE');
    const rigEye = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!Number.isFinite(rigEye)) nodProblem(bone, `aim "${aim}" has eye distance ${rigEye}, expected a finite length`, 'POSE_SCALE');
    const refEye = median(distances);
    if (refEye > 1e-6 && rigEye > 1e-6) nodScale = rigEye / refEye;
  }
  if (nodScale !== null && (!Number.isFinite(nodScale) || nodScale <= 0)) {
    nodProblem(bone, `has scale ${nodScale}, expected a positive finite factor`, 'POSE_SCALE');
  }
  return { refEN, nodScale };
}

/** The running median, averaged over the same window. Only a wrapped loop reads across the cut. */
export function nodBaseline(refEN: readonly number[], window: NodWindow, halfWin: number): number[] {
  if (window === 'in-place') return refEN.map(() => refEN[0]!);
  const n = refEN.length;
  const around = (xs: readonly number[], i: number): number[] => {
    if (window !== 'wrapped') return xs.slice(Math.max(0, i - halfWin), Math.min(n, i + halfWin + 1));
    const out: number[] = [];
    for (let j = i - halfWin; j <= i + halfWin; j++) out.push(xs[((j % n) + n) % n]!);
    return out;
  };
  const medians = refEN.map((_, i) => median(around(refEN, i)));
  return medians.map((_, i) => {
    const sl = around(medians, i);
    const sum = sl.reduce((a, b) => a + b, 0);
    return Number.isFinite(sum) ? sum / sl.length : sl.reduce((a, b) => a + b / sl.length, 0);
  });
}
