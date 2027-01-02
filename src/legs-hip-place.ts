import type { Pt, Side, Feet, Floor, BlendFrame, Closure } from './legs-model.ts';
import { percentile, PLANT_BLEND } from './legs-model.ts';
import { Refusal } from './problems.ts';
import { closeHeights, cycleDrift } from './legs-loop.ts';
import { applyDrift, floorShifts, plantInputs } from './legs-plant.ts';

function checkSupportBounds(supports: Feet['supports'], n: number, label: string): void {
  for (const sp of supports) {
    const [a, b] = sp.frames;
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a || b >= n) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `${label} span [${a}, ${b}] outside [0, ${n - 1}]; hip placement needs valid frame bounds` }]);
    }
  }
}

function findBlendEnd(support: readonly (Side | null)[], start: number, side: Side, n: number): number {
  let end = start;
  while (end + 1 < n && (support[end + 1] ?? null) === side) end++;
  return end;
}

/**
 * The hip's world origin on every frame, from the supporting foot, with every
 * support span on one floor (rig-c/pose#85). `offset(i, side)` is the ankle's
 * posed position relative to the hip's origin on frame i; `travel(i)` the
 * pose's own travel of the hip from frame 0, world. `start` is the hip's origin
 * on frame 0 (its setup origin).
 */
export function plantHip(feet: Feet, offset: (i: number, s: Side) => Pt, travel: (i: number) => Pt, start: Pt, floor?: number, follow?: (i: number, s: Side) => number, track?: (i: number, s: Side) => number, held?: (i: number, s: Side, at: number) => Pt): { hip: Pt[]; floor: Floor | null; blends: BlendFrame[]; closure: Closure | null } {
  if (floor !== undefined && !Number.isFinite(floor)) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `floor ${floor}; hip placement needs a finite floor height` }]);
  }
  const n = feet.support.length;
  checkSupportBounds(feet.supports, n, 'support');
  if (feet.tracked !== undefined) checkSupportBounds(feet.tracked, n, 'tracked');
  const placeHip = placeHipPass.bind(null, plantInputs(feet, track, held));
  const picture = placeHip(feet, offset, travel, start, null, follow);
  const read = feet.supports.map((sp) => picture.anchors.get(sp.frames[0]));
  if (read.length === 0) return { hip: picture.hip, floor: null, blends: picture.blends, closure: null };
  const missing = read.indexOf(undefined);
  if (missing >= 0) throw new Refusal([{ code: 'LEGS_MAP', text: `support on frame ${feet.supports[missing]!.frames[0]} has no plant; each support must start at a plant` }]);
  const heights = follow === undefined ? (read as number[]) : closeHeights(read as number[], feet.supports);
  const y = floor ?? percentile(heights, 0.5);
  const shifts = floorShifts(feet, heights, y);
  const placed = placeHip(feet, offset, travel, start, y, follow);
  const closure = follow === undefined ? null : closeLoop(placed.hip, feet.supports);
  return { hip: placed.hip, floor: { y, given: floor !== undefined, shifts }, blends: placed.blends, closure };
}

/**
 * Close an in-place loop (rig-c/pose#92, #224): subtract the per-cycle x drift
 * when support spans repeat across multiple cycles, otherwise subtract the
 * whole-clip displacement `hip[n - 1].x - hip[0].x`. In place.
 */
export function closeLoop(hip: Pt[], supports?: Feet['supports']): Closure {
  const n = hip.length;
  for (let i = 0; i < n; i++) {
    const point = Object.hasOwn(hip, i) ? hip[i] : undefined;
    if (point === undefined || point.length !== 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `invalid hip ${point} on frame ${i}; loop closure needs finite [x, y] coordinates per frame` }]);
    }
  }
  if (n <= 1) return { drift: 0, frames: n };
  let perFrame = (hip[n - 1]![0] - hip[0]![0]) / (n - 1);
  if (supports !== undefined && supports.length > 0) {
    perFrame = cycleDrift(hip, supports, n, perFrame);
  }
  return applyDrift(hip, perFrame);
}

/**
 * The hip placed from the supporting foot, each plant's anchor held where the
 * picture puts it (`floorY` null) or at world y `floorY`; and each plant's
 * picture anchor y, by the frame its support span starts on.
 */
function placeHipPass({ track, held, tracked }: ReturnType<typeof plantInputs>, feet: Feet, offset: (i: number, s: Side) => Pt, travel: (i: number) => Pt, start: Pt, floorY: number | null, follow?: (i: number, s: Side) => number): { hip: Pt[]; anchors: Map<number, number>; blends: BlendFrame[] } {
  const n = feet.support.length;
  const hip: Pt[] = [];
  const anchors = new Map<number, number>();
  const blends: BlendFrame[] = [];
  const trkX = track ?? follow;
  type Mode =
    | { kind: 'plant'; side: Side; anchor: Pt; from: number }
    | { kind: 'track'; side: Side; anchor: Pt; from: number; at: Pt }
    | { kind: 'travel'; from: number; at: Pt; end?: number; land?: number; carry?: number };
  const plantOffset = (side: Side, i: number, from: number): Pt => {
    if (held === undefined || (feet.support[i] ?? null) === side) return offset(i, side);
    let last = i;
    while (last > from && (feet.support[last] ?? null) !== side) last--;
    return held(i, side, last);
  };
  const of = (mode: Mode, i: number): Pt => {
    if (mode.kind === 'plant') {
      const o = plantOffset(mode.side, i, mode.from);
      const dx = follow === undefined ? 0 : follow(i, mode.side) - follow(mode.from, mode.side);
      return [mode.anchor[0] + dx - o[0], mode.anchor[1] - o[1]];
    }
    if (mode.kind === 'track') {
      const o = offset(i, mode.side);
      const dx = trkX === undefined ? o[0] - offset(mode.from, mode.side)[0] : trkX(i, mode.side) - trkX(mode.from, mode.side);
      const y = floorY === null ? mode.at[1] + travel(i)[1] - travel(mode.from)[1] : mode.anchor[1] - o[1];
      return [mode.anchor[0] + dx - o[0], y];
    }
    const a = travel(i);
    const b = travel(mode.from);
    let y = mode.at[1] + a[1] - b[1];
    if (mode.carry !== undefined && mode.land !== undefined && mode.end !== undefined && floorY !== null) {
      if ((mode.land < n || follow !== undefined) && mode.land > mode.from) {
        y += mode.carry * ((Math.min(i, mode.land) - mode.from) / (mode.land - mode.from));
      }
      if (i <= mode.end) {
        y = Math.max(y, floorY - Math.min(offset(i, 'r')[1], offset(i, 'l')[1]));
      }
    }
    return [mode.at[0] + a[0] - b[0], y];
  };
  const makeTravel = (startFrame: number, from: number, at: Pt): Mode => {
    let end = startFrame;
    while (end + 1 < n && (feet.support[end + 1] ?? null) === null && (tracked[end + 1] ?? null) === null) end++;
    const isJump = floorY !== null && feet.jumps.some(([ja, jb]) => ja <= end && jb >= startFrame);
    if (!isJump) return { kind: 'travel', from, at };
    const land = end + 1;
    let carry = 0;
    const landIdx = land < n ? land : follow !== undefined ? 0 : -1;
    const landSide = landIdx >= 0 ? (feet.support[landIdx] ?? tracked[landIdx] ?? null) : null;
    if (landSide !== null) {
      const rawLandY = at[1] + travel(landIdx)[1] - travel(from)[1];
      const targetLandY = floorY - offset(landIdx, landSide)[1];
      carry = targetLandY - rawLandY;
    }
    return { kind: 'travel', from, at, end, land, carry };
  };
  const plant = (i: number, side: Side, at: Pt): Mode => {
    anchors.set(i, at[1]);
    return { kind: 'plant', side, anchor: [at[0], floorY ?? at[1]], from: i };
  };
  let mode: Mode | null = null;
  let from: Mode | null = null;
  let blendAt = -1;
  let blendEnd = -1;
  let blendToFlight = false;
  for (let i = 0; i < n; i++) {
    const s = feet.support[i] ?? null;
    const tr = s === null ? (tracked[i] ?? null) : null;
    if (i === 0) {
      if (s !== null) {
        const o = offset(0, s);
        const startY = floorY === null ? start[1] : floorY - o[1];
        mode = plant(0, s, [start[0] + o[0], start[1] + o[1]]);
        // #224: in a periodic in-place loop whose last frame is in flight, the first cycle's plant blends from that flight just like cycles 2..N.
        if (follow !== undefined && n > 1 && (feet.support[n - 1] ?? null) === null && (tracked[n - 1] ?? null) === null) {
          from = { kind: 'travel', from: 0, at: [start[0], startY] };
          blendAt = 0;
          blendEnd = findBlendEnd(feet.support, 0, s, n);
          blendToFlight =
            blendEnd + 1 < n && (feet.support[blendEnd + 1] ?? null) === null && (tracked[blendEnd + 1] ?? null) === null;
        }
      } else if (tr !== null) {
        const o = offset(0, tr);
        mode = { kind: 'track', side: tr, anchor: [start[0] + o[0], floorY ?? (start[1] + o[1])], from: 0, at: start };
      } else {
        mode = makeTravel(0, 0, start);
      }
    } else if (s !== null) {
      if (mode!.kind !== 'plant' || mode!.side !== s) {
        const here = of(mode!, i);
        const o = offset(i, s);
        from = mode;
        mode = plant(i, s, [here[0] + o[0], here[1] + o[1]]);
        blendAt = i;
        blendEnd = findBlendEnd(feet.support, i, s, n);
        blendToFlight =
          blendEnd + 1 < n && (feet.support[blendEnd + 1] ?? null) === null && (tracked[blendEnd + 1] ?? null) === null;
      }
    } else if (tr !== null) {
      if (mode!.kind !== 'track' || mode!.side !== tr) {
        const prev = hip[i - 1]!;
        const o = offset(i - 1, tr);
        mode = { kind: 'track', side: tr, anchor: [prev[0] + o[0], floorY ?? (prev[1] + o[1])], from: i - 1, at: prev };
        from = null;
        blendAt = -1;
      }
    } else if (mode!.kind !== 'travel') {
      mode = makeTravel(i, i - 1, hip[i - 1]!);
      from = null;
      blendAt = -1;
    }
    const to = of(mode!, i);
    if (from !== null && i - blendAt < PLANT_BLEND) {
      const stepIn = i - blendAt + 1;
      const w = (blendToFlight && blendEnd - blendAt < PLANT_BLEND ? Math.min(stepIn, blendEnd - i + 1) : stepIn) / (PLANT_BLEND + 1);
      const f = of(from, i);
      // #102: blend y only; x takes the new derivation immediately so the planted foot does not slide across the blend.
      hip.push([to[0], f[1] + (to[1] - f[1]) * w]);
      const m = mode!;
      if (m.kind === 'plant') blends.push({ frame: i, side: m.side, y: m.anchor[1] });
    } else {
      from = null;
      hip.push(to);
    }
    const point = hip[i]!;
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `hip [${point}] on frame ${i}; placement needs finite coordinates` }]);
    }
  }
  return { hip, anchors, blends };
}
