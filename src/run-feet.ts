import { contactKeysLines } from './contacts.ts';
import { FRONTAL_DISAGREE, legsOf, PLANT_SWITCH, STANCE_BOUNDS, STILL_SPEED } from './legs.ts';
import type { BlendHold, Closure, Feet, Floor, FreeAnkleShift, LegScale, LegSegmentRatio, Lowered, Side, SupportScaleRun, SupportSignal } from './legs.ts';
import type { JointMap, Rest } from './map.ts';
import { TRAVEL_IN_PLACE, type PoseSequence } from './pose.ts';
import type { Retarget } from './retarget.ts';

export function describeFeet(r: Retarget, seq: PoseSequence, map: JointMap, rest: Rest, say: (line: string) => void) {
  if (r.pivot !== null) say(`  PIVOT  bone "${r.pivot.bone}"'s origin is ${r.pivot.distance.toFixed(2)} units (${r.pivot.hipWidths.toFixed(3)} hip widths) from its thigh roots' midpoint (${r.pivot.roots.join(' + ')}): dx ${r.pivot.offset[0].toFixed(2)}, dy ${r.pivot.offset[1].toFixed(2)}, at setup — the pivot every hip turn swings the legs about`);
  if (r.feet !== null) {
    const f = r.feet;
    const span = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
    say(`  FEET   ${r.planted ? 'planted' : 'read, not planted (no --plant-feet)'}: leg length (median hip → ankle) r ${f.legLength.r.toFixed(1)}px, l ${f.legLength.l.toFixed(1)}px; ${f.supports.length} support span(s), ${f.changes.filter((c) => c.from !== null).length} change(s) of support, ${f.jumps.length} jump(s), ${f.steps.length} step(s)`);
    for (const sg of r.segments) say(`  FEET   ${segmentLine(sg)}`);
    say(`  FEET   supports: ${f.supports.map((x) => `${x.side} ${span(x.frames)}`).join(', ') || 'none'}`);
    // rig-c/pose#303: with contact keys, their stride lines stand in for #280's (the keys decide the frames they cover).
    const signal = f.signal === undefined ? [] : signalLines(f.signal, f.supports);
    for (const l of f.contactKeys === undefined ? signal : [...signal.filter((x) => !x.startsWith('stride ')), ...contactKeysLines(f)]) say(`  FEET   ${l}`);
    say(`  FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): ${f.jumps.map(span).join(', ') || 'none'}`);
    if (f.lowered !== undefined) say(`  FEET   ${loweredLine(f.lowered)}`);
    if (f.tracked !== undefined) say(`  FEET   tracked (the lower foot supports on the floor, following its scaled ankle track until still, rig-c/pose#119): ${f.tracked.map((x) => `${x.side} ${span(x.frames)}`).join(', ')}`);
    if (r.closure !== null) say(`  FEET   ${travelLine(r.closure)}`);
    else say(`  FEET   steps (the supporting ankle > 0.03 leg lengths a frame; re-planted after 2 frames < 0.01): ${f.steps.map((x) => `${x.side} ${span(x.frames)} → ${x.to === null ? 'the pose\'s travel' : `${x.to} supports`}, ${x.replant === null ? 'never re-planted' : `re-planted at ${x.replant}`}`).join('; ') || 'none'}`);
    if (r.floor !== null) {
      const legBones = legBonesOf(map);
      if (legBones !== null) say(`  FEET   ${floorLine(r.floor, setupLegs(rest, legBones))}`);
    }
    if (r.blendHold !== null) for (const l of blendLines(r.blendHold, r.times)) say(`  FEET   ${l}`);
  }
  if (seq.travel === TRAVEL_IN_PLACE && !r.planted) say(`  TRAVEL ${openTravelLine(r.openDrift)}`);
}

/** Each leg's first bone (its root, the thigh) and last bone (whose tip is the ankle), when the map has both. */
export function legBonesOf(map: JointMap): { r: { root: string; ankle: string }; l: { root: string; ankle: string } } | null {
  const l = legsOf(map, 'reading the feet');
  if ('problems' in l) return null;
  return { r: { root: l.legs.r.chain.bones[0]!, ankle: l.legs.r.ankleBone }, l: { root: l.legs.l.chain.bones[0]!, ankle: l.legs.l.ankleBone } };
}

/** Each side's rig leg at setup, world units: its thigh's origin to its ankle (the leg's last bone's tip), by rig-c's setup pose. */
export function setupLegs(rest: Rest, legs: { r: { root: string; ankle: string }; l: { root: string; ankle: string } }): { r: number; l: number } {
  const of = (s: 'r' | 'l') => {
    const o = rest.get(legs[s].root)!;
    const b = rest.get(legs[s].ankle)!;
    return Math.hypot(b.worldX + b.a * b.length - o.worldX, b.worldY + b.c * b.length - o.worldY);
  };
  return { r: of('r'), l: of('l') };
}

/**
 * The FEET floor line (#85): the floor's world y and where it came from, each
 * support span's shift onto it in world units and in that side's rig leg at
 * setup, and the shifts' range in the two legs' mean.
 */
export function floorLine(floor: Floor, leg: { r: number; l: number }): string {
  const span = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
  const sign = (v: number, d: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(d)}`;
  const ss = floor.shifts.map((x) => x.shift);
  const lo = Math.min(...ss);
  const hi = Math.max(...ss);
  const mean = (leg.r + leg.l) / 2;
  return `floor: world y ${floor.y.toFixed(2)} (${floor.given ? 'given by --floor' : `the median of the ${floor.shifts.length} support span(s)' planted heights`}); each span's supporting ankle moved onto it, the hip and everything above with it — shift per span in units (leg lengths: the rig's at setup, thigh origin → ankle, r ${leg.r.toFixed(1)}, l ${leg.l.toFixed(1)} units): ${floor.shifts.map((x) => `${x.side} ${span(x.frames)} ${sign(x.shift, 2)} (${sign(x.shift / leg[x.side], 4)})`).join(', ')}; range ${sign(lo, 2)} … ${sign(hi, 2)} units = ${((hi - lo) / mean).toFixed(4)} leg lengths`;
}

/**
 * The lower-ankle line (rig-c/pose#113): under --plant-feet on a sequence not
 * declared in place, the frames whose supporting foot differs from the reading
 * before #113 — today's side, then the side read from the lower ankle ("none":
 * no foot supports, the hip follows the pose).
 */
const CAUSE: Record<NonNullable<Lowered['cause']>, string> = {
  released: 'released: the lower ankle could not take support, released by a step or moving',
  higher: 'the only foot free to take support was the higher one',
};
function loweredLine(lowered: readonly Lowered[]): string {
  const side = (s: Side | null) => s ?? 'none';
  const span = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
  const head = `support read from the lower ankle (a foot ≥ ${PLANT_SWITCH} leg lengths higher than the other does not take support, rig-c/pose#113)`;
  if (lowered.length === 0) return `${head}: no frame reads differently from before`;
  const frames = lowered.reduce((k, x) => k + x.frames[1] - x.frames[0] + 1, 0);
  return `${head}: ${frames} frame(s) read differently from before — ${lowered.map((x) => `frames ${span(x.frames)} ${side(x.was)} → ${side(x.now)}${x.cause === undefined ? '' : ` (${CAUSE[x.cause]})`}`).join(', ')}`;
}

/**
 * The support-signal lines (rig-c/pose#280). On a clip read as frontal: two
 * lines — how often the ankle's vertical speed contradicts ankle height against
 * `FRONTAL_DISAGREE`, and where the stride shows (in depth) — then one line per
 * support span (a stride) naming the signal that decided its frames and what
 * ankle height alone would have read. On any other clip ankle height decided as
 * before and nothing is printed: the output of a clip the second signal does not
 * decide stays as it was, in every mode (`Feet.signal` still carries the figures).
 */
export function signalLines(sig: SupportSignal, supports: Feet['supports']): string[] {
  const span = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
  const n = Math.round(FRONTAL_DISAGREE * 100);
  const pct = sig.read === 0 ? 0 : (100 * sig.contradict.length) / sig.read;
  const ranges = `x · y against the hips: r ${sig.range.r.x.toFixed(1)} · ${sig.range.r.y.toFixed(1)} px, l ${sig.range.l.x.toFixed(1)} · ${sig.range.l.y.toFixed(1)} px`;
  const contra = `${sig.contradict.length} of ${sig.read} frame(s) (${pct.toFixed(1)} %`;
  if (!sig.frontal) {
    // rig-c/pose#379: the one case named — the clip contradicts past the share and strides in depth, but its ground does not move enough for the speed to tell a still ankle from it.
    const inDepth = (['r', 'l'] as const).every((s) => sig.range[s].y > sig.range[s].x);
    if (sig.groundResolved || !inDepth || sig.read === 0 || !(sig.contradict.length > FRONTAL_DISAGREE * sig.read)) return [];
    const ground = `feet ${sig.ground.r.toFixed(2)} · ${sig.ground.l.toFixed(2)} px, hips ${sig.hipStep.toFixed(2)}`;
    return [`support: ankle height — vertical speed contradicts it on ${contra}, past ${n} %) but the ground moves under ${STILL_SPEED} leg lengths a frame (${ground}): a still ankle reads as ground, so it cannot decide (rig-c/pose#379)`];
  }
  const out = [
    `support: ankle vertical speed (rig-c/pose#280) — it contradicts ankle height on ${contra}, past ${n} %): the lower ankle moving while the higher moves with the ground`,
    `support: read as a frontal view — ankles move more in y than x (${ranges}); ankle height only where neither foot moves with the ground`,
  ];
  for (const sp of supports) {
    let speed = 0;
    let height = 0;
    let both = 0;
    let differ = 0;
    const was = new Set<string>();
    for (let i = sp.frames[0]; i <= sp.frames[1]; i++) {
      if (sig.by[i] === 'speed') speed++;
      else if (sig.by[i] === 'height') height++;
      if (sig.contact[i] === 'both') both++;
      if (sig.height[i] !== sp.side) {
        differ++;
        was.add(sig.height[i] ?? 'none');
      }
    }
    const by = speed > 0 ? `ankle vertical speed on ${speed} frame(s)${height > 0 ? `, ankle height on ${height} (neither foot moved with the ground)` : ''}` : `ankle height on ${height} frame(s) (neither foot moved with the ground)`;
    const alone = differ === 0 ? 'ankle height alone reads the same' : `ankle height alone would read ${[...was].join(' or ')} on ${differ} of them`;
    out.push(`stride ${sp.side} ${span(sp.frames)}: ${by} (both feet down on ${both}); ${alone}`);
  }
  return out;
}

/**
 * The in-place line without --plant-feet (rig-c/pose#242): what the declaration still changes, and the one thing it
 * cannot without planted feet — the loop closure, which spreads back the planted hip's drift. `drift` is the
 * translated bone's x on the last frame less the first (null: the map translates no bone).
 */
export function openTravelLine(drift: number | null): string {
  const hip = drift === null ? 'and the map translates no bone' : `so the hip follows the pose's own travel: x ${drift >= 0 ? '+' : ''}${drift.toFixed(2)} units from the first frame to the last, not closed`;
  return `sequence declares travel: ${TRAVEL_IN_PLACE} but --plant-feet is off — its supports and the head nod are read in place as with it; the loop closure is --plant-feet's (it closes the planted hip), ${hip}`;
}

/** The in-place line (rig-c/pose#92): what --plant-feet did instead of holding the foot, and the loop's closure. */
export function travelLine(c: Closure): string {
  const per = c.frames > 1 ? Math.abs(c.drift) / (c.frames - 1) : 0;
  return `in place (the sequence's travel "${TRAVEL_IN_PLACE}"): each supporting foot follows its own ankle's picture x, scaled, instead of being held where it planted, and no step releases it; the hip's x travelled ${c.drift >= 0 ? '+' : ''}${c.drift.toFixed(2)} units from the first frame to the last, closed — spread back over the ${c.frames} frames (${per.toFixed(3)} units a frame), so the last frame's hip x is the first's`;
}

/**
 * The FEET blend lines (#85): one per run of blend frames whose supporting leg
 * was stretched to keep its ankle on the floor, with the stretch keyed; one per
 * run whose stretch fell past its bounds (`past the bounds`, as STANCE says it).
 */
export function blendLines(h: BlendHold, times: readonly number[]): string[] {
  const span = (x: [number, number]) => (x[0] === x[1] ? `frame ${x[0]} (t=${times[x[0]]!.toFixed(3)}s)` : `frames ${x[0]}–${x[1]} (t=${times[x[0]]!.toFixed(3)}–${times[x[1]]!.toFixed(3)}s)`);
  const out: string[] = [];
  for (const r of h.runs) out.push(`blend held on the floor: supporting foot ${r.side} ${span(r.frames)} — the hip blends between two derivations there, so its leg is stretched by k ${r.k.min.toFixed(4)}–${r.k.max.toFixed(4)} within ${boundText([r.lower ?? h.bounds[0], h.bounds[1]])} to keep the ankle on the floor`);
  if (h.runs.length === 0) out.push('blend held on the floor: no blend frame left a supporting ankle off the floor');
  if (h.range !== undefined) out.push(legRangeLine('supporting', h.range, h.bounds));
  for (const o of h.over) out.push(`past the bounds: supporting foot ${o.side} ${span(o.frames)} — ${o.needed === null ? 'its ankle is not below its leg\'s root, so no stretch reaches the floor' : `the floor needed k ${o.needed.toFixed(4)}, past ${boundText(o.bound ?? h.bounds)}; held at the bound`}, the foot left up to ${o.left.toFixed(2)} units from the floor`);
  return out;
}

/** The units the STANCE lines print against (rig-c/pose#237): FEET's leg length, the straight leg, and the rig's leg at setup. */
export interface StanceUnit {
  /** FEET's: each side's median picture length hip → ankle, px. */
  legLength: Record<Side, number>;
  /** Each side's 95th-percentile picture length hip → ankle, px. */
  straight: Record<Side, number>;
  /** Each side's rig leg at setup, thigh origin → ankle, world units. */
  rigLeg: Record<Side, number> | null;
}

/** `v` leg lengths in each side's px: `r 10.5 / l 10.6 px`. */
export function pxPair(v: number, legLength: Record<Side, number>): string {
  return `r ${(v * legLength.r).toFixed(1)} / l ${(v * legLength.l).toFixed(1)} px`;
}

/** The STANCE unit line (rig-c/pose#237): --stance in FEET's leg length, in px and as a share of the straight leg LEG-SCALE's percentile reads. */
export function stanceUnitLine(tolerance: number, u: StanceUnit): string {
  const share = (s: Side) => (tolerance * u.legLength[s]) / u.straight[s];
  return `unit: --stance ${tolerance} is in FEET's leg length (each side's median picture length hip → ankle, r ${u.legLength.r.toFixed(1)} / l ${u.legLength.l.toFixed(1)} px), not a straight length (a 95th percentile, as LEG-SCALE reads a segment's: the straight leg hip → ankle r ${u.straight.r.toFixed(1)} / l ${u.straight.l.toFixed(1)} px): ${tolerance} leg lengths = ${pxPair(tolerance, u.legLength)} = r ${share('r').toFixed(4)} / l ${share('l').toFixed(4)} of the straight leg`;
}

/** A free ankle's shift by the clamps, in its rig leg and in FEET's px: `up to 0.1500 leg lengths (22.6 px) above, up to … below`. */
export function shiftText(m: FreeAnkleShift, unit: { legLength: Record<Side, number> | null; rigLeg: Record<Side, number> | null } | undefined, against: string): string {
  const one = (x: { legLengths: number }, way: string) => `up to ${x.legLengths.toFixed(4)} leg lengths${unit?.legLength == null ? '' : ` (${(x.legLengths * unit.legLength[m.side]).toFixed(1)} px of FEET's)`} ${way}`;
  const parts = [...(m.above === null ? [] : [one(m.above, `above ${against}`)]), ...(m.below === null ? [] : [one(m.below, `below ${against}`)])];
  const leg = unit?.rigLeg == null ? '' : ` (leg lengths: the rig's ${m.side} leg at setup, thigh origin → ankle, ${unit.rigLeg[m.side].toFixed(1)} units)`;
  return `${parts.length === 0 ? `by 0 leg lengths, at ${against}` : parts.join(' and ')}${leg}`;
}

/** The FEET segment line (rig-c/pose#237): a mapped leg segment's picture length ÷ straight, read with or without --leg-scale. */
export function segmentLine(sg: LegSegmentRatio): string {
  const head = `segment chain "${sg.chain}" bone "${sg.bone}" (${sg.joints[0]} → ${sg.joints[1]})`;
  if (sg.straight === null || sg.ratio === null) return `${head}: picture length ÷ straight not measured — ${sg.why ?? 'no straight length'}`;
  return `${head}: picture length ÷ straight length (${sg.straight.toFixed(1)}px, the one --leg-scale scales against) min ${sg.ratio.min.toFixed(4)} · median ${sg.ratio.median.toFixed(4)} · max ${sg.ratio.max.toFixed(4)} — the scale --leg-scale asks before its clamp, read with or without it`;
}

/** A bound as the lines print it: the default's figures as written, a derived lower bound to 4 places (#95). */
export function boundText(b: readonly [number, number]): string {
  return `[${b[0] === STANCE_BOUNDS[0] ? `${b[0]}` : b[0].toFixed(4)}, ${b[1]}]`;
}

/** The #95 line: where the picture folds a leg below the default lower bound, that fold is the frame's lower bound. */
export function legRangeLine(which: 'free' | 'supporting', range: Partial<Record<'r' | 'l', number>>, bounds: readonly [number, number]): string {
  const sides = (['r', 'l'] as const).filter((s) => range[s] !== undefined).map((s) => `${s} ${range[s]!.toFixed(4)}`);
  return `bound from the leg's own range: on a frame where the picture folds the ${which} leg below ${bounds[0]} of its straight length (hip → ankle, its 95th percentile), the lower bound is that fold — lowest ${sides.join(', ')}; the upper stays ${bounds[1]}`;
}

/** A LEG-SCALE line: the segment, its straight length, its ratio's spread, and the frames clamped (with the asked value, #225). */
export function legScaleLine(l: LegScale, times: readonly number[], legLength: Record<Side, number> | null = null, rigLeg: Record<Side, number> | null = null): string {
  const span = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
  const count = (rs: Array<[number, number]>) => rs.reduce((k, x) => k + x[1] - x[0] + 1, 0);
  const val = (r: { min: number; max: number }) => (r.min.toFixed(3) === r.max.toFixed(3) ? r.min.toFixed(3) : `${r.min.toFixed(3)}–${r.max.toFixed(3)}`);
  const askedOf = (x: [number, number], kind: 'low' | 'high'): string => {
    const c = l.clamped?.find((r) => r.limit === kind && r.frames[0] === x[0] && r.frames[1] === x[1]);
    if (c !== undefined) return `asked ${val(c.asked)}`;
    const sub = l.asked.slice(x[0], x[1] + 1);
    return sub.length === 0 ? '' : `asked ${val({ min: Math.min(...sub), max: Math.max(...sub) })}`;
  };
  const clamp = (rs: Array<[number, number]>, at: number, how: string, kind: 'low' | 'high') => {
    if (rs.length === 0) return `none ${how} ${at}`;
    const detail = rs.length === 1 ? ` (${askedOf(rs[0]!, kind)})` : ` (${rs.map((x) => `${span(x)}: ${askedOf(x, kind)}`).join(', ')})`;
    return `${count(rs)} frame(s) ${how} ${at}, clamped (frames ${rs.map(span).join(', ')})${detail}`;
  };
  // #237: the straight length against FEET's leg length, the limits in px, and what the clamps did to a free ankle.
  const side: Side = l.joints[0].startsWith('r_') ? 'r' : 'l';
  const share = legLength === null ? '' : ` = ${(l.straight / legLength[side]).toFixed(3)} of FEET's leg length (median hip → ankle, ${side} ${legLength[side].toFixed(1)}px)`;
  const limitsPx = `${(l.limits[0] * l.straight).toFixed(1)}–${(l.limits[1] * l.straight).toFixed(1)}px`;
  const clampedFrames = count(l.low) + count(l.high);
  const free = l.free !== undefined
    ? `; its leg free (the other foot supporting) on ${l.free.count} of its ${clampedFrames} clamped frame(s) (frames ${l.free.frames.map(span).join(', ')}): the clamps on that leg left the free ankle ${shiftText(l.free, { legLength, rigLeg }, "the picture's (the leg at picture length ÷ straight)")}`
    : clampedFrames > 0 && legLength !== null ? `; its leg free on none of its ${clampedFrames} clamped frame(s)` : '';
  return `chain "${l.chain}" bone "${l.bone}" (${l.joints[0]} → ${l.joints[1]}): straight length ${l.straight.toFixed(1)}px (larger 95th percentile of ${times.length} frames, both legs)${share}; picture length ÷ straight ${l.ratio.min.toFixed(3)} … ${l.ratio.max.toFixed(3)} (median ${l.ratio.median.toFixed(3)}); scalex keyed in [${l.limits[0]}, ${l.limits[1]}] of the straight length (${limitsPx}): ${clamp(l.low, l.limits[0], 'under', 'low')}; ${clamp(l.high, l.limits[1], 'over', 'high')}${free}`;
}

/**
 * rig-c/pose#287: when `--leg-scale`'s range clamps no frame on any leg segment
 * (no run under the floor, none over the ceiling, no supporting frame scaled past
 * the floor), the clause naming the range and the picture's own spread across
 * every segment, so a reader learns the range never bound and what floor would.
 * Null when any frame was clamped, or with no segment scaled.
 */
export function legScaleNoClamp(ls: readonly LegScale[]): string | null {
  if (ls.length === 0 || ls.some((l) => l.low.length > 0 || l.high.length > 0 || (l.support ?? []).length > 0)) return null;
  const [floor, ceiling] = ls[0]!.limits;
  const min = Math.min(...ls.map((l) => l.ratio.min));
  const max = Math.max(...ls.map((l) => l.ratio.max));
  return `no frame clamped on any leg segment: the range [${floor}, ${ceiling}] holds the picture's whole spread, picture length ÷ straight ${min.toFixed(3)} … ${max.toFixed(3)} over the ${ls.length} segment(s), so each segment is scaled to the picture on every frame; a floor above ${min.toFixed(3)} would clamp`;
}

/** A LEG-SCALE past the floor (support) line (rig-c/pose#133): the supporting leg segment scaled below `--leg-scale`'s floor down to #95's bound. */
export function supportScaleLine(l: LegScale, s: SupportScaleRun, times: readonly number[]): string {
  const span = (x: [number, number]) => (x[0] === x[1] ? `frame ${x[0]} (t=${times[x[0]]!.toFixed(3)}s)` : `frames ${x[0]}–${x[1]} (t=${times[x[0]]!.toFixed(3)}–${times[x[1]]!.toFixed(3)}s)`);
  const val = (r: { min: number; max: number }) => (r.min === r.max ? r.min.toFixed(4) : `${r.min.toFixed(4)}–${r.max.toFixed(4)}`);
  if (s.clamped !== undefined) {
    return `past the floor (support): chain "${l.chain}" bone "${l.bone}" (supporting foot ${s.side}) ${span(s.frames)} — asked ${val(s.asked)} under ${l.limits[0]}, clamped at the leg's own range ${s.clamped.bound.toFixed(4)} (#95), used ${val(s.used)}; hip rose by up to +${s.clamped.hipRise.toFixed(2)} units (never sinks)`;
  }
  return `past the floor (support): chain "${l.chain}" bone "${l.bone}" (supporting foot ${s.side}) ${span(s.frames)} — asked ${val(s.asked)} under ${l.limits[0]}, used ${val(s.used)} (within the leg's own range, #95; ankle stays on the floor)`;
}
