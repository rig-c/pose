import { Problems } from './problems.ts';
import { type Rest } from './map-model.ts';

/** A rig point as the map spells it: `name`, `name:tip`, or `a+b`, the midpoint of two such. */
export function pointProblem(p: Problems, label: string, spec: string): void {
  const parts = spec.split('+');
  if (parts.length > 2 || parts.some((x) => x === '' || x === ':tip')) {
    p.add('MAP_POINT', `${label} names the point ${JSON.stringify(spec)}; a point is a bone name, name:tip (the end of its x axis), or a+b (the midpoint of two of those)`);
  }
}

/** The points a point spec averages: one (`name`, `name:tip`) or two (`a+b`). */
export function pointParts(spec: string): string[] {
  return spec.split('+');
}

/** The bone a point part is read off (`name:tip` → `name`). */
export function partBone(part: string): string {
  return part.endsWith(':tip') ? part.slice(0, -4) : part;
}

export function strings(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((s) => typeof s === 'string') ? (v as string[]) : null;
}

/** Whether `bone` descends from `ancestor` (strictly). */
export function descends(rest: Rest, bone: string, ancestor: string): boolean {
  for (let b = rest.get(bone)?.parent ?? null; b !== null; b = rest.get(b)?.parent ?? null) if (b === ancestor) return true;
  return false;
}

/** The two points a non-`x` aim runs between: `"a>b"`, or the bone's origin to a descendant point. */
export function aimEnds(bone: string, aim: string): [string, string] {
  const i = aim.indexOf('>');
  return i < 0 ? [bone, aim] : [aim.slice(0, i), aim.slice(i + 1)];
}

/** What an aim reads off a bone: its world x axis column and origin. */
export interface AimBone {
  a: number;
  c: number;
  worldX: number;
  worldY: number;
}

/**
 * A mapped bone's aim, Spine world degrees, on any pose of the rig: the setup
 * pose (the rest angle) or a posed frame (where it landed). `lengths` are the
 * model's bone lengths, for `name:tip`.
 */
export function aimAngle(bones: ReadonlyMap<string, AimBone>, lengths: ReadonlyMap<string, number>, bone: string, aim: string): number {
  const DEG = 180 / Math.PI;
  if (aim === 'x') {
    const b = bones.get(bone)!;
    return Math.atan2(b.c, b.a) * DEG;
  }
  const [f, t] = aimEnds(bone, aim).map((e) => pointAt(bones, lengths, e)!) as [[number, number], [number, number]];
  return Math.atan2(t[1] - f[1], t[0] - f[0]) * DEG;
}

/**
 * A rig point on any pose of the rig: a bone's origin, `name:tip` (the end of
 * its x axis), or `a+b` (their midpoint); null when a bone is not there.
 */
export function pointAt(bones: ReadonlyMap<string, AimBone>, lengths: ReadonlyMap<string, number>, spec: string): [number, number] | null {
  let x = 0;
  let y = 0;
  const parts = pointParts(spec);
  for (const part of parts) {
    const name = partBone(part);
    const b = bones.get(name);
    if (b === undefined) return null;
    const l = part.endsWith(':tip') ? lengths.get(name) ?? 0 : 0;
    x += b.worldX + b.a * l;
    y += b.worldY + b.c * l;
  }
  return [x / parts.length, y / parts.length];
}

/** A rig point at the setup pose: a bone's origin, `name:tip`, or `a+b`. */
export function rigPoint(rest: Rest, spec: string): [number, number] | null {
  return pointAt(rest, new Map([...rest].map(([n, b]) => [n, b.length])), spec);
}
