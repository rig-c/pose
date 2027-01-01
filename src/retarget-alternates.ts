import type { JointMap } from './map.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { LegMeasurements } from './retarget-legs.ts';
import { capShortSteps, r3, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { RangeDemand } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import {
  bindProblems, coveredChains, keyDrawnProblems, overflow, phaseGroupProblems, RANGE_SLACK, runsOf,
  selectSwitches,
} from './switch.ts';

/** Range overflow and art-range spans this many frames apart or fewer merge into one run. */
export const RANGE_GAP = 1;

export function validateAlternates(input: RetargetInput, measurements: LegMeasurements) {
  const { map, opts, n, series, p } = input;
  const { feet, legs } = measurements;
  // rig-c/pose#286: a set with a `phase` shows on the report's support spans, read with or without --plant-feet; a run that
  // reads no feet has none to show it on, and a group of competing sets mixing phase and angle sets has no rule.
  const phased = map.alternates.filter((a) => a.phase !== undefined);
  if (phased.length > 0) {
    if (feet === null) {
      const why = legs !== null && 'problems' in legs ? legs.problems.join('; ') : `the feet are read from both hips and both ankles, and the map's chains use ${['r_hip', 'l_hip', 'r_ankle', 'l_ankle'].filter((j) => !series.has(j)).join(', ')} nowhere`;
      p.add('PHASE_FEET', `set(s) ${phased.map((a) => `"${a.name}" ("phase": "${a.phase}")`).join(', ')} show by the supporting foot (left-step while the right foot supports), and this run reads no supports: ${why}`);
    }
    for (const x of phaseGroupProblems(map.alternates)) p.add('PHASE_GROUP', x);
  }
  // rig-c/pose#355: an angle set is chosen by its key skeleton and shown at its drawn angles; a key that disagrees with
  // its drawing by more than the tolerance would show the drawing turned that far from the pose.
  for (const x of keyDrawnProblems(map, opts.switchTolerance, opts.raisedByHead === true)) p.add('SET_KEY_DRAWN', x);
  // rig-c/pose#360: a bound set's ranges lie inside the sequence, and two bound sets never share a bone or slot on a frame.
  {
    const bp = bindProblems(map, n);
    for (const x of bp.frames) p.add('SET_BIND_FRAMES', x);
    for (const x of bp.overlap) p.add('SET_BIND_OVERLAP', x);
  }
  p.throwIfAny();
  return phased;
}

export function selectAlternates(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, measurements: LegMeasurements,
  phased: JointMap['alternates'],
) {
  const { map, opts, n, series, slots, p, keyTimes, secondsOf } = input;
  const { fractions, targets, short } = direct;
  const { mappedAbove, depth, aimReach, turn } = world;
  const { feet } = measurements;
  // The switches: with every target known, each set's distance and its spans.
  const shortInfo = opts.short !== 'off' ? { cutoff: opts.short, fractions: new Map([...fractions].map(([b, info]) => [b, info.fraction])) } : undefined;
  const handOffsets = new Map<string, Array<[number, number]>>();
  {
    const rs = series.get('r_shoulder');
    const ls = series.get('l_shoulder');
    for (const c of map.chains) {
      if (c.reach || c.joints.length < 2) continue;
      const sh = series.get(c.joints[0]!);
      const wr = series.get(c.joints[c.joints.length - 1]!);
      if (sh === undefined || wr === undefined) continue;
      const arr: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        const sc = rs !== undefined && ls !== undefined
          ? Math.hypot(ls[i]![0] - rs[i]![0], ls[i]![1] - rs[i]![1])
          : c.joints.slice(0, -1).reduce((s, j, k) => {
              const p0 = series.get(j)?.[i];
              const p1 = series.get(c.joints[k + 1]!)?.[i];
              return p0 !== undefined && p1 !== undefined ? s + Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) : s;
            }, 0);
        arr.push(sc > 1e-6 ? [(wr[i]![0] - sh[i]![0]) / sc, (wr[i]![1] - sh[i]![1]) / sc] : [0, 0]);
      }
      handOffsets.set(c.name, arr);
    }
  }
  const rawTargets = new Map<string, number[]>([...targets].map(([b, arr]) => [b, [...arr]]));
  const sw = selectSwitches(map, targets, keyTimes, keyTimes[n - 1]!, slots, { ...opts, shortInfo, handOffsets, ...(phased.length > 0 && feet !== null ? { phaseSupports: feet.supports } : {}) });

  // The range clamp, outside the spans of a set depicting the bone's chain. Parents
  // first, so a bone below takes its clamped parent into its key; a reach is aimed
  // again from where the clamped bones above put its origin.
  const covered = coveredChains(sw.switches, n, sw.chainHolds);
  if (opts.short !== 'off') {
    for (const [b, info] of fractions) {
      for (const s of capShortSteps(targets.get(b)!, info.fraction, covered.get(info.chain))) {
        short.push({ chain: info.chain, bone: b, joints: info.joints, ...s });
      }
    }
  }
  // rig-c/pose#355: while an angle set shows, a segment it draws that is end-on on a frame — its picture length under
  // --short's cutoff of its median, the short hold's notion, where its picture direction is noise — is held at the set's
  // drawn angle (the selection read its art turn there as 0, `artShows`).
  if (shortInfo !== undefined) {
    for (const s of sw.switches) {
      const set = map.alternates.find((a) => a.name === s.set)!;
      if (set.phase !== undefined) continue;
      for (const [b, drawn] of Object.entries(set.drawn)) {
        const frac = shortInfo.fractions.get(b);
        if (frac === undefined) continue;
        const t = targets.get(b)!;
        const flag = Array.from({ length: n }, () => false);
        for (let i = s.frames[0]; i <= s.frames[1]; i++) {
          if (frac[i]! >= shortInfo.cutoff) continue;
          t[i] = drawn;
          flag[i] = true;
        }
        const held = runsOf(flag, 0);
        if (held.length > 0) (s.endOnHeld ??= Object.create(null) as Record<string, typeof held>)[b] = held;
      }
    }
  }
  const range: RangeDemand[] = [];
  const order = map.chains.flatMap((c) => c.bones.map((b) => ({ c, b }))).filter(({ c, b }) => c.reach || b in c.range);
  order.sort((x, y) => depth(x.b) - depth(y.b));
  for (const { c, b } of order) {
    if (c.reach && aimReach !== null) aimReach(c);
    const limits = c.range[b];
    if (limits === undefined) continue;
    const above = mappedAbove(b);
    const tg = targets.get(b)!;
    const cov = covered.get(c.name);
    const over: number[] = [];
    const asked: number[] = [];
    for (let i = 0; i < n; i++) {
      const key = wrap(turn(b, i) - (above === null ? 0 : turn(above, i)));
      asked.push(key);
      const o = cov?.[i] === true ? 0 : overflow(key, limits);
      over.push(o);
      if (o > RANGE_SLACK) tg[i] = wrap(tg[i]! + Math.min(Math.max(key, limits[0]), limits[1]) - key);
    }
    for (const run of runsOf(over.map((o) => o > RANGE_SLACK), RANGE_GAP)) {
      let worst = run[0];
      for (let i = run[0]; i <= run[1]; i++) if (over[i]! > over[worst]!) worst = i;
      range.push({ chain: c.name, bone: b, frames: run, seconds: secondsOf(run), maxOverflow: r3(over[worst]!), key: r3(asked[worst]!), limits });
    }
  }
  p.throwIfAny();
  return { sw, rawTargets, covered, range };
}

export type Alternates = ReturnType<typeof selectAlternates>;
