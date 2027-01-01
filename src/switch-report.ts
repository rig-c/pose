/** Switch readings, bind validation and report lines. */
import type { Side } from './legs.ts';
import type { JointMap } from './map.ts';
import { PHASE_SIDE } from './map.ts';
import type { ArtRange, FrameRun, Move, SetRuns, Switch } from './switch-types.ts';
import { checkSpan, dense, finite, invalid } from './switch-report-values.ts';

export { median, runsOf } from './switch-report-values.ts';
export { bindFrames, boundMasks, bindProblems, type SwitchBind, switchBinds, switchBindLines } from './switch-report-bind.ts';

const deg = (v: number) => `${v.toFixed(1)}°`;
const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
function checkTimes(frames: [number, number], times: readonly number[], where: string): void {
  checkSpan(frames, where);
  for (let i = frames[0]; i <= frames[1]; i++) {
    if (!Object.hasOwn(times, i) || !Number.isFinite(times[i])) invalid(`${where} frame ${i} time is ${times[i]}; need finite seconds`);
  }
}

export const spanOf = (frames: [number, number], times: readonly number[]): string => {
  checkTimes(frames, times, 'span');
  const [f, l] = frames;
  return f === l ? `frame ${f} (t=${times[f]!.toFixed(3)}s)` : `frames ${f}–${l} (t=${times[f]!.toFixed(3)}–${times[l]!.toFixed(3)}s)`;
};

export function switchLine(s: Switch, times: readonly number[]): string {
  const where = `set "${s.set}"`;
  checkTimes(s.frames, times, where);
  finite(s.from, `${where} start time`);
  finite(s.to, `${where} end time`);
  if (!s.bound) {
    finite(s.distance.max, `${where} maximum distance`);
    finite(s.distance.median, `${where} median distance`);
  }
  dense(s.hides, `${where} hidden slots`);
  dense(s.chains, `${where} chains`);
  const span = s.frames[0] === s.frames[1] ? `frame ${s.frames[0]}` : `frames ${s.frames[0]}–${s.frames[1]}`;
  const shows = Object.entries(s.slots).map(([slot, att]) => `"${slot}" = "${att}"`);
  const parts = [
    `set "${s.set}" — ${shows.length === 0 ? 'shows no slot' : `shows ${shows.join(', ')}`}${s.hides.length > 0 ? `, hides ${s.hides.map((h) => `"${h}"`).join(', ')}` : ''}`,
    `chains ${s.chains.join(', ')}`,
    // rig-c/pose#360: a bound span is not shown by its key, so its distance says nothing.
    `${span} (t=${times[s.frames[0]]!.toFixed(3)}s until ${s.to.toFixed(3)}s) — ${s.bound === true ? 'bound (its key not used)' : `distance max ${deg(s.distance.max)}, median ${deg(s.distance.median)}`}`,
  ];
  const offs = Object.entries(s.offsets);
  for (const [bone, o] of offs) {
    finite(o[0], `${where} bone "${bone}" x offset`);
    finite(o[1], `${where} bone "${bone}" y offset`);
  }
  if (offs.length > 0) parts.push(`offsets ${offs.map(([b, o]) => `"${b}" (${o[0]}, ${o[1]})`).join(', ')}`);
  const art = Object.entries(s.artTurn);
  for (const [bone, a] of art) {
    finite(a.max, `${where} bone "${bone}" maximum turn`);
    finite(a.median, `${where} bone "${bone}" median turn`);
  }
  if (art.length > 0) parts.push(`art turn ${art.map(([b, a]) => `"${b}" max ${deg(a.max)}, median ${deg(a.median)}`).join('; ')}`);
  const held = Object.entries(s.endOnHeld ?? {});
  for (const [bone, rs] of held) for (const r of rs) checkSpan(r, `${where} bone "${bone}" end-on hold`);
  if (held.length > 0) parts.push(`end-on, held at drawn: ${held.map(([b, rs]) => `"${b}" ${rs.map(([x, y]) => (x === y ? `frame ${x}` : `frames ${x}–${y}`)).join(', ')}`).join('; ')}`);
  const moves = (['on', 'off'] as const).filter((k) => s.moved[k] !== null).map((k) => `${k} ${moveText(s.moved[k]!)}`);
  if (moves.length > 0) parts.push(`moved ${moves.join(', ')}`);
  return parts.join('; ');
}

/**
 * rig-c/pose#286: one `PHASE` line per set with a `phase` — the support side it shows on, every span it showed, and the
 * hand-over each span was switched on and off at (the side before → the side after; "none" where no foot supports).
 */
export function phaseLines(map: JointMap, switches: readonly Switch[]): string[] {
  const out: string[] = [];
  dense(switches, 'switches');
  const sideText = (x: Side | null) => x ?? 'none';
  for (const set of dense(map.alternates, 'switch sets')) {
    if (set.phase === undefined) continue;
    if (!Object.hasOwn(PHASE_SIDE, set.phase)) invalid(`set "${set.name}" has phase "${set.phase}"; need left-step or right-step`);
    const side = PHASE_SIDE[set.phase];
    const foot = (x: Side) => (x === 'l' ? 'left' : 'right');
    const head = `set "${set.name}" "${set.phase}" — the ${foot(side === 'l' ? 'r' : 'l')} foot is stepping; shown while the ${foot(side)} foot supports (feet.supports)`;
    const own = switches.filter((s) => s.set === set.name);
    if (own.length === 0) {
      out.push(`${head}: on no frame — no ${side} support span`);
      continue;
    }
    let count = 0;
    const spansText = own.map((s) => {
      checkSpan(s.frames, set.name);
      count += s.frames[1] - s.frames[0] + 1;
      const ph = s.phase;
      if (!ph || ph.side !== side || ph.step !== set.phase) invalid(`set "${set.name}" frames ${s.frames} require phase "${set.phase}" on side ${side}`);
      if (ph.on) finite(ph.on.frame, `set "${set.name}" phase start`);
      if (ph.off) finite(ph.off.frame, `set "${set.name}" phase end`);
      const on = ph.on === null ? 'on the first frame' : `on frame ${ph.on.frame} ${sideText(ph.on.from)} → ${side}`;
      const off = ph.off === null ? 'off at the end' : `off frame ${ph.off.frame} ${side} → ${sideText(ph.off.to)}`;
      return `${s.frames[0]}–${s.frames[1]} (${on}, ${off})`;
    });
    out.push(`${head}: ${own.length} span(s), ${count} frame(s): ${spansText.join(', ')}`);
  }
  return out;
}

/** How many runs a `SWITCH-MIN` line lists before it points at the report for the rest. */
export const SWITCH_MIN_LISTED = 4;

const runText = (r: FrameRun) => `${r.count === 1 ? `frame ${r.frames[0]}` : `frames ${r.frames[0]}–${r.frames[1]}`} (${r.count} frame${r.count === 1 ? '' : 's'}, ${r.seconds.toFixed(3)}s)`;

function checkedRuns(s: SetRuns, key: 'suppressed' | 'nearest' | 'turned'): FrameRun[] {
  const where = `set "${s.set}" ${key}`;
  for (const r of dense(s[key], where)) {
    checkSpan(r.frames, where);
    const expected = r.frames[1] - r.frames[0] + 1;
    if (r.count !== expected) invalid(`${where} frames ${r.frames} count is ${r.count}; need ${expected}`);
    finite(r.seconds, `${where} frames ${r.frames} seconds`);
  }
  return s[key];
}

/**
 * rig-c/pose#279: one `SWITCH-MIN` line per set the minimum span held back — the runs it dropped (frames, count,
 * seconds), and the set's nearest runs (how many, and the longest) — so a set that matched but was held back reads
 * apart from one that never matched. A set with nothing suppressed prints no line.
 */
export function switchMinLines(runs: readonly SetRuns[], switchMin: number): string[] {
  const out: string[] = [];
  for (const s of dense(runs, 'switch runs')) {
    if (s.suppressed.length === 0) continue;
    finite(switchMin, '--switch-min');
    if (!s.nearest.length) invalid(`set "${s.set}" has suppressed runs but 0 nearest runs; need at least one nearest run`);
    const listed = checkedRuns(s, 'suppressed').slice(0, SWITCH_MIN_LISTED).map(runText).join(', ');
    const more = s.suppressed.length > SWITCH_MIN_LISTED ? `, and ${s.suppressed.length - SWITCH_MIN_LISTED} more (the report's switchRuns lists every one)` : '';
    const longest = checkedRuns(s, 'nearest').reduce((m, r) => (r.count > m.count ? r : m));
    out.push(`set "${s.set}": ${s.suppressed.length} run(s) shorter than --switch-min ${switchMin}s not shown: ${listed}${more}; nearest on ${s.nearest.length} run(s), the longest ${runText(longest)}`);
  }
  return out;
}

/**
 * rig-c/pose#355: one `SWITCH-TURN` line per angle set that did not show on some frames for its art turn — the runs (as
 * `SWITCH-MIN` lists them), and what showed there instead. A set whose art never turned past the tolerance prints no line.
 */
export function switchTurnLines(runs: readonly SetRuns[], tolerance: number): string[] {
  const out: string[] = [];
  for (const s of dense(runs, 'switch runs')) {
    if (s.turned.length === 0) continue;
    finite(tolerance, '--switch-tolerance');
    const count = checkedRuns(s, 'turned').reduce((t, r) => t + r.count, 0);
    const listed = s.turned.slice(0, SWITCH_MIN_LISTED).map(runText).join(', ');
    const more = s.turned.length > SWITCH_MIN_LISTED ? `, and ${s.turned.length - SWITCH_MIN_LISTED} more (the report's switchRuns lists every one)` : '';
    out.push(`set "${s.set}": not shown on ${count} frame(s) in ${s.turned.length} run(s) where a bone it draws turned more than --switch-tolerance ${tolerance}° from its drawn angle (end-on segments held at it): ${listed}${more}; the nearest other set within the tolerance, or the base art, shows there`);
  }
  return out;
}

const spd = (v: number) => `${v.toFixed(1)}°/frame`;
const win = (w: [number, number]) => (w[0] === w[1] ? `window frame ${w[0]}` : `window frames ${w[0]}–${w[1]}`);
function moveText(m: Move): string {
  checkSpan(m.window, 'switch move window');
  finite(m.frame[0], 'switch move original frame');
  finite(m.frame[1], 'switch move keyed frame');
  finite(m.frames, 'switch move frames');
  finite(m.seconds, 'switch move seconds');
  finite(m.speed.old, 'switch original speed');
  finite(m.speed.new, 'switch keyed speed');
  if (m.frames === 0) return `frame ${m.frame[0]} stays (${spd(m.speed.old)}; ${win(m.window)})`;
  return `frame ${m.frame[0]} → ${m.frame[1]} (${m.frames > 0 ? '+' : '−'}${Math.abs(m.frames)} frame${Math.abs(m.frames) === 1 ? '' : 's'}, ${m.seconds > 0 ? '+' : '−'}${Math.abs(m.seconds).toFixed(3)}s; ${spd(m.speed.old)} → ${spd(m.speed.new)}; ${win(m.window)})`;
}

export function artRangeLine(e: ArtRange, times: readonly number[]): string {
  const where = `set "${e.set}" bone "${e.bone}"`;
  finite(e.turn, `${where} turn`);
  finite(e.maxOverflow, `${where} maximum overflow`);
  finite(e.seconds, `${where} seconds`);
  finite(e.limits[0], `${where} lower limit`);
  finite(e.limits[1], `${where} upper limit`);
  if (e.shortfall !== undefined) {
    finite(e.shortfall, `${where} shortfall`);
    return `set "${e.set}" chain "${e.chain}" bone "${e.bone}" held at its turn (range [${e.limits[0]}, ${e.limits[1]}]) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s the re-aimed forearm leaves the wrist up to ${e.shortfall.toFixed(2)} ${e.anchor === 'hip' ? 'hip widths' : 'eye distances'} short of its placed point (the upper arm asked ${sg(e.turn)} from drawn, ${deg(e.maxOverflow)} past) — demand for another drawing of the set`;
  }
  return `set "${e.set}" chain "${e.chain}" bone "${e.bone}" turned ${sg(e.turn)} from drawn (range [${e.limits[0]}, ${e.limits[1]}]) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s, up to ${deg(e.maxOverflow)} past it; ${e.clamped ? 'held at the limit' : 'the bone follows the pose'} — demand for another drawing of the set`;
}
