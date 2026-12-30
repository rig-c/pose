import { SPIKE_WINDOW, HOLD_MIN_SECONDS } from './clean-model.ts';
import { type CleanRecord, type CleanUnheld } from './pose.ts';
import { holdRegions } from './clean-holds.ts';

/** The untested frames as text: "frames 0, 1, 30, 31 untested (a clip end cuts their window)", or "every frame tested". */
export function untestedText(frames: readonly number[]): string {
  if (frames.length === 0) return 'every frame tested';
  return `frame${frames.length === 1 ? '' : 's'} ${frames.join(', ')} untested (a clip end cuts the ${SPIKE_WINDOW}-frame window)`;
}

/** The record as one line: retarget's CLEAN line, and clean's own summary. */
export function cleanLine(r: CleanRecord, hold: (r: CleanRecord) => string = holdText): string {
  const { loop, legs, rest } = r.params;
  const windows = legs === 1 && rest === 1 ? 'legs 1, rest 1 — no smoothing' : `legs ${legs}, rest ${rest}`;
  const found = r.spikes.found;
  const shown = found.slice(0, 8).map((s) => `frame ${s.frame} ${s.joint}`).join(', ');
  const spikes = `${found.length === 0 ? 'no spike' : `${found.length} spike(s) replaced (${shown}${found.length > 8 ? `, … ${found.length - 8} more` : ''})`}, ${untestedText(r.spikes.untested)}`;
  const jit = (v: number | null) => (v === null ? 'not measured' : v.toFixed(2));
  const hips = r.params.hipsInferred === undefined ? '' : `; hips inferred (${inferredSource(r)})`;
  const pelvis = r.params.pelvis === undefined ? '' : `; pelvisTilt smoothed as its own track over ${r.params.pelvis.window === 1 ? '1 frame (none)' : `${r.params.pelvis.window} frames`}`;
  const depth = r.params.depth === undefined ? '' : `; depth derived per segment (gait ${r.params.depth.gait})`;
  return `${r.spec}: ${windows}, ${loop ? 'loop' : 'no loop'}; ${spikes}; jitter (mean |second difference| of y) ${jit(r.jitter.before)} → ${jit(r.jitter.after)} px/f²${hold(r)}${hips}${pelvis}${depth}`;
}

/**
 * The CLEAN line as retarget prints it by default (rig-c/pose#238): `cleanLine`
 * with the stillness hold's per-joint record replaced by its count — holds,
 * joints, regions and the frames they span. The record itself is in the
 * sequence's `cleaned` (`holds`, `unheld`, `seams`), which `--report` writes
 * whole as its `cleaned`; `--verbose` prints `cleanLine`.
 */
export function cleanSummaryLine(r: CleanRecord): string {
  return cleanLine(r, holdCount);
}

function holdCount(r: CleanRecord): string {
  const h = r.params.hold;
  const holds = r.holds ?? [];
  if (h === undefined || h === 'off' || holds.length === 0) return holdText(r);
  const regions = holdRegions(holds);
  const span = `${regions[0]![0]}–${regions[regions.length - 1]![1]}`;
  const unheld = (r.unheld ?? []).length, seams = (r.seams ?? []).length;
  return `; ${holds.length} HOLD(s) over ${new Set(holds.map((x) => x.joint)).size} joint(s) in ${regions.length} region(s), frames ${span}, ${unheld} joint span(s) not held, ${seams} seam(s) (per joint: --report's cleaned.holds, cleaned.unheld, cleaned.seams; --verbose)`;
}

/**
 * The stillness hold on the CLEAN line (#91): "; hold off"; "; no HOLD (…)";
 * or, per region the holds cover, the joints held over which frames and the
 * joints not held with the test each fails and its figure. Nothing for a
 * record written before #91.
 */
function holdText(r: CleanRecord): string {
  const h = r.params.hold;
  if (h === undefined) return '';
  if (h === 'off') return '; hold off';
  const holds = r.holds ?? [];
  if (holds.length === 0) return `; no HOLD (speed < ${h.speed} trunk/frame, within ${h.reach} trunk, ≥ ${h.minSeconds} s)`;
  return holdRegions(holds).map(([a, b]) => {
    const groups = new Map<string, string[]>();
    for (const x of holds) {
      if (x.frames[0] > b || x.frames[1] < a) continue;
      const exc = x.excursion === undefined ? '' : ` (excursion ${x.excursion[0] === x.excursion[1] ? `${x.excursion[0]}` : `${x.excursion[0]}–${x.excursion[1]}`} kept)`;
      const k = `${x.frames[0]}–${x.frames[1]}${exc}`;
      groups.set(k, [...(groups.get(k) ?? []), x.joint]);
    }
    const held = [...groups].map(([k, js]) => `${js.join(', ')} ${k}`).join('; ');
    const not = (r.unheld ?? []).filter((u) => u.frames[0] >= a && u.frames[1] <= b).map(unheldText(h));
    const sm = (r.seams ?? []).filter((x) => x.frame >= a && x.frame <= b).map((x) => `${x.joint} ${x.frame} (step ${x.step.toFixed(4)}${x.gap > 0 ? `, gap ${x.gap}` : ''})`);
    const ramps = holds.filter((x) => x.frames[0] <= b && x.frames[1] >= a && x.jitter.after !== null && x.jitter.after > 0).map((x) => `${x.joint} ${x.frames[0]}–${x.frames[1]} ${x.jitter.after!.toFixed(4)} px/f² (${x.excursion !== undefined ? 'excursion' : 'ramp'})`);
    return `; HOLD frames ${a}–${b}: held ${held}${sm.length === 0 ? '' : `; seams cross-faded: ${sm.join(', ')}`}${ramps.length === 0 ? '' : `; jitter after ${ramps.join(', ')}`}${not.length === 0 ? '; every joint held' : `; not held: ${not.join(', ')}`}`;
  }).join('');
}

/** One joint's frames not held, as the lines say it: `r_wrist 21–59 (reach 0.1375 > 0.03)` (the drifting wrist of the tests). */
export function unheldText(h: { speed: number; reach: number; minSeconds?: number }): (u: CleanUnheld) => string {
  return (u) => {
    const at = `${u.joint} ${u.frames[0] === u.frames[1] ? `${u.frames[0]}` : `${u.frames[0]}–${u.frames[1]}`}`;
    if (u.test === 'speed') return `${at} (speed ${u.value === null ? 'not known on some frame' : `${u.value.toFixed(4)} ≥ ${h.speed}`})`;
    if (u.test === 'reach') return `${at} (reach ${u.value!.toFixed(4)} > ${h.reach})`;
    if (u.test === 'short') return `${at} (still, ${u.value!.toFixed(3)} s < ${h.minSeconds ?? HOLD_MIN_SECONDS} s)`;
    return `${at} (passes all three, reach ${u.value!.toFixed(4)}; its spans broke elsewhere)`;
  };
}

/**
 * Where a sequence's `inferred` hips come from, as the lines say it: "declared
 * at clean" when the record says `--hips-inferred` marked them; "measured by
 * <method>" when a tool read the pelvis line off the picture (#86); "source not
 * stated" when the joints carry the state and the record does not say why
 * (a file whose states were written by hand or by another tool).
 */
export function inferredSource(r: CleanRecord | undefined): string {
  const h = r?.params.hipsInferred;
  if (h === undefined) return 'source not stated';
  if (h.by === 'declared') return 'declared at clean';
  const spans = (rs: Array<[number, number]>) => rs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
  const scaled = h.scaled !== undefined && h.scaled.length > 0 ? `, scaled ${spans(h.scaled)}${h.fit?.gain !== undefined && h.fit.gain !== null && h.fit.corr !== null ? ` (gain ${h.fit.gain.toFixed(2)}×, r=${h.fit.corr.toFixed(3)})` : ''}` : '';
  const unmeasured =
    h.unmeasured !== undefined && (h.unmeasured.length > 0 || (h.fit !== undefined && (h.fit.corr === null || h.fit.corr < 0.9)))
      ? `, unmeasured ${h.unmeasured.length === 0 ? 'none' : spans(h.unmeasured)}${h.fit !== undefined ? ` (r=${h.fit.corr === null ? 'none' : h.fit.corr.toFixed(3)} < 0.9)` : ''}`
      : '';
  return `measured by ${h.method}${scaled}${unmeasured}`;
}
