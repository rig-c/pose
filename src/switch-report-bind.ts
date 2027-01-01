import type { AlternateSet, JointMap, SetBind } from './map.ts';
import type { Switch } from './switch-types.ts';
import { checkSpan, dense, invalid, isSpan, runsOf } from './switch-report-values.ts';

const code = 'SET_BIND_FRAMES';

function checkSize(n: number): void {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) invalid(`bind sequence has ${n} frames; need a valid array length`, code);
}

// The map reader checks the shape. Also bound arithmetic here before expanding a repetition.
function problem(bind: SetBind): string | undefined {
  const c = bind.cycle;
  if (c !== null && (!Number.isSafeInteger(c) || c < 1)) return `cycle is ${c}; need a positive safe integer`;
  if (bind.at.length === 0) return 'has 0 ranges; need at least one range';
  for (const [i, pair] of bind.at.entries()) {
    if (!isSpan(pair)) return `range ${i} is [${pair}]; need ordered nonnegative frame indices`;
    if (c !== null && (pair[0] >= c || pair[1] - pair[0] >= c)) return `range ${i} [${pair}] must start in cycle ${c} and span at most one cycle`;
  }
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
  return runsOf(mask(bind, n), 0);
}

function mask(bind: SetBind, n: number): boolean[] {
  checkSize(n);
  const why = problem(bind);
  if (why) invalid(`bind ${why}`, code);
  const flag = new Array<boolean>(n).fill(false);
  for (const [f, l] of bind.at) {
    if (bind.cycle === null) flag.fill(true, f, l + 1);
    else {
      const c = bind.cycle;
      if (l >= c) flag.fill(true, 0, l - c + 1);
      for (let start = f; start < n; start += c) flag.fill(true, start, start + (l - f) + 1);
    }
  }
  return flag;
}

/** rig-c/pose#360: per bound set, on each frame of an n-frame sequence, whether it is bound there. */
export function boundMasks(sets: readonly AlternateSet[], n: number): Map<string, boolean[]> {
  checkSize(n);
  const out = new Map<string, boolean[]>();
  for (const a of dense(sets, 'switch sets')) if (a.bind !== undefined) out.set(a.name, mask(a.bind, n));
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
  checkSize(n);
  const bound: AlternateSet[] = [];
  const masks = new Map<string, boolean[]>();
  const bones = new Map<string, string[]>();
  for (const a of dense(map.alternates, 'switch sets')) {
    const b = a.bind;
    if (b === undefined) continue;
    const why = problem(b);
    if (why) {
      frames.push(`set "${a.name}" "bind" ${why}`);
      continue;
    }
    const names: string[] = [];
    for (const name of a.chains) {
      const chain = map.chains.find(c => c?.name === name);
      if (!chain) frames.push(`set "${a.name}" "bind" names missing chain "${name}"; need a mapped chain to check overlap`);
      else for (const bone of chain.bones) names.push(bone);
    }
    bones.set(a.name, names.concat(Object.keys(a.offsets)));
    bound.push(a);
    const flags = mask(b, n);
    masks.set(a.name, flags);
    if (b.cycle === null) {
      const out = b.at.filter(([, l]) => l > n - 1);
      if (out.length > 0) frames.push(`set "${a.name}" "bind" range(s) ${out.map((w) => JSON.stringify(w)).join(', ')} end(s) past the sequence's last frame ${n - 1} (${n} frames); an explicit bound range lies inside the sequence — a cycle-relative bind { "cycle", "at" } is clipped at its end instead`);
    } else if (!flags.includes(true)) frames.push(`set "${a.name}" "bind" ${bindText(b)} binds no frame of the ${n}-frame sequence (its last frame is ${n - 1})`);
  }
  const slotsOf = (a: AlternateSet) => [...Object.keys(a.slots), ...a.hides];
  for (let x = 0; x < bound.length; x++) {
    for (let y = x + 1; y < bound.length; y++) {
      const a = bound[x]!;
      const b = bound[y]!;
      const ma = masks.get(a.name)!;
      const mb = masks.get(b.name)!;
      const both = runsOf(ma.map((v, i) => v && mb[i]!), 0);
      if (both.length === 0) continue;
      const bone = bones.get(a.name)!.find((v) => bones.get(b.name)!.includes(v));
      const slot = slotsOf(a).find((v) => slotsOf(b).includes(v));
      const why = bone !== undefined ? `both draw bone "${bone}"` : slot !== undefined ? `both switch slot "${slot}"` : null;
      if (why === null) continue;
      const count = both.reduce((t, [f, l]) => t + l - f + 1, 0);
      overlap.push(`sets "${a.name}" and "${b.name}" are both bound on ${count} frame(s), ${runsText(both)}, and ${why}; one drawing shows per bone and slot on a frame, and nothing decides between two bound sets — bind them on different frames`);
    }
  }
  return { frames, overlap };
}

/** rig-c/pose#360: the report's `switchBinds` row — a bound set and its bound frames, as inclusive [first, last] runs. */
export interface SwitchBind {
  set: string;
  frames: Array<[number, number]>;
}

/** rig-c/pose#360: one row per set with a `bind`, in the map's order: its bound frames in an n-frame sequence. */
export function switchBinds(map: JointMap, n: number): SwitchBind[] {
  checkSize(n);
  return dense(map.alternates, 'switch sets').filter((a) => a.bind !== undefined).map((a) => ({ set: a.name, frames: bindFrames(a.bind!, n) }));
}

/**
 * rig-c/pose#360: one `SWITCH-BIND` line per bound set — the frames it is bound on (and the bind they came from), and on
 * how many of them it shows, which is all of them unless something this line exists to catch went wrong.
 */
export function switchBindLines(map: JointMap, binds: readonly SwitchBind[], switches: readonly Switch[]): string[] {
  dense(switches, 'switches');
  return dense(binds, 'switch binds').map((b) => {
    const set = dense(map.alternates, 'switch sets').find((a) => a.name === b.set);
    if (!set?.bind) invalid(`set "${b.set}" has no source bind; need a mapped bind`, code);
    const why = problem(set.bind);
    if (why) invalid(`set "${b.set}" "bind" ${why}`, code);
    // Intersect the displayed spans with each bound run. A duplicate span must
    // never make a missing frame look covered. Avoid enumerating frame numbers.
    const spans = switches.filter(sw => sw.set === b.set).map(sw => sw.frames);
    for (const span of spans) checkSpan(span, b.set, code);
    spans.sort((a, b) => a[0] - b[0]);
    let count = 0, shown = 0, last = -1, cursor = 0;
    for (const run of b.frames) {
      checkSpan(run, b.set, code);
      const [f, l] = run;
      if (f <= last) invalid(`set "${b.set}" bind [${run}] must start after frame ${last}`, code);
      last = l;
      count += l - f + 1;
      let next = f;
      while (cursor < spans.length) {
        const [start, end] = spans[cursor]!;
        if (start > l) break;
        if (end >= next) shown += Math.min(end, l) - Math.max(start, next) + 1;
        if (end > l) break;
        next = Math.max(next, end + 1);
        cursor++;
      }
    }
    return `set "${b.set}": bound on ${count} frame(s) in ${b.frames.length} run(s), ${runsText(b.frames)} (from "bind" ${bindText(set.bind)}); shown on ${shown}/${count} — no key distance, art-turn gate, --switch-min, bridging or hysteresis, and nowhere else`;
  });
}
