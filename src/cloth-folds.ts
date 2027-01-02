/** `rig-c`'s triangle degeneracy threshold (`src/folds.ts`). */
const DEGENERATE_SHARE = 2 ** -30;

/** Twice the signed area of triangle `t` in `xy` (`x, y` per vertex). */
function foldCross2(xy: readonly number[], triangles: readonly number[], t: number): number {
  const a = triangles[3 * t]! * 2;
  const b = triangles[3 * t + 1]! * 2;
  const c = triangles[3 * t + 2]! * 2;
  return (xy[b]! - xy[a]!) * (xy[c + 1]! - xy[a + 1]!) - (xy[c]! - xy[a]!) * (xy[b + 1]! - xy[a + 1]!);
}

/** Longest edge of triangle `t` in `xy`. */
function foldLongestEdge(xy: readonly number[], triangles: readonly number[], t: number): number {
  const ids = [triangles[3 * t]! * 2, triangles[3 * t + 1]! * 2, triangles[3 * t + 2]! * 2];
  let most = 0;
  for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
    const dx = xy[ids[j]!]! - xy[ids[i]!]!;
    const dy = xy[ids[j]! + 1]! - xy[ids[i]! + 1]!;
    most = Math.max(most, Math.hypot(dx, dy));
  }
  return most;
}

/** Largest coordinate magnitude in `xy` (`Infinity` if any coordinate is non-finite). */
function foldMagnitude(xy: readonly number[]): number {
  let most = 0;
  for (const v of xy) {
    if (!Number.isFinite(v)) return Infinity;
    most = Math.max(most, Math.abs(v));
  }
  return most;
}

/** Orientation sign (`+1`, `-1`, or `0` when degenerate or non-finite) of triangle `t` in `xy`. */
function foldOrientation(xy: readonly number[], triangles: readonly number[], t: number, scale: number): -1 | 0 | 1 {
  if (!Number.isFinite(scale)) return 0;
  const twice = foldCross2(xy, triangles, t);
  const edge = foldLongestEdge(xy, triangles, t);
  if (!Number.isFinite(twice) || !Number.isFinite(edge) || edge <= 0 || Math.abs(twice) / edge <= DEGENERATE_SHARE * scale) return 0;
  return twice > 0 ? 1 : -1;
}

/** Setup-pose triangle signs for one mesh attachment (`0` for setup-degenerate or UV-inverted triangles, matching `rig-c`'s `setupReading`). */
export function meshSetupSigns(vertices: readonly number[], triangles: readonly number[], uvs: readonly number[]): Int8Array {
  const count = Math.floor(triangles.length / 3);
  const signs = new Int8Array(count);
  const world: number[] = [];
  const uvSigns: number[] = [];
  const worldScale = foldMagnitude(vertices);
  const uvScale = foldMagnitude(uvs);
  let sense = 0;
  for (let t = 0; t < count; t++) {
    const w = foldOrientation(vertices, triangles, t, worldScale);
    const u = uvs.length === vertices.length ? foldOrientation(uvs, triangles, t, uvScale) : 1;
    world.push(w);
    uvSigns.push(u);
    if (w === 0 || u === 0) continue;
    sense += w * u * Math.abs(foldCross2(vertices, triangles, t));
  }
  for (let t = 0; t < count; t++) {
    const w = world[t]!;
    const u = uvSigns[t]!;
    if (w === 0 || u === 0) continue;
    if (sense !== 0 && Math.sign(w * u) !== Math.sign(sense)) continue;
    signs[t] = w;
  }
  return signs;
}

/** Count how many non-fault triangles of a mesh attachment are flipped relative to `setupSigns`. */
export function countFoldedTriangles(vertices: readonly number[], triangles: readonly number[], setupSigns: Int8Array): number {
  if (vertices.length === 0 || setupSigns.length === 0) return 0;
  const scale = foldMagnitude(vertices);
  let folded = 0;
  for (let t = 0; t < setupSigns.length; t++) {
    const before = setupSigns[t]!;
    if (before === 0) continue;
    const now = foldOrientation(vertices, triangles, t, scale);
    if (now === -before) folded++;
  }
  return folded;
}
