import { type JointMap, type Rest } from './map.ts';
import type { SlotTrack } from './switch.ts';
import type { MotionTrack, ReachOrigin, ReachReading, SliderTrack } from './retarget-types.ts';
import { meanSecondDiff, r3, wrap } from './retarget-angles.ts';

/** A reach bone's origin within this many world units of the anchor's, with nothing above it moved, is aimed along the pair: no REACH line. */
export const REACH_OFFSET = 1e-6;

/** Round a second-difference figure, °/frame², to 1e-4. */
const r4 = (v: number) => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * #236: for each reach chain, the bones above it the animation moves — a rotate
 * track, or a translate track other than the anchor's (its travel is in the
 * target too) — and, when there are any, its aim's departure from the pair.
 */
export function reachReadings(rest: Rest, map: JointMap, tracks: ReadonlyArray<MotionTrack | SlotTrack | SliderTrack>, aims: ReadonlyMap<string, { aim: number[]; pair: number[]; length: number }>, anchor: string | null): ReachReading[] {
  const out: ReachReading[] = [];
  if (anchor === null) return out;
  const a0 = rest.get(anchor)!;
  const moved = new Map<string, Set<'rotate' | 'translate'>>();
  for (const tr of tracks) {
    if (!('bone' in tr) || (tr.property !== 'rotate' && tr.property !== 'translate')) continue;
    if (tr.property === 'translate' && tr.bone === anchor) continue;
    const s = moved.get(tr.bone) ?? new Set();
    s.add(tr.property);
    moved.set(tr.bone, s);
  }
  for (const c of map.chains) {
    const got = aims.get(c.name);
    if (!c.reach || got === undefined) continue;
    const b = c.bones[0]!;
    const above: ReachReading['above'] = [];
    for (let a = rest.get(b)?.parent ?? null; a !== null; a = rest.get(a)?.parent ?? null) {
      for (const property of ['rotate', 'translate'] as const) {
        if (moved.get(a)?.has(property) !== true) continue;
        above.push({ bone: a, property, chain: property === 'rotate' ? (map.chains.find((x) => x.bones.includes(a))?.name ?? null) : null });
      }
    }
    const bo = rest.get(b)!;
    const units = Math.hypot(bo.worldX - a0.worldX, bo.worldY - a0.worldY);
    if (above.length === 0 && units <= REACH_OFFSET) continue;
    const dep = got.aim.map((v, i) => wrap(v - got.pair[i]!));
    let frame = 0;
    for (let i = 1; i < dep.length; i++) if (Math.abs(dep[i]!) > Math.abs(dep[frame]!)) frame = i;
    const d2 = meanSecondDiff([dep]).value;
    const aimD2 = meanSecondDiff([got.aim]).value;
    const pairD2 = meanSecondDiff([got.pair]).value;
    out.push({
      chain: c.name,
      bone: b,
      joints: [c.joints[0]!, c.joints[1]!],
      anchor,
      offset: { units: r3(units), ofLength: got.length > 0 ? r3(units / got.length) : 0 },
      above,
      departure: { max: r3(Math.abs(dep[frame] ?? 0)), frame, meanD2: d2 === null ? null : r4(d2) },
      aimD2: aimD2 === null ? null : r4(aimD2),
      pairD2: pairD2 === null ? null : r4(pairD2),
      ratio: aimD2 === null || pairD2 === null || r4(pairD2) === 0 ? null : Number((aimD2 / pairD2).toFixed(3)),
    });
  }
  return out;
}

/**
 * #282: a reach bone whose origin sits more than this fraction of the segment
 * from the source joint is warned. The aim from an origin a fraction f up the
 * pair turns about 1 ÷ (1 − f) times the pair's turn (#236's lever: the example
 * wave's trunk, f = 0.5, measured 2.00×); 0.2 is 1.25×, a quarter more turn
 * than the pose has.
 */
export const REACH_ORIGIN_WARN = 0.2;

/** #282: each reach chain's origin against the anchor's, at setup and as posed, in map order. */
export function reachOrigins(rest: Rest, map: JointMap, aims: ReadonlyMap<string, { length: number }>, gaps: ReadonlyMap<string, number[]>, anchor: string | null): ReachOrigin[] {
  const out: ReachOrigin[] = [];
  if (anchor === null) return out;
  const a0 = rest.get(anchor)!;
  for (const c of map.chains) {
    const got = aims.get(c.name);
    const g = gaps.get(c.name);
    if (!c.reach || got === undefined || g === undefined) continue;
    const b = c.bones[0]!;
    const bo = rest.get(b)!;
    const setup = r3(Math.hypot(bo.worldX - a0.worldX, bo.worldY - a0.worldY));
    let frame = 0;
    for (let i = 1; i < g.length; i++) if (g[i]! > g[frame]!) frame = i;
    const max = r3(g[frame] ?? 0);
    const segment = r3(got.length);
    const ofSegment = got.length > 0 ? r3(Math.max(setup, max) / got.length) : 0;
    out.push({ chain: c.name, bone: b, joints: [c.joints[0]!, c.joints[1]!], anchor, setup, posed: { max, frame }, segment, ofSegment, warn: ofSegment > REACH_ORIGIN_WARN, threshold: REACH_ORIGIN_WARN });
  }
  return out;
}

/** #282: the `REACH-ORIGIN` line, one per reach chain. */
export function reachOriginLine(e: ReachOrigin, times: readonly number[]): string {
  return `chain "${e.chain}" bone "${e.bone}" (${e.joints[0]} → ${e.joints[1]}): its origin ${e.setup.toFixed(2)} units from the source joint ${e.joints[0]} (bone "${e.anchor}"'s origin) at setup, up to ${e.posed.max.toFixed(2)} on the frames (frame ${e.posed.frame}, t=${times[e.posed.frame]!.toFixed(3)}s): ${e.ofSegment.toFixed(3)} of the ${e.segment.toFixed(2)}-unit segment`;
}

/** #282: the WARN of a reach chain whose origin sits past REACH_ORIGIN_WARN of the segment. */
export function reachOriginWarn(e: ReachOrigin): string {
  return `REACH_ORIGIN: chain "${e.chain}" bone "${e.bone}" starts ${e.ofSegment.toFixed(3)} of the segment from ${e.joints[0]}, past ${e.threshold.toFixed(2)}: re-aimed from there, it turns more than the pair (JITTER bone "${e.bone}"); "reach": false follows the measured angle`;
}

/** The `REACH` line of a reach chain whose aim departs from its pair (#236). */
export function reachCostLine(e: ReachReading, times: readonly number[]): string {
  const f = (v: number | null) => (v === null ? 'not measured' : `${v.toFixed(4)}°/f²`);
  const why: string[] = [];
  if (e.offset.units > REACH_OFFSET) why.push(`its origin sits ${e.offset.units.toFixed(2)} units from the anchor "${e.anchor}"'s at setup (${e.offset.ofLength.toFixed(3)} of the reached length)`);
  if (e.above.length > 0) why.push(`it hangs below ${e.above.map((x) => `"${x.bone}" (${x.property === 'rotate' ? (x.chain === null ? 'rotate keys' : `turned by chain "${x.chain}"`) : 'translate keys'})`).join(', ')}`);
  const ratio = e.ratio === null ? (e.pairD2 === 0 ? ' — the pair is still' : '') : ` (${e.ratio.toFixed(2)}×)`;
  return `chain "${e.chain}" bone "${e.bone}" (${e.joints[0]} → ${e.joints[1]}) is aimed from its posed origin at the pair's end — ${why.join(', and ')}: the aim departs from the pair's own angle by up to ${e.departure.max.toFixed(3)}° (frame ${e.departure.frame}, t=${times[e.departure.frame]!.toFixed(3)}s), mean |Δ²| of the departure ${f(e.departure.meanD2)}; mean |Δ²| aim ${f(e.aimD2)} against the pair's ${f(e.pairD2)}${ratio} — rotation the pose pair does not have, the cost of "reach"; a reading`;
}
