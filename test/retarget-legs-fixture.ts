import {
  poseRawAnimation, type Pt, type Motion, BASE, dir, add, poseDoc, setup, loadBuild, byName,
} from './retarget-fixture.ts';

/** Both legs parallel, thigh at −95° and shin at −97° (Spine degrees), 80 and 70 px straight. */
export const THIGH = -95;
export const SHIN = -97;
export const N = 24;
export const DT = 1 / 24;
/** The knees bend toward the camera: thigh and shin at f of their length in the picture, f 1 → 0.85 → 1. */
export const bendF = (i: number): number => (i < 6 || i > 18 ? 1 : 1 - 0.15 * Math.sin(((i - 6) / 12) * Math.PI));
export const STILL: Motion = { ...BASE, n: N, dt: DT, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };
/** The leg vector hip → ankle in the picture at full length (y down). */
export const V = add(dir(THIGH, 80), dir(SHIN, 70));

/**
 * A pose whose legs are scaled by `f(i)` with both ankles held where they are
 * at f = 1, plus `lift(i, side)` px up on each ankle (the knee stays); the
 * rest of the body travels with the hip.
 */
export function legsPose(f: (i: number) => number, lift: (i: number, side: 'r' | 'l') => number = () => 0, rise: (i: number) => number = () => 0): Record<string, unknown> {
  return poseDoc(STILL, (i, j) => {
    const drop: Pt = [(1 - f(i)) * V[0], (1 - f(i)) * V[1] - rise(i)];
    for (const [name, at] of Object.entries(j)) {
      const a = at.at as Pt;
      if (name.endsWith('_ankle') || name.endsWith('_knee')) continue;
      j[name] = { ...at, at: [a[0] + drop[0], a[1] + drop[1]] };
    }
    for (const s of ['r', 'l'] as const) {
      const hip = j[`${s}_hip`]!.at as Pt;
      const knee = add(hip, dir(THIGH, 80 * f(i)));
      const ankle = add(knee, dir(SHIN, 70 * f(i)));
      j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
      j[`${s}_ankle`] = { state: 'observed', at: [ankle[0], ankle[1] - lift(i, s)], score: 0.9 };
    }
  });
}

export interface Posed {
  hip: Pt[];
  ankle: { r: Pt[]; l: Pt[] };
  len: { [bone: string]: number[] };
}
/** The gated build posed by rig-c, read independently: the hip's origin, each shin's tip, each leg bone's world x-axis length over setup. */
export function posedLegs(build: string): Posed {
  const doc = loadBuild(build);
  const poses = poseRawAnimation(doc, 'dance', Array.from({ length: N - 1 }, () => DT), {}, 'animation');
  const out: Posed = { hip: [], ankle: { r: [], l: [] }, len: { leg_r0: [], leg_r1: [], leg_l0: [], leg_l1: [] } };
  for (const p of poses) {
    const b = byName(p.bones);
    out.hip.push([b.get('hip')!.worldX, b.get('hip')!.worldY]);
    for (const s of ['r', 'l'] as const) {
      const shin = b.get(`leg_${s}1`)!;
      out.ankle[s].push([shin.worldX + shin.a * 70, shin.worldY + shin.c * 70]);
    }
    for (const n of Object.keys(out.len)) out.len[n]!.push(Math.hypot(b.get(n)!.a, b.get(n)!.c));
  }
  return out;
}
export const spread = (ps: Pt[]): number => Math.max(...ps.map((p) => Math.hypot(p[0] - ps[0]![0], p[1] - ps[0]![1])));
/** A rig leg, hip → ankle at full length, world units. */
export const LEG = 150;
