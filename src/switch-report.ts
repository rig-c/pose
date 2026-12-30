/** Switch readings, bind validation and report lines. */
import type { Side } from './legs.ts';
import type { AlternateSet, JointMap, SetBind } from './map.ts';
import { PHASE_SIDE } from './map.ts';
import type { ArtRange, FrameRun, Move, SetRuns, Switch } from './switch-types.ts';

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Runs of flagged frames, merged across a gap of `gap` frames or fewer. */
export function runsOf(flag: readonly boolean[], gap: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < flag.length; i++) {
    if (!flag[i]) continue;
    let j = i;
    while (j + 1 < flag.length && flag[j + 1]) j++;
    const last = out[out.length - 1];
    if (last !== undefined && i - last[1] - 1 <= gap) last[1] = j;
    else out.push([i, j]);
    i = j;
  }
  return out;
}

/**
 * rig-c/pose#360: the frames a `bind` binds in an n-frame sequence, as inclusive [first, last] runs, increasing and
 * disjoint (overlapping or touching ranges merged). Explicit ranges are taken as they are, clipped to the sequence
 * (`bindProblems` refuses one that leaves it). A cycle-relative range [a, b] of an N-frame cycle binds a + kN … b + kN for
 * every whole k (negative too) whose repetition meets the sequence, clipped to it: a range with b ≥ N runs into the next
 * cycle, so its tail binds frames 0 … b − N at the start (the previous cycle's), and the last repetition is cut at the
 * sequence's last frame.
 */
export function bindFrames(bind: SetBind, n: number): Array<[number, number]> {
  const flag = Array.from({ length: n }, () => false);
  const mark = (f: number, l: number) => {
    for (let i = Math.max(0, f); i <= Math.min(n - 1, l); i++) flag[i] = true;
  };
  if (bind.cycle === null) for (const [f, l] of bind.at) mark(f, l);
  else {
    const c = bind.cycle;
    for (const [f, l] of bind.at) for (let k = -Math.ceil(l / c); f + k * c <= n - 1; k++) mark(f + k * c, l + k * c);
  }
  return runsOf(flag, 0);
}

/** rig-c/pose#360: per bound set, on each frame of an n-frame sequence, whether it is bound there. */
export function boundMasks(sets: readonly AlternateSet[], n: number): Map<string, boolean[]> {
  const out = new Map<string, boolean[]>();
  for (const a of sets) {
    if (a.bind === undefined) continue;
    const flag = Array.from({ length: n }, () => false);
    for (const [f, l] of bindFrames(a.bind, n)) for (let i = f; i <= l; i++) flag[i] = true;
    out.set(a.name, flag);
  }
  return out;
}

const runsText = (rs: ReadonlyArray<[number, number]>): string => rs.map(([f, l]) => (f === l ? `${f}` : `${f}–${l}`)).join(', ');
const bindText = (b: SetBind): string => (b.cycle === null ? JSON.stringify(b.at) : `{ "cycle": ${b.cycle}, "at": ${JSON.stringify(b.at)} }`);

/**
 * rig-c/pose#360: what the retarget refuses about the map's bound sets against an n-frame sequence, one text each.
 * `frames`: an explicit range that leaves the sequence (its last frame is n − 1), or a cycle-relative bind that binds no
 * frame of it. `overlap`: two bound sets bound on a common frame that draw a common bone (a bone of a chain, or an
 * offset bone) or switch a common slot: one drawing shows per bone and slot on a frame, and nothing would decide between
 * two bound ones. Bound sets join no selection group, so two that share neither never meet.
 */
export function bindProblems(map: JointMap, n: number): { frames: string[]; overlap: string[] } {
  const frames: string[] = [];
  const overlap: string[] = [];
  const bound = map.alternates.filter((a) => a.bind !== undefined);
  for (const a of bound) {
    const b = a.bind!;
    if (b.cycle === null) {
      const out = b.at.filter(([, l]) => l > n - 1);
      if (out.length > 0) frames.push(`set "${a.name}" "bind" range(s) ${out.map((w) => JSON.stringify(w)).join(', ')} end(s) past the sequence's last frame ${n - 1} (${n} frames); an explicit bound range lies inside the sequence — a cycle-relative bind { "cycle", "at" } is clipped at its end instead`);
    } else if (bindFrames(b, n).length === 0) frames.push(`set "${a.name}" "bind" ${bindText(b)} binds no frame of the ${n}-frame sequence (its last frame is ${n - 1})`);
  }
  const masks = boundMasks(bound, n);
  const bonesOf = (a: AlternateSet) => [...a.chains.flatMap((cn) => map.chains.find((c) => c.name === cn)?.bones ?? []), ...Object.keys(a.offsets)];
  const slotsOf = (a: AlternateSet) => [...Object.keys(a.slots), ...a.hides];
  for (let x = 0; x < bound.length; x++) {
    for (let y = x + 1; y < bound.length; y++) {
      const a = bound[x]!;
      const b = bound[y]!;
      const ma = masks.get(a.name)!;
      const mb = masks.get(b.name)!;
      const both = runsOf(ma.map((v, i) => v && mb[i]!), 0);
      if (both.length === 0) continue;
      const bone = bonesOf(a).find((v) => bonesOf(b).includes(v));
      const slot = slotsOf(a).find((v) => slotsOf(b).includes(v));
      const why = bone !== undefined ? `both draw bone "${bone}"` : slot !== undefined ? `both switch slot "${slot}"` : null;
      if (why === null) continue;
      const count = both.reduce((t, [f, l]) => t + l - f + 1, 0);
      overlap.push(`sets "${a.name}" and "${b.name}" are both bound on ${count} frame(s), ${runsText(both)}, and ${why}; one drawing shows per bone and slot on a frame, and nothing decides between two bound sets — bind them on different frames`);
    }
  }
  return { frames, overlap };
}

const deg = (v: number) => `${v.toFixed(1)}°`;
const sg = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`;
export const spanOf = (frames: [number, number], times: readonly number[]): string =>
  frames[0] === frames[1] ? `frame ${frames[0]} (t=${times[frames[0]]!.toFixed(3)}s)` : `frames ${frames[0]}–${frames[1]} (t=${times[frames[0]]!.toFixed(3)}–${times[frames[1]]!.toFixed(3)}s)`;

export function switchLine(s: Switch, times: readonly number[]): string {
  const span = s.frames[0] === s.frames[1] ? `frame ${s.frames[0]}` : `frames ${s.frames[0]}–${s.frames[1]}`;
  const shows = Object.entries(s.slots).map(([slot, att]) => `"${slot}" = "${att}"`);
  const parts = [
    `set "${s.set}" — ${shows.length === 0 ? 'shows no slot' : `shows ${shows.join(', ')}`}${s.hides.length > 0 ? `, hides ${s.hides.map((h) => `"${h}"`).join(', ')}` : ''}`,
    `chains ${s.chains.join(', ')}`,
    // rig-c/pose#360: a bound span is not shown by its key, so its distance says nothing.
    `${span} (t=${times[s.frames[0]]!.toFixed(3)}s until ${s.to.toFixed(3)}s) — ${s.bound === true ? 'bound (its key not used)' : `distance max ${deg(s.distance.max)}, median ${deg(s.distance.median)}`}`,
  ];
  const offs = Object.entries(s.offsets);
  if (offs.length > 0) parts.push(`offsets ${offs.map(([b, o]) => `"${b}" (${o[0]}, ${o[1]})`).join(', ')}`);
  const art = Object.entries(s.artTurn);
  if (art.length > 0) parts.push(`art turn ${art.map(([b, a]) => `"${b}" max ${deg(a.max)}, median ${deg(a.median)}`).join('; ')}`);
  const held = Object.entries(s.endOnHeld ?? {});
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
  const sideText = (x: Side | null) => x ?? 'none';
  for (const set of map.alternates) {
    if (set.phase === undefined) continue;
    const side = PHASE_SIDE[set.phase];
    const foot = (x: Side) => (x === 'l' ? 'left' : 'right');
    const head = `set "${set.name}" "${set.phase}" — the ${foot(side === 'l' ? 'r' : 'l')} foot is stepping; shown while the ${foot(side)} foot supports (feet.supports)`;
    const own = switches.filter((s) => s.set === set.name && s.phase !== undefined);
    if (own.length === 0) {
      out.push(`${head}: on no frame — no ${side} support span`);
      continue;
    }
    const count = own.reduce((t, s) => t + s.frames[1] - s.frames[0] + 1, 0);
    const spansText = own.map((s) => {
      const ph = s.phase!;
      const on = ph.on === null ? 'on the first frame' : `on frame ${ph.on.frame} ${sideText(ph.on.from)} → ${side}`;
      const off = ph.off === null ? 'off at the end' : `off frame ${ph.off.frame} ${side} → ${sideText(ph.off.to)}`;
      return `${s.frames[0]}–${s.frames[1]} (${on}, ${off})`;
    });
    out.push(`${head}: ${own.length} span(s), ${count} frame(s): ${spansText.join(', ')}`);
  }
  return out;
}

/** rig-c/pose#360: the report's `switchBinds` row — a bound set and its bound frames, as inclusive [first, last] runs. */
export interface SwitchBind {
  set: string;
  frames: Array<[number, number]>;
}

/** rig-c/pose#360: one row per set with a `bind`, in the map's order: its bound frames in an n-frame sequence. */
export function switchBinds(map: JointMap, n: number): SwitchBind[] {
  return map.alternates.filter((a) => a.bind !== undefined).map((a) => ({ set: a.name, frames: bindFrames(a.bind!, n) }));
}

/**
 * rig-c/pose#360: one `SWITCH-BIND` line per bound set — the frames it is bound on (and the bind they came from), and on
 * how many of them it shows, which is all of them unless something this line exists to catch went wrong.
 */
export function switchBindLines(map: JointMap, binds: readonly SwitchBind[], switches: readonly Switch[]): string[] {
  return binds.map((b) => {
    const set = map.alternates.find((a) => a.name === b.set)!;
    const count = b.frames.reduce((t, [f, l]) => t + l - f + 1, 0);
    const bound = new Set<number>();
    for (const [f, l] of b.frames) for (let i = f; i <= l; i++) bound.add(i);
    let shown = 0;
    for (const sw of switches) if (sw.set === b.set) for (let i = sw.frames[0]; i <= sw.frames[1]; i++) if (bound.has(i)) shown++;
    return `set "${b.set}": bound on ${count} frame(s) in ${b.frames.length} run(s), ${runsText(b.frames)} (from "bind" ${bindText(set.bind!)}); shown on ${shown}/${count} — no key distance, art-turn gate, --switch-min, bridging or hysteresis, and nowhere else`;
  });
}

/** How many runs a `SWITCH-MIN` line lists before it points at the report for the rest. */
export const SWITCH_MIN_LISTED = 4;

/**
 * rig-c/pose#279: one `SWITCH-MIN` line per set the minimum span held back — the runs it dropped (frames, count,
 * seconds), and the set's nearest runs (how many, and the longest) — so a set that matched but was held back reads
 * apart from one that never matched. A set with nothing suppressed prints no line.
 */
export function switchMinLines(runs: readonly SetRuns[], switchMin: number): string[] {
  const runText = (r: FrameRun) => `${r.count === 1 ? `frame ${r.frames[0]}` : `frames ${r.frames[0]}–${r.frames[1]}`} (${r.count} frame${r.count === 1 ? '' : 's'}, ${r.seconds.toFixed(3)}s)`;
  const out: string[] = [];
  for (const s of runs) {
    if (s.suppressed.length === 0) continue;
    const listed = s.suppressed.slice(0, SWITCH_MIN_LISTED).map(runText).join(', ');
    const more = s.suppressed.length > SWITCH_MIN_LISTED ? `, and ${s.suppressed.length - SWITCH_MIN_LISTED} more (the report's switchRuns lists every one)` : '';
    const longest = s.nearest.reduce((m, r) => (r.count > m.count ? r : m), s.nearest[0]!);
    out.push(`set "${s.set}": ${s.suppressed.length} run(s) shorter than --switch-min ${switchMin}s not shown: ${listed}${more}; nearest on ${s.nearest.length} run(s), the longest ${runText(longest)}`);
  }
  return out;
}

/**
 * rig-c/pose#355: one `SWITCH-TURN` line per angle set that did not show on some frames for its art turn — the runs (as
 * `SWITCH-MIN` lists them), and what showed there instead. A set whose art never turned past the tolerance prints no line.
 */
export function switchTurnLines(runs: readonly SetRuns[], tolerance: number): string[] {
  const runText = (r: FrameRun) => `${r.count === 1 ? `frame ${r.frames[0]}` : `frames ${r.frames[0]}–${r.frames[1]}`} (${r.count} frame${r.count === 1 ? '' : 's'}, ${r.seconds.toFixed(3)}s)`;
  const out: string[] = [];
  for (const s of runs) {
    if (s.turned.length === 0) continue;
    const count = s.turned.reduce((t, r) => t + r.count, 0);
    const listed = s.turned.slice(0, SWITCH_MIN_LISTED).map(runText).join(', ');
    const more = s.turned.length > SWITCH_MIN_LISTED ? `, and ${s.turned.length - SWITCH_MIN_LISTED} more (the report's switchRuns lists every one)` : '';
    out.push(`set "${s.set}": not shown on ${count} frame(s) in ${s.turned.length} run(s) where a bone it draws turned more than --switch-tolerance ${tolerance}° from its drawn angle (end-on segments held at it): ${listed}${more}; the nearest other set within the tolerance, or the base art, shows there`);
  }
  return out;
}

const spd = (v: number) => `${v.toFixed(1)}°/frame`;
const win = (w: [number, number]) => (w[0] === w[1] ? `window frame ${w[0]}` : `window frames ${w[0]}–${w[1]}`);
function moveText(m: Move): string {
  if (m.frames === 0) return `frame ${m.frame[0]} stays (${spd(m.speed.old)}; ${win(m.window)})`;
  return `frame ${m.frame[0]} → ${m.frame[1]} (${m.frames > 0 ? '+' : '−'}${Math.abs(m.frames)} frame${Math.abs(m.frames) === 1 ? '' : 's'}, ${m.seconds > 0 ? '+' : '−'}${Math.abs(m.seconds).toFixed(3)}s; ${spd(m.speed.old)} → ${spd(m.speed.new)}; ${win(m.window)})`;
}

export function artRangeLine(e: ArtRange, times: readonly number[]): string {
  if (e.shortfall !== undefined) {
    return `set "${e.set}" chain "${e.chain}" bone "${e.bone}" held at its turn (range [${e.limits[0]}, ${e.limits[1]}]) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s the re-aimed forearm leaves the wrist up to ${e.shortfall.toFixed(2)} ${e.anchor === 'hip' ? 'hip widths' : 'eye distances'} short of its placed point (the upper arm asked ${sg(e.turn)} from drawn, ${deg(e.maxOverflow)} past) — demand for another drawing of the set`;
  }
  return `set "${e.set}" chain "${e.chain}" bone "${e.bone}" turned ${sg(e.turn)} from drawn (range [${e.limits[0]}, ${e.limits[1]}]) ${spanOf(e.frames, times)}: ${e.seconds.toFixed(3)}s, up to ${deg(e.maxOverflow)} past it; ${e.clamped ? 'held at the limit' : 'the bone follows the pose'} — demand for another drawing of the set`;
}
