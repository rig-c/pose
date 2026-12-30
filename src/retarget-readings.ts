/** Pure retarget readings, angle guards and report lines. */
import { aimEnds, type Chain, type JointMap, type Rest } from './map.ts';
import type { Problems } from './problems.ts';
import type { SlotTrack } from './switch.ts';
import type { Hold } from './retarget-points.ts';
import type {
  BendEvent, EndOn, Flip, HeadNodReading, MotionTrack, NodSkipped, PelvisReading,
  RangeDemand, ReachOrigin, ReachReading, RetargetOptions, Short, SliderTrack, TorsoAnchor, Turn,
} from './retarget-types.ts';

/** A limb segment shorter than this fraction of its median picture length has its per-frame angle step capped at `SHORT_STEP_CAP` degrees (rig-c/pose#110). */
export const SHORT_STEP_FRACTION = 0.6;
export const SHORT_STEP_CAP = 30;

/** A run under the short cutoff lasting at least this long, in seconds, is listed as `endOn` (rig-c/pose#22). */
export const END_ON_SECONDS = 0.15;

/**
 * Mean |second difference| of a series of angles, degrees: |wrap(v[i+1] − v[i])
 * − wrap(v[i] − v[i−1])| over every i whose three frames `ok` admits (every
 * frame when it is omitted), and how many triples that was. null on none.
 */
export function meanSecondDiff(series: ReadonlyArray<readonly number[]>, ok?: (i: number) => boolean): { value: number | null; triples: number } {
  let sum = 0;
  let triples = 0;
  for (const v of series) {
    for (let i = 1; i + 1 < v.length; i++) {
      if (ok !== undefined && !(ok(i - 1) && ok(i) && ok(i + 1))) continue;
      sum += Math.abs(wrap(v[i + 1]! - v[i]!) - wrap(v[i]! - v[i - 1]!));
      triples++;
    }
  }
  return { value: triples === 0 ? null : sum / triples, triples };
}

/** A line shorter in the picture than this fraction of its median is turned (rig-c/pose#6: between the front-facing dance's floor, 0.81, and a side-on body's 0.17–0.49). */
export const TURN_FRACTION = 0.5;
/** A turned run lasting at least this long, in seconds, is listed (as `endOn`). */
export const TURN_SECONDS = 0.15;

export function wrap(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export const r3 = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

/** rig-c/pose#288: the pelvis bone's source, from the chain, the track and the keys written. */
export function pelvisReadingOf(chain: Chain | null, given: RetargetOptions['pelvis'], track: ReadonlyArray<number | null> | null, fromTrack: string | null, tracks: ReadonlyArray<MotionTrack | SlotTrack | SliderTrack>): PelvisReading | null {
  if (chain === null && given === undefined) return null;
  const bone = chain?.bones[0] ?? null;
  const keys = bone === null ? null : tracks.find((tr): tr is MotionTrack => 'bone' in tr && tr.bone === bone && tr.property === 'rotate');
  const vs = keys === null || keys === undefined ? [] : keys.keys.map((k) => k.v[0]!);
  const swing = vs.length === 0 ? null : r3(Math.max(...vs) - Math.min(...vs));
  const n = vs.length;
  const declined: Array<[number, number]> = [];
  (track ?? []).forEach((v, i) => {
    if (v !== null) return;
    const last = declined[declined.length - 1];
    if (last !== undefined && last[1] === i - 1) last[1] = i;
    else declined.push([i, i]);
  });
  const onTrack = fromTrack === null ? 0 : (track ?? []).filter((v) => v !== null).length;
  return {
    source: fromTrack !== null ? given!.source : 'hip line',
    trackSource: given?.source ?? null,
    bone,
    chain: chain?.name ?? null,
    swing,
    track: onTrack,
    hipLine: bone === null ? 0 : n - onTrack,
    declined: given === undefined ? [] : declined,
  };
}

/**
 * The PELVIS line (rig-c/pose#288): where the pelvis bone's rotation came from and
 * its swing — "from <source>, swing N°", or "from hip line (no track)".
 */
export function pelvisLine(r: PelvisReading, frames: number): string {
  const spans = (rs: Array<[number, number]>) => rs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
  const where = r.bone === null ? '' : `bone "${r.bone}", chain "${r.chain}"`;
  if (r.bone === null) return `PELVIS: not keyed — the sequence carries a ${r.trackSource} track (${frames - r.declined.reduce((s, [a, b]) => s + b - a + 1, 0)} of ${frames} frames read) and the map has no pelvis chain (one bone, joints r_hip → l_hip); no bone turns with the pelvis`;
  const swing = r.swing === null ? '' : `, swing ${r.swing.toFixed(2)}°`;
  if (r.trackSource === null) return `PELVIS: from hip line (no track)${swing} (${where}; every frame from r_hip → l_hip)${anchorClause(r.anchor)}`;
  if (r.track === 0) return `PELVIS: from hip line (the ${r.trackSource} track read none of the ${frames} frames)${swing} (${where}; every frame from r_hip → l_hip)${anchorClause(r.anchor)}`;
  const rest = r.hipLine === 0 ? `all ${frames} frames from the track` : `${r.track} of ${frames} frames from the track, the hip line on the ${r.hipLine} it declined (frames ${spans(r.declined)})`;
  return `PELVIS: from ${r.source}${swing} (${where}; ${rest})${anchorClause(r.anchor)}`;
}

/** rig-c/pose#344: the PELVIS line's clause for the torso held over the pelvis. */
function anchorClause(a: TorsoAnchor | undefined): string {
  if (a === undefined) return '';
  return `; torso anchored (in-place ${a.gait}): bone "${a.bone}" keyed with the pelvis's counter, "${a.point}" carried on the drawn ${a.joint}'s sideways path about x ${a.x.toFixed(2)} (× ${a.factor.toFixed(4)}, the pelvis's rig ÷ drawn sway; ${a.neck.toFixed(2)} peak to peak, the counter ${a.sway.toFixed(2)}), the pelvis swaying under it`;
}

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

/** What a placed wrist is measured against: the head (#62, the eyes) or the hip (#93, the hips) — two pose joints and the rig's two points. */
export interface Anchor {
  kind: 'head' | 'hip';
  joints: [string, string];
  points: [string, string];
}

/** The hips as `place: "by-hip"` reads them: two pose joints (r_hip, l_hip) and the rig's two hip points. */
export interface Hips {
  joints: [string, string];
  points: [string, string];
}

/**
 * The rig's hip points for `place: "by-hip"` (#93): the two points a chain
 * carrying the hip line (r_hip → l_hip, either way round) names with an "a>b"
 * aim — a pelvis turned by its hip line; else the origins of the first bones of
 * the two chains that start at r_hip and at l_hip — the legs, whose roots are
 * the hip joints; or why the map names neither.
 */
export function hipOf(map: JointMap): Hips | { problem: string } {
  for (const c of map.chains) {
    for (let k = 0; k + 1 < c.joints.length; k++) {
      const a = c.joints[k]!;
      const b = c.joints[k + 1]!;
      if (!((a === 'r_hip' && b === 'l_hip') || (a === 'l_hip' && b === 'r_hip'))) continue;
      const aim = c.aim[k]!;
      if (!aim.includes('>')) continue;
      const [pa, pb] = aimEnds(c.bones[k]!, aim);
      return { joints: [a, b], points: [pa, pb] };
    }
  }
  const from = (j: string, other: string) => map.chains.find((c) => c.joints[0] === j && c.joints[1] !== other);
  const r = from('r_hip', 'l_hip');
  const l = from('l_hip', 'r_hip');
  if (r !== undefined && l !== undefined) return { joints: ['r_hip', 'l_hip'], points: [r.bones[0]!, l.bones[0]!] };
  return { problem: `"place": "by-hip" places a wrist against the hip in hip widths, read on the rig between two hip points: the two a chain carrying the hip line (r_hip → l_hip) names with an "a>b" aim, or else the first bones' origins of the two chains starting at r_hip and l_hip (the legs); the map has neither (${r === undefined && l === undefined ? 'no chain starts at r_hip or l_hip' : `no chain starts at ${r === undefined ? 'r_hip' : 'l_hip'}`})` };
}

/** The head as --raised-by-head reads it: the chain carrying the eye line, its two pose joints and the rig's two eye points. */
interface Head {
  chain: string;
  joints: [string, string];
  points: [string, string];
}

/** The map's head chain (the one carrying r_eye → l_eye, either way round) and its "a>b" aim; or why there is none to read. */
export function headOf(map: JointMap): Head | { problem: string } {
  const lead = '--raised-by-head places a raised arm\'s wrist against the head in eye distances, read on the rig between the two points the head chain\'s "a>b" aim names';
  for (const c of map.chains) {
    for (let k = 0; k + 1 < c.joints.length; k++) {
      const a = c.joints[k]!;
      const b = c.joints[k + 1]!;
      if (!((a === 'r_eye' && b === 'l_eye') || (a === 'l_eye' && b === 'r_eye'))) continue;
      const aim = c.aim[k]!;
      if (!aim.includes('>')) return { problem: `${lead}; chain "${c.name}" carries ${a} → ${b} on bone "${c.bones[k]}", and aims it ${JSON.stringify(aim)}, not "a>b" between the rig's eye points` };
      const [pa, pb] = aimEnds(c.bones[k]!, aim);
      return { chain: c.name, joints: [a, b], points: [pa, pb] };
    }
  }
  return { problem: `${lead}; no chain of the map carries the eye line (joints r_eye → l_eye), so the rig has no eye points to measure` };
}

/** The rig's head bone (the bone carrying `r_eye → l_eye` or `l_eye → r_eye` in the map), or null if no chain carries the eye line. */
export function headBoneOf(map: JointMap): string | null {
  for (const c of map.chains) {
    for (let k = 0; k + 1 < c.joints.length; k++) {
      const a = c.joints[k]!;
      const b = c.joints[k + 1]!;
      if ((a === 'r_eye' && b === 'l_eye') || (a === 'l_eye' && b === 'r_eye')) {
        return c.bones[k] ?? null;
      }
    }
  }
  return null;
}

type ShortSpan = Omit<Short, 'chain' | 'bone' | 'joints'>;

/**
 * The short hold on one angle series (degrees), in place. `fraction` is the
 * segment's picture length on each frame over its median. Each run of frames
 * under `cutoff` has its angles replaced by the line from the last frame before
 * it at or above the cutoff to the first one after it, the short way round; a
 * run at the start or the end of the series holds the one reliable end flat.
 * With the fraction against the median and a cutoff under 1, half the frames
 * at least are at or above it, so every run has a reliable end. Returns the runs.
 */
/** A line across the body: a left joint and its right twin (r_hip → l_hip, r_eye → l_eye). */
export function isAcross(a: string, b: string): boolean {
  const twin = (x: string): string | null => (x.startsWith('r_') ? `l_${x.slice(2)}` : x.startsWith('l_') ? `r_${x.slice(2)}` : null);
  return twin(a) === b;
}

export function holdShort(angles: number[], fraction: readonly number[], cutoff: number): ShortSpan[] {
  const n = angles.length;
  const out: ShortSpan[] = [];
  for (let i = 0; i < n; i++) {
    if (!(fraction[i]! < cutoff)) continue;
    let j = i;
    while (j + 1 < n && fraction[j + 1]! < cutoff) j++;
    const lo = i - 1;
    const hi = j + 1;
    let minFraction = fraction[i]!;
    for (let k = i + 1; k <= j; k++) minFraction = Math.min(minFraction, fraction[k]!);
    if (lo >= 0 || hi < n) {
      const a = lo >= 0 ? angles[lo]! : angles[hi]!;
      const b = hi < n ? angles[hi]! : a;
      const turn = wrap(b - a);
      for (let k = i; k <= j; k++) angles[k] = lo < 0 ? b : wrap(a + (turn * (k - lo)) / (hi - lo));
    }
    out.push({ frames: [i, j], minFraction });
    i = j;
  }
  return out;
}

/**
 * Hold and interpolate across unconfident spans on a horizontal chain (`isAcross`,
 * e.g. `r_hip → l_hip`, `r_eye → l_eye`, `r_shoulder → l_shoulder`, rig-c/pose#184),
 * in place. A frame is unconfident when its picture length over its median is under
 * `shortCutoff` (with `--short`) or when its angle turns more than `flipThreshold`
 * from the last confident angle or reverses more than 90° from the line's rest
 * direction `restDir` (with `--flip`). Each contiguous unconfident run has its
 * angles interpolated between the confident frames either side (flat at the ends),
 * the short way round, exactly as `holdShort` does on limb chains.
 */
export function holdAcross(
  angles: number[],
  fraction: readonly number[],
  shortCutoff: number | 'off',
  flipThreshold: number | 'off',
  restDir = 0,
): ShortSpan[] {
  const n = angles.length;
  if (n === 0 || (shortCutoff === 'off' && flipThreshold === 'off')) return [];
  const raw = [...angles];
  const unconf = new Array<boolean>(n).fill(false);
  let lastConfident = raw[0]!;
  for (let i = 0; i < n; i++) {
    const s = shortCutoff !== 'off' && fraction[i]! < shortCutoff;
    const rev = Math.abs(wrap(raw[i]! - restDir)) > 90;
    if (!s && !rev) {
      lastConfident = raw[i]!;
      break;
    }
  }
  for (let i = 0; i < n; i++) {
    const isShort = shortCutoff !== 'off' && fraction[i]! < shortCutoff;
    const isFlipped =
      flipThreshold !== 'off' &&
      (Math.abs(wrap(raw[i]! - lastConfident)) > flipThreshold || Math.abs(wrap(raw[i]! - restDir)) > 90);
    if (isShort || isFlipped) {
      unconf[i] = true;
    } else {
      lastConfident = raw[i]!;
    }
  }
  const out: ShortSpan[] = [];
  for (let i = 0; i < n; i++) {
    if (!unconf[i]) continue;
    let j = i;
    while (j + 1 < n && unconf[j + 1]) j++;
    const lo = i - 1;
    const hi = j + 1;
    let minFraction = fraction[i]!;
    for (let k = i + 1; k <= j; k++) minFraction = Math.min(minFraction, fraction[k]!);
    let maxTurn = 0;
    for (let k = Math.max(1, i); k <= Math.min(n - 1, j + 1); k++) {
      const jmp = wrap(raw[k]! - raw[k - 1]!);
      if (Math.abs(jmp) > Math.abs(maxTurn)) maxTurn = jmp;
    }
    if (lo >= 0 || hi < n) {
      const a = lo >= 0 ? angles[lo]! : angles[hi]!;
      const b = hi < n ? angles[hi]! : a;
      const turn = wrap(b - a);
      for (let k = i; k <= j; k++) angles[k] = lo < 0 ? b : wrap(a + (turn * (k - lo)) / (hi - lo));
    }
    const revThreshold = flipThreshold !== 'off' ? flipThreshold : 90;
    out.push({
      frames: [i, j],
      minFraction,
      across: true,
      ...(Math.abs(maxTurn) > revThreshold ? { reversed: r3(maxTurn) } : {}),
    });
    i = j;
  }
  return out;
}

/** Short spans `gap` frames apart or fewer, as one run each: its first and last frame, and the lowest fraction. */
export function mergeRuns(spans: readonly ShortSpan[], gap: number): ShortSpan[] {
  const out: ShortSpan[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last !== undefined && s.frames[0] - last.frames[1] - 1 <= gap) {
      last.frames = [last.frames[0], s.frames[1]];
      last.minFraction = Math.min(last.minFraction, s.minFraction);
    } else out.push({ frames: [s.frames[0], s.frames[1]], minFraction: s.minFraction });
  }
  return out;
}

/**
 * Cap one-frame steps on a foreshortened segment (#110), in place. Where a
 * segment's picture length is under `SHORT_STEP_FRACTION` (0.60) of its median
 * on either side of a frame step (above `--short`'s hold cutoff, where two end-on
 * pixels still swing the angle faster than the limb moved) and the one-frame turn
 * exceeds `SHORT_STEP_CAP` (30°), spread the turn across a symmetric window of
 * frames the same way `spreadFlips` does (`lo = k - h - 1`, `hi = k + h`), bounded
 * by the ends of the pose and by any active alternate set on the chain (`covered`).
 */
export function capShortSteps(
  angles: number[],
  fraction: readonly number[],
  covered?: readonly boolean[],
  fractionCutoff: number = SHORT_STEP_FRACTION,
  stepCap: number = SHORT_STEP_CAP,
): ShortSpan[] {
  const n = angles.length;
  if (n < 2) return [];
  const out: ShortSpan[] = [];
  for (let segStart = 0; segStart < n;) {
    if (covered?.[segStart] === true) {
      segStart++;
      continue;
    }
    let segEnd = segStart;
    while (segEnd + 1 < n && covered?.[segEnd + 1] !== true) segEnd++;
    const loBound = Math.max(0, segStart - 1);
    const hiBound = Math.min(n - 1, segEnd + 1);
    if (hiBound - loBound >= 2) {
      const u: number[] = new Array<number>(n).fill(0);
      u[loBound] = angles[loBound]!;
      for (let i = loBound + 1; i <= hiBound; i++) u[i] = u[i - 1]! + wrap(angles[i]! - angles[i - 1]!);
      const fits = (lo: number, hi: number) => Math.abs(u[hi]! - u[lo]!) <= stepCap * (hi - lo);
      interface Win { lo: number; hi: number; asked: number }
      const wins: Win[] = [];
      for (let k = loBound + 1; k <= hiBound; k++) {
        if (!(Math.min(fraction[k - 1]!, fraction[k]!) < fractionCutoff)) continue;
        const jump = u[k]! - u[k - 1]!;
        if (Math.abs(jump) <= stepCap) continue;
        let h = 1;
        let lo = Math.max(loBound, k - h - 1);
        let hi = Math.min(hiBound, k + h);
        while (!fits(lo, hi) && (lo > loBound || hi < hiBound)) {
          h++;
          lo = Math.max(loBound, k - h - 1);
          hi = Math.min(hiBound, k + h);
        }
        wins.push({ lo, hi, asked: jump });
      }
      for (let changed = true; changed;) {
        changed = false;
        wins.sort((a, b) => a.lo - b.lo);
        for (let i = 0; i + 1 < wins.length; i++) {
          const a = wins[i]!;
          const b = wins[i + 1]!;
          if (b.lo >= a.hi) continue;
          wins.splice(i, 2, { lo: a.lo, hi: Math.max(a.hi, b.hi), asked: Math.abs(b.asked) > Math.abs(a.asked) ? b.asked : a.asked });
          changed = true;
          break;
        }
        if (changed) continue;
        for (const w of wins) {
          if (fits(w.lo, w.hi) || (w.lo === loBound && w.hi === hiBound)) continue;
          w.lo = Math.max(loBound, w.lo - 1);
          w.hi = Math.min(hiBound, w.hi + 1);
          changed = true;
        }
      }
      for (const w of wins) {
        if (w.lo + 1 > w.hi - 1) continue;
        const step = (u[w.hi]! - u[w.lo]!) / (w.hi - w.lo);
        for (let i = w.lo + 1; i < w.hi; i++) angles[i] = wrap(u[w.lo]! + step * (i - w.lo));
        let minFraction = Infinity;
        for (let i = w.lo + 1; i <= w.hi - 1; i++) minFraction = Math.min(minFraction, fraction[i]!);
        if (!(minFraction < fractionCutoff)) {
          minFraction = Math.min(minFraction, fraction[w.lo]!, fraction[w.hi]!);
        }
        out.push({ frames: [w.lo + 1, w.hi - 1], minFraction, step: r3(step), asked: r3(w.asked) });
      }
    }
    segStart = segEnd + 1;
  }
  return out;
}

const spanOf = (frames: [number, number], times: readonly number[]): string =>
  frames[0] === frames[1] ? `frame ${frames[0]} (t=${times[frames[0]]!.toFixed(3)}s)` : `frames ${frames[0]}–${frames[1]} (t=${times[frames[0]]!.toFixed(3)}–${times[frames[1]]!.toFixed(3)}s)`;

export function shortLine(s: Short, times: readonly number[], cutoff: number | 'off'): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  if (s.step !== undefined && s.asked !== undefined) {
    return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: picture length down to ${s.minFraction.toFixed(2)} of its median, under ${SHORT_STEP_FRACTION.toFixed(2)}, turned ${sg(s.asked)} in one frame (over ${SHORT_STEP_CAP}°); spread to ${sg(s.step)} per frame`;
  }
  const lo = s.frames[0] - 1;
  const hi = s.frames[1] + 1;
  const held = lo < 0 && hi >= times.length
    ? 'no frame of the pose is at or above it, so nothing was held'
    : lo < 0 ? `held flat at frame ${hi}'s angle (the pose starts short)`
      : hi >= times.length ? `held flat at frame ${lo}'s angle (the pose ends short)`
        : `interpolated from frame ${lo}'s angle to frame ${hi}'s, the short way round`;
  if (s.across === true) {
    const shortWhy = cutoff !== 'off' && s.minFraction < cutoff ? `picture length down to ${s.minFraction.toFixed(2)} of its median, under ${cutoff}` : null;
    const revWhy = s.reversed !== undefined ? `reversed ${sg(s.reversed)} in one frame` : null;
    const why = shortWhy !== null && revWhy !== null ? `${shortWhy}, ${revWhy}` : shortWhy ?? `${revWhy ?? 'reversed'} (picture length down to ${s.minFraction.toFixed(2)} of its median)`;
    return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: ${why}; its direction is not read — ${held}`;
  }
  return `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}) ${spanOf(s.frames, times)}: picture length down to ${s.minFraction.toFixed(2)} of its median, under ${cutoff}; its direction is not read — ${held}`;
}

export function turnLine(e: Turn, times: readonly number[]): string {
  const how = e.reversed ? `reversed (pointing more than 90° from ${e.joints[0]} → ${e.joints[1]}'s own way), picture length down to ${e.minFraction.toFixed(2)} of its median` : `picture length down to ${e.minFraction.toFixed(2)} of its median, under ${TURN_FRACTION}`;
  return `line "${e.line}" (${e.joints[0]} → ${e.joints[1]}) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s ${how}, ≥ ${TURN_SECONDS}s — the body or head turned, a pose the rig cannot draw`;
}

export function rangeLine(e: RangeDemand, times: readonly number[]): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  return `chain "${e.chain}" bone "${e.bone}" ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s the pose asks its rotate key past its range [${e.limits[0]}, ${e.limits[1]}] (${sg(e.key)}, up to ${e.maxOverflow.toFixed(1)}° past); clamped at the limit — demand for an alternate`;
}

export function endOnLine(e: EndOn, times: readonly number[], cutoff: number): string {
  return `chain "${e.chain}" bone "${e.bone}" (${e.joints[0]} → ${e.joints[1]}) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s under ${cutoff} of its median picture length (down to ${e.minFraction.toFixed(2)}), ≥ ${END_ON_SECONDS}s — seen end-on, a pose the rig cannot draw`;
}

type Spread = Omit<Flip, 'chain' | 'bone' | 'joints'>;

/**
 * The flip guard on one angle series (degrees), in place. A turn greater than
 * `threshold` from frame k−1 to frame k is spread: for the smallest h ≥ 1, the
 * angles of frames k−h…k+h−1 are replaced by the straight line from frame
 * k−h−1 to frame k+h, taken through the unwrapped series (each one-frame turn
 * the short way round, so the jump keeps its own direction), such that every
 * one-frame turn in frames k−h…k+h is at or under the threshold. It is centred
 * on the jump, so the step happens when the input put it, spread over 2h frames,
 * and both ends are the input's own angles. A window that would cross the first
 * or the last frame stops there (`clipped`). Windows that overlap — one replaces
 * a frame the other ends on — merge into one line over both, widened again
 * while that line still turns faster than the threshold. Returns the spreads.
 */
export function spreadFlips(angles: number[], threshold: number): Spread[] {
  const n = angles.length;
  if (n < 2) return [];
  const u: number[] = [angles[0]!];
  for (let i = 1; i < n; i++) u.push(u[i - 1]! + wrap(angles[i]! - angles[i - 1]!));
  const fits = (lo: number, hi: number) => Math.abs(u[hi]! - u[lo]!) <= threshold * (hi - lo);
  interface Win { lo: number; hi: number; h: number; start: boolean; end: boolean; turns: Array<{ frame: number; jump: number }> }
  const wins: Win[] = [];
  for (let k = 1; k < n; k++) {
    const jump = u[k]! - u[k - 1]!;
    if (Math.abs(jump) <= threshold) continue;
    let h = 1;
    let lo = Math.max(0, k - h - 1);
    let hi = Math.min(n - 1, k + h);
    while (!fits(lo, hi) && (lo > 0 || hi < n - 1)) {
      h++;
      lo = Math.max(0, k - h - 1);
      hi = Math.min(n - 1, k + h);
    }
    wins.push({ lo, hi, h, start: k - h - 1 < 0, end: k + h > n - 1, turns: [{ frame: k, jump }] });
  }
  // Merge overlapping windows; a merged line that turns too fast widens by one on each side, then merges again.
  for (let changed = true; changed;) {
    changed = false;
    wins.sort((a, b) => a.lo - b.lo);
    for (let i = 0; i + 1 < wins.length; i++) {
      const a = wins[i]!;
      const b = wins[i + 1]!;
      if (b.lo >= a.hi) continue;
      wins.splice(i, 2, { lo: a.lo, hi: Math.max(a.hi, b.hi), h: Math.max(a.h, b.h), start: a.start || b.start, end: a.end || b.end, turns: [...a.turns, ...b.turns].sort((x, y) => x.frame - y.frame) });
      changed = true;
      break;
    }
    if (changed) continue;
    for (const w of wins) {
      if (w.turns.length < 2 || fits(w.lo, w.hi) || (w.lo === 0 && w.hi === n - 1)) continue;
      if (w.lo === 0) w.start = true;
      if (w.hi === n - 1) w.end = true;
      w.lo = Math.max(0, w.lo - 1);
      w.hi = Math.min(n - 1, w.hi + 1);
      w.h++;
      changed = true;
    }
  }
  return wins.map((w) => {
    const step = (u[w.hi]! - u[w.lo]!) / (w.hi - w.lo);
    for (let i = w.lo + 1; i < w.hi; i++) angles[i] = wrap(u[w.lo]! + step * (i - w.lo));
    const top = w.turns.reduce((m, t) => (Math.abs(t.jump) > Math.abs(m.jump) ? t : m));
    return {
      jump: top.jump,
      turns: w.turns,
      frames: [w.lo + 1, w.hi - 1] as [number, number],
      h: w.h,
      step,
      clipped: w.start && w.end ? 'both' : w.start ? 'start' : w.end ? 'end' : null,
    };
  });
}

export function flipLine(f: Flip, times: readonly number[], threshold: number): string {
  const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
  const turns = f.turns.map((t) => `${sg(t.jump)} from frame ${t.frame - 1} to ${t.frame} (t=${times[t.frame - 1]!.toFixed(3)}–${times[t.frame]!.toFixed(3)}s)`).join(', ');
  const span = f.frames[0] > f.frames[1] ? 'no frame (the pose has none between the two)' : f.frames[0] === f.frames[1] ? `frame ${f.frames[0]}` : `frames ${f.frames[0]}–${f.frames[1]}`;
  const clip = f.clipped === null ? '' : f.clipped === 'both' ? '; the window was cut short by both ends of the pose' : `; the window was cut short at the ${f.clipped === 'start' ? 'first' : 'last'} frame of the pose`;
  const still = Math.abs(f.step) > threshold ? ` — still over ${threshold}°: the pose is too short to spread it` : '';
  return `chain "${f.chain}" bone "${f.bone}" (${f.joints[0]} → ${f.joints[1]}) turned ${turns}, over ${threshold}° in one frame; spread over ${span} (h=${f.h}), ${sg(f.step)} per frame${clip}${still}`;
}

/** Frames before the first with a direction take its value; none at all is a problem. */
export function fillLeading(angles: number[], none: () => void): void {
  const firstReal = angles.findIndex((a) => !Number.isNaN(a));
  if (firstReal < 0) {
    none();
    return;
  }
  for (let i = 0; i < firstReal; i++) angles[i] = angles[firstReal]!;
}

export function checkHinge(c: Chain, k: number, targets: Map<string, number[]>, restOf: Map<string, number>, times: readonly number[], opts: RetargetOptions, out: BendEvent[], p: Problems, bendFreeRemedy: (chain: string) => string): void {
  if (c.bend === 'free') return;
  const upper = c.bones[k - 1]!;
  const lower = c.bones[k]!;
  const joint = c.joints[k]!;
  const restInner = wrap(restOf.get(lower)! - restOf.get(upper)!);
  let side: 1 | -1;
  if (c.bend === 'ccw') side = 1;
  else if (c.bend === 'cw') side = -1;
  else {
    if (Math.abs(restInner) < 0.5) {
      p.add('MAP_BEND_SIDE', `chain "${c.name}" — the hinge at ${joint} is straight at rest (inner angle ${restInner.toFixed(3)}°), so the rest pose does not say which way it bends; state "bend": "ccw", "cw" or "free" — ${bendFreeRemedy(c.name)}`);
      return;
    }
    side = restInner > 0 ? 1 : -1;
  }
  const up = targets.get(upper)!;
  const lo = targets.get(lower)!;
  for (let i = 0; i < up.length; i++) {
    const inner = wrap(lo[i]! - up[i]!);
    if (inner * side < -opts.bendTolerance) {
      out.push({ chain: c.name, joint, frame: i, t: times[i]!, angle: inner, side, rest: restInner });
      if (opts.bends === 'clamp') lo[i] = up[i]!;
    }
  }
}

export function bendLine(e: BendEvent): string {
  const sense = e.side > 0 ? 'counter-clockwise (+)' : 'clockwise (−)';
  return `chain "${e.chain}" hinge ${e.joint}, frame ${e.frame} (t=${e.t.toFixed(3)}s) — inner angle ${e.angle.toFixed(1)}°; it bends ${sense} at rest (${e.rest.toFixed(1)}°), so the angle must stay ${e.side > 0 ? '≥' : '≤'} 0`;
}

/** One hinge's wrong-way frames (#238): what its collapsed line says. */
export interface BendGroup {
  chain: string;
  joint: string;
  side: 1 | -1;
  rest: number;
  /** Every frame it bent the wrong way, in frame order — the per-frame lines. */
  events: BendEvent[];
  /** The event furthest on the wrong side. */
  worst: BendEvent;
  /** Runs of consecutive frames. */
  runs: number;
}

/** The bend events grouped per hinge, in the order the hinges were first met (#238). */
export function bendGroups(events: readonly BendEvent[]): BendGroup[] {
  const out = new Map<string, BendGroup>();
  for (const e of events) {
    const k = `${e.chain}\u0000${e.joint}`;
    const g = out.get(k);
    if (g === undefined) {
      out.set(k, { chain: e.chain, joint: e.joint, side: e.side, rest: e.rest, events: [e], worst: e, runs: 1 });
      continue;
    }
    if (e.frame !== g.events[g.events.length - 1]!.frame + 1) g.runs++;
    g.events.push(e);
    if (-e.side * e.angle > -g.worst.side * g.worst.angle) g.worst = e;
  }
  return [...out.values()];
}

/** Holds grouped per point, one line each span. */
export function holdLine(h: Hold, times: readonly number[]): string {
  const span = h.from === h.to ? `frame ${h.from} (t=${times[h.from]!.toFixed(3)}s)` : `frames ${h.from}–${h.to} (t=${times[h.from]!.toFixed(3)}–${times[h.to]!.toFixed(3)}s)`;
  return `point "${h.point}" ${span}: ${h.why}; held frame ${h.source}'s value`;
}

export function formatNodLine(h: HeadNodReading | null, skipped: NodSkipped | null, pitch: boolean, headGain: number, pitchGain: number): string | null {
  if (h === null) return skipped === null ? null : `none on bone "${skipped.bone}" (chain "${skipped.chain}", r_eye → l_eye): ${skipped.why} — no translate keyed, nothing coupled into its rotate${pitch ? ' or the face pitch' : ''}`;
  const head = `bone "${h.bone}" (chain "${h.chain}", r_eye → l_eye)`;
  if (!h.keyed) return `${head}: the eyes do not move against the neck past the writer's 0.001 units — no translate keyed, nothing coupled`;
  const lo = Math.min(...h.clampedY);
  const hi = Math.max(...h.clampedY);
  const sign = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(3)}`;
  const window = h.window === 'in-place'
    ? 'window none (in-place): the baseline is frame 0, no clamp, nothing coupled'
    : `window ±${h.halfWin} frame(s) (0.5 s) running median, detrended, ${h.window === 'wrapped' ? 'wrapped on the loop' : 'cut at the clip\'s ends'}`;
  const clamped = h.residual.filter((r) => r !== 0).length;
  const clamp = h.window === 'in-place'
    ? ''
    : clamped === 0
      ? `; clamp ±${h.maxNod.toFixed(3)} units (2% of the neck's setup length) never acted, so nothing is coupled`
      : `; clamp ±${h.maxNod.toFixed(3)} units (2% of the neck's setup length) acted on ${clamped} frame(s), so the clamped nod is coupled in phase into bone "${h.bone}"'s rotate (+${headGain}°/unit)${pitch ? ` and the face pitch (+${pitchGain}°/unit)` : ''} on every frame`;
  return `${head}: translate y ${sign(lo)} … ${sign(hi)} units over ${h.clampedY.length} frame(s); ${window}${clamp}`;
}
