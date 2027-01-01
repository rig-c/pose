import type { Rest } from './map.ts';
import { Refusal } from './problems.ts';
import { M2_IDENTITY, mulM2, reduceUnderScale, SCALE_REDUCE, setupLocal, type M2, type Reduced, type ReduceRow, type UnderBone } from './reduce.ts';
import type { retarget, MotionTrack } from './retarget.ts';

/** Index dense tracks before reduction replaces their keys. */
export function indexTracks(r: ReturnType<typeof retarget>, rest: Rest, mapped: ReadonlySet<string>) {
  const above = (b: string): string | null => {
    for (let p = rest.get(b)!.parent; p !== null; p = rest.get(p)!.parent) if (mapped.has(p)) return p;
    return null;
  };
  const rotate = new Map<string, MotionTrack>();
  const scalex = new Map<string, MotionTrack>();
  for (const tr of r.animation.tracks) {
    if (!('bone' in tr)) continue;
    if (tr.property === 'rotate') rotate.set(tr.bone, tr);
    else if (tr.property === 'scalex') scalex.set(tr.bone, tr);
  }
  /** A bone with a scaled bone above it: keyed through its parent's posed matrix (legs.ts), not by the key formula. */
  const under = (b: string): boolean => {
    for (let p = rest.get(b)!.parent; p !== null; p = rest.get(p)!.parent) if (scalex.has(p)) return true;
    return false;
  };
  const dense = new Map([...rotate].map(([b, tr]) => [b, tr.keys.map((k) => k.v[0]!)]));
  return { above, rotate, scalex, under, dense };
}

interface ScaledTracks {
  r: ReturnType<typeof retarget>;
  rest: Rest;
  mapped: ReadonlySet<string>;
  tracks: ReturnType<typeof indexTracks>;
  n: number;
  tolerance: number;
  own: (bone: string) => { tolerance?: number };
  keepOf: (bone: string) => Set<number>;
  out: Reduced;
  scaleAt: ReadonlyMap<string, number[]>;
  rows: Map<string, ReduceRow>;
}

/** Re-solve descendants through their reduced parents and restore animation track order. */
export function reduceScaledTracks(input: ScaledTracks): Reduced {
  const { r, rest, mapped, tracks, n, tolerance, own, keepOf, out, scaleAt, rows } = input;
  const { above, rotate, scalex, under, dense } = tracks;
  /** A bone the key formula holds for: its world turn from setup on every frame as reduced — its dense turn (the keys summed down the mapped chain) plus its world error; an unmapped bone turns with the nearest mapped bone above it. */
  const turnOf = (b: string): number[] => {
    const m = mapped.has(b) ? b : above(b);
    if (m === null) return new Array<number>(n).fill(0);
    const denseTurn = (x: string): number[] => {
      const up = above(x);
      const own = dense.get(x)!;
      if (up === null) return [...own];
      const t = denseTurn(up);
      return own.map((v, i) => v + t[i]!);
    };
    const e = out.errors.get(m)!;
    return denseTurn(m).map((v, i) => v + e[i]!);
  };
  const world0 = (b: string): M2 => {
    const x = rest.get(b)!;
    return [x.a, x.b, x.c, x.d];
  };
  const depth = (b: string): number => {
    let d = 0;
    for (let p = rest.get(b)!.parent; p !== null; p = rest.get(p)!.parent) d++;
    return d;
  };
  const underBones = [...rotate.keys()].filter(under).sort((x, y) => depth(x) - depth(y));
  const noScaleOf = (b: string): 'noScale' | 'noScaleOrReflection' | undefined => {
    const inh = rest.get(b)!.inherit;
    return inh === 'noScale' || inh === 'noScaleOrReflection' ? inh : undefined;
  };
  const given: UnderBone[] = underBones.map((b) => {
    if (!scalex.has(b)) throw new Refusal([{ code: 'POSE_REDUCE', text: `bone "${b}" hangs under a scaled bone and has no scalex track, so it was not keyed through its parent's posed matrix; --reduce re-solves only a bone the legs keyed that way` }]);
    // Up through the unmapped bones between (their setup locals, or their noScale unit frames, #153), to a bone given before it or one the key formula holds for.
    let via: M2 = M2_IDENTITY;
    const steps: Array<{ wp0: M2; w0: M2; inherit?: 'noScale' | 'noScaleOrReflection' }> = [];
    let p = rest.get(b)!.parent!;
    while (under(p) && !mapped.has(p)) {
      const wp0 = world0(rest.get(p)!.parent!);
      const w0 = world0(p);
      via = mulM2(setupLocal(wp0, w0), via);
      const inherit = noScaleOf(p);
      steps.unshift({ wp0, w0, ...(inherit !== undefined ? { inherit } : {}) });
      p = rest.get(p)!.parent!;
    }
    const viaSteps = steps.some((st) => st.inherit !== undefined) ? { steps } : {};
    const parent: UnderBone['parent'] = under(p) ? { under: p, via, ...viaSteps } : { rigid: { turn: turnOf(p), world0: world0(p), scale: scaleAt.get(p) ?? new Array<number>(n).fill(1) }, via, ...viaSteps };
    const wp0 = world0(rest.get(b)!.parent!);
    const w0 = world0(b);
    const inherit = noScaleOf(b);
    return {
      bone: b,
      parent,
      local: setupLocal(wp0, w0),
      ...(inherit !== undefined ? { wp0, w0, inherit } : {}),
      len0: Math.hypot(w0[0], w0[2]),
      target: r.targets.get(b)!,
      asked: r.scales.get(b) ?? new Array<number>(n).fill(1),
      dense: dense.get(b)!,
      keep: keepOf(b),
      ...own(b),
    };
  });
  const red = reduceUnderScale(r.times, given, tolerance, SCALE_REDUCE);
  for (const [bone, keys] of red.rotate) rotate.get(bone)!.keys = keys;
  for (const [bone, keys] of red.scale) scalex.get(bone)!.keys = keys;
  for (const row of red.rows) rows.set(`${row.kind === 'angle' ? 'rotate' : 'scalex'} ${row.bone}`, row);
  // The rows: every rotate track in the animation's order, the hip, then every scalex track.
  const hipRow = out.rows.filter((x) => x.kind === 'origin');
  return {
    ...out,
    rows: [...[...rotate.keys()].map((b) => rows.get(`rotate ${b}`)!), ...hipRow, ...[...scalex.keys()].map((b) => rows.get(`scalex ${b}`)!)],
  };
}
