/**
 * Attachment switches: when the pose is in a pose the rig has an alternate set
 * of drawings for, show that set. Pure — no file, no clock, no process.
 *
 * The metric, per frame and per set: the largest |wrap(pose − key)| over every
 * segment of the set's chains, where "pose" is the segment's angle exactly as
 * the retarget asked the bone for it (after holds, the short hold,
 * the flip guard and the hinge check; before any range clamp) and "key" is the
 * same segment's angle in the set's key skeleton, both by `pictureAngle`. Per
 * frame the candidate is the set with the smallest distance within the
 * tolerance (ties: map order); a run of one candidate shorter than the minimum
 * span is dropped, and the base art shows there; a gap shorter than the minimum
 * span between two runs of one set is bridged by that set. No other hysteresis.
 *
 * A set with a `bind` (rig-c/pose#360) is not selected by distance either: it shows exactly on its bound frames
 * (`bindFrames`) and nowhere else — no key-distance test, no art-turn gate, no minimum span, no bridging, no
 * hysteresis, and its boundaries are not moved by `switchAt: 'peak'`. The selection groups are formed without the
 * bound sets, so a bind never joins two groups; each group is selected as without them, then every bound set takes its
 * frames outright from each group it shares a slot or offset bone with, and no behind/front hold or bridge (#136)
 * reaches them (two bound sets never share a bone or slot on a frame: `bindProblems`). Its keys sit half a frame before
 * each change like any other's.
 *
 * A set with a `phase` (rig-c/pose#286) is not selected by distance: it shows
 * exactly on its supporting foot's spans (`phaseSupports`, the
 * report's `feet.supports`) and switches on the hand-over, with none of the
 * rules here or below applied to it.
 *
 * The art turn (rig-c/pose#355): a set is chosen by its key skeleton and shown at
 * its drawn angles. On a bone the set shows by its drawing unaided (`unaided`: no
 * `turn` on it, and the set not re-solved after selection — no `place`,
 * `support` or `anchor`, and not an arm set under --raised-by-head), the
 * retarget refuses an angle set whose key and drawn angle disagree by more than
 * the tolerance (`keyDrawnProblems`), and the set is a candidate on a frame only
 * where the bone is within the tolerance of its drawn angle (`artShows`): the art
 * turn wrap(target − drawn), on the same targets as the distance, and 0 for a
 * segment end-on there (its picture length under `--short`'s cutoff of its
 * median, the short hold's notion), which the retarget holds at the drawn angle
 * while the set shows. A frame whose art turn is past the tolerance falls back
 * as a frame whose key is past it does: the set is not a candidate there, so the
 * nearest other set within the tolerance shows, or the base art, and the bridging
 * and the hysteresis below treat it as they treat a frame past the key's
 * tolerance. The report's `switchRuns` lists those frames as `turned`. A bone with
 * a `turn`, or in a re-solved set, is re-aimed on purpose: its key may differ from
 * its drawing.
 *
 * Sets compete only with the sets they share a slot with (shown or hidden,
 * transitively), or a bone they offset: two that touch nothing in common — a
 * drawing of each arm — can show at once, and two that do never overlap, so
 * each slot has one value per frame and one `attachment` track, and each
 * offset bone one `translate` track.
 *
 * While a set shows, every slot in its `slots` shows that attachment and every
 * slot in its `hides` is empty; everywhere else a slot shows its setup
 * attachment, as the compiled model states it. A direct switch from one set to
 * another therefore puts the first set's slots back to setup (an extra slot
 * whose setup is empty goes empty) on the frame the second set shows.
 *
 * Keys are stepped (rig-c's attachment timeline has no curve; the offsets'
 * `translate` keys are written `stepped`). A switch onto frame i is keyed half
 * a frame before it, at the midpoint of frames i−1 and i: a stepped key that
 * sits ON a frame's time fires a frame late wherever the sampler's accumulated
 * time lands below it (rig-c docs/AUTHORING.md §4.5), and the pose's times and
 * a renderer's `i / fps` are two grids that disagree by more than that.
 * Halfway, both see it on frame i.
 *
 * Where a switch is keyed (rig-c/pose#31): a boundary — a frame where a set
 * starts showing, or where the base art or the next set comes back — is moved,
 * after the selection above, to the fastest frame within ±`switchMin`/2 of it,
 * so the change of drawing lands in motion, not on an arm slowing into the
 * pose. The speed on a frame is the largest |angular speed|, degrees per frame
 * (central difference of the target world angles; one-sided on the first and
 * last frame), over the segments of the chains the boundary changes, the
 * leaving set's and the arriving set's; read on the same targets as the
 * distance, before the range clamp and any set's `turn`, which depend on where
 * the spans are. The window is clipped so every span keeps `switchMin` (a gap
 * between two spans of one set too, so the bridging holds), no boundary
 * reaches its neighbour, and a set with `frames` shows only inside them; and
 * a frame qualifies only if the set the move newly shows is within twice the
 * tolerance of its key skeleton on every frame it newly shows it on (speed
 * alone showed art up to 135° from its pose on the dancer). Ties
 * go to the frame nearest the original, then the earlier. A boundary between
 * two sets moves once. `switchAt: 'first'` keeps every boundary where the
 * selection put it; it is the CLI's default, because on HQ's dancer the bounded
 * peak still raised the sets' ART-RANGE runs from 24 to 31 (#31, round 2).
 */
import type { AlternateSet, JointMap, RigSlots } from './map.ts';
import { PHASE_SIDE } from './map.ts';
import type {
  ShortSwitchInfo, SwitchOptions, Switches, Switch, FrameRun, PhaseSpan, SetRuns, SlotTrack,
  AttachmentKey,
} from './switch-types.ts';
import { unaided, TURN_EPS, chainDistances, setDistances } from './switch-distance.ts';
import type { MotionTrack, MotionKey } from './switch-types.ts';
import { wrap } from './switch-angles.ts';
import { boundMasks, runsOf, median } from './switch-report.ts';
import { touches, competing, keyHandOffset } from './switch-groups.ts';
import { r3, moveBoundaries, keyAtFrame } from './switch-timing.ts';
import type { Side } from './legs.ts';
import { RANGE_SLACK } from './switch-coverage.ts';

export { isRaised, raisedLine, RAISED_WITHIN, RAISED_WRIST_EYES, reachLimit, reachLine, twoBone } from './switch-ik.ts';
export type { ByHip, Placement, Raised, ReachShort } from './switch-ik.ts';
export {
  artRangeLine, bindFrames, bindProblems, boundMasks, median, phaseLines, runsOf, SWITCH_MIN_LISTED,
  switchBindLines, switchBinds, switchLine, switchMinLines, switchTurnLines,
} from './switch-report.ts';
export type { SwitchBind } from './switch-report.ts';
export { SHORT_SWITCH_WEIGHT, chainDistances, setDistances, unaided, keyDrawnProblems } from './switch-distance.ts';
export type {
  ShortSwitchInfo, SwitchOptions, PhaseSpan, Move, Switch, AttachmentKey, SlotTrack,
  ArtRange, Uncovered, FrameRun, SetRuns, Switches,
} from './switch-types.ts';
export { phaseGroupProblems } from './switch-groups.ts';
export { speeds, MOVE_BOUND, keyAtFrame } from './switch-timing.ts';
export { coveredChains, RANGE_SLACK, overflow, measureArt, uncoveredFolds, chainsMoving } from './switch-coverage.ts';

export const SWITCH_LEAVE_HYSTERESIS = 15;

/**
 * rig-c/pose#355: whether an angle set's art may show on frame i: every bone it draws within the tolerance of its drawn
 * angle. The art turn is wrap(target − drawn), held inside the set's `turn` for the bone where it has one; a segment end-on
 * on the frame (its picture length under `--short`'s cutoff of its median, `shortInfo`) is held at the drawn angle while the
 * set shows, so its turn there is 0.
 */
export function artShows(a: AlternateSet, targets: ReadonlyMap<string, readonly number[]>, i: number, tolerance: number, shortInfo?: ShortSwitchInfo, map?: JointMap, raisedByHead = false): boolean {
  for (const [b, drawn] of Object.entries(a.drawn)) {
    if (map !== undefined && !unaided(a, b, map, raisedByHead)) continue;
    const frac = shortInfo?.fractions.get(b);
    if (frac !== undefined && frac[i]! < shortInfo!.cutoff) continue;
    let t = wrap(targets.get(b)![i]! - drawn);
    const lim = a.turn[b];
    if (lim !== undefined) t = Math.min(Math.max(t, lim[0]), lim[1]);
    if (Math.abs(t) > tolerance + TURN_EPS) return false;
  }
  return true;
}

/**
 * How a competing group's slots sit against the torso in the rig's draw order
 * (`slots` is in draw order, back to front, #136): which slot is the never-hidden
 * torso slot (when the group touches or sits beside one), which sets draw their
 * limb slots behind it vs in front of it, whether the base setup slots sit in
 * front of it, and which chain owns each non-torso slot.
 */
function groupLayering(group: readonly AlternateSet[], map: JointMap, slots: RigSlots) {
  const rank = new Map([...slots.keys()].map((s, i) => [s, i]));
  const touched = [...new Set(group.flatMap((a) => [...Object.keys(a.slots), ...a.hides]))].filter((s) => rank.has(s));
  const hiddenSetup = touched.filter((s) => slots.get(s)!.setup !== null && group.some((a) => a.hides.includes(s)));
  const extra = touched.filter((s) => slots.get(s)!.setup === null);
  const torsoSlot = touched.find((s) => slots.get(s)!.setup !== null && !group.some((a) => a.hides.includes(s))) ?? null;
  let torsoRank: number | null = torsoSlot !== null ? rank.get(torsoSlot)! : null;
  if (torsoRank === null && hiddenSetup.length > 0 && extra.length > 0) {
    const minFront = Math.min(...hiddenSetup.map((s) => rank.get(s)!));
    const maxBack = Math.max(...extra.filter((s) => rank.get(s)! < minFront).map((s) => rank.get(s)!));
    if (Number.isFinite(maxBack)) {
      const between = [...slots.keys()].find((s) => !touched.includes(s) && slots.get(s)!.setup !== null && rank.get(s)! > maxBack && rank.get(s)! < minFront);
      torsoRank = between !== undefined ? rank.get(between)! : minFront - 0.5;
    }
  }
  const limbSlotsOf = (a: AlternateSet) => Object.keys(a.slots).filter((s) => s !== torsoSlot && rank.has(s));
  const isBehind = (a: AlternateSet): boolean => {
    if (torsoRank === null) return false;
    const ls = limbSlotsOf(a);
    return ls.length > 0 && ls.every((s) => rank.get(s)! < torsoRank) && a.hides.some((h) => (rank.get(h) ?? -1) > torsoRank);
  };
  const isFront = (a: AlternateSet): boolean => {
    if (torsoRank === null) return false;
    const ls = limbSlotsOf(a);
    return ls.length > 0 && ls.every((s) => rank.get(s)! > torsoRank);
  };
  const baseInFront = torsoRank !== null && hiddenSetup.length > 0 && hiddenSetup.every((s) => rank.get(s)! > torsoRank);
  const groupChains = [...new Set(group.flatMap((a) => a.chains))];
  const boneOwner = new Map<string, string>();
  for (const cn of groupChains) for (const b of map.chains.find((c) => c.name === cn)!.bones) boneOwner.set(b, cn);
  const slotChain = new Map<string, string>();
  for (const s of touched) {
    if (s === torsoSlot) continue;
    const b = slots.get(s)?.bone;
    if (b !== undefined && boneOwner.has(b)) {
      slotChain.set(s, boneOwner.get(b)!);
      continue;
    }
    const side = /(?:^|_)([rl])(?:_|$)/.exec(s)?.[1];
    const bySide = side === undefined ? undefined : groupChains.find((c) => new RegExp(`(?:^|_)${side}(?:_|$)`).test(c));
    if (bySide !== undefined) slotChain.set(s, bySide);
    else if (groupChains.length === 1) slotChain.set(s, groupChains[0]!);
  }
  const isChainBehindBase = (a: AlternateSet, cn: string): boolean => {
    if (!a.chains.includes(cn)) return false;
    if (isBehind(a)) return true;
    const setupSlots = hiddenSetup.filter((s) => slotChain.get(s) === cn && slots.get(s)?.bone !== torsoSlot);
    const setSlots = Object.keys(a.slots).filter((s) => slotChain.get(s) === cn && rank.has(s));
    if (setupSlots.length === 0 || setSlots.length === 0) return false;
    if (setupSlots.every((s) => a.slots[s] !== undefined && a.slots[s] !== slots.get(s)?.setup)) return true;
    const boneSetup = setupSlots.filter((s) => boneOwner.has(slots.get(s)?.bone ?? ''));
    const refSetup = boneSetup.length > 0 ? boneSetup : setupSlots;
    return setupSlots.every((s) => a.hides.includes(s)) && Math.max(...setSlots.map((s) => rank.get(s)!)) < Math.min(...refSetup.map((s) => rank.get(s)!));
  };
  return { torsoSlot, torsoRank, touched, isBehind, isFront, isChainBehindBase, baseInFront, slotChain };
}

/**
 * Select the switches, and key them: per frame and per group of competing
 * sets, the nearest within the tolerance; runs shorter than the minimum span
 * dropped; one `attachment` track per slot whose picture changes, back to the
 * slot's setup attachment at each end; one stepped `translate` track per bone
 * a shown set offsets, 0 outside its spans.
 */
export function selectSwitches(map: JointMap, targets: ReadonlyMap<string, readonly number[]>, times: readonly number[], duration: number, slots: RigSlots, opts: SwitchOptions): Switches {
  const n = times.length;
  const byChain = chainDistances(map, targets, n, opts.shortInfo);
  const distances = setDistances(map, targets, n, opts.shortInfo);
  const hyst = opts.switchHysteresis ?? SWITCH_LEAVE_HYSTERESIS;
  const switches: Switch[] = [];
  // rig-c/pose#279: per angle set, the frames it was nearest on and the frames the minimum span dropped it from.
  const nearestOn = new Map<string, boolean[]>();
  const droppedOn = new Map<string, boolean[]>();
  // rig-c/pose#355: per angle set, the frames its art may show on, and the frames it did not show on for its art turn.
  const art = new Map<string, boolean[]>();
  const turnedOn = new Map<string, boolean[]>();
  for (const a of map.alternates) {
    turnedOn.set(a.name, Array.from({ length: n }, () => false));
    if (a.phase !== undefined || a.bind !== undefined) continue;
    art.set(a.name, Array.from({ length: n }, (_, i) => artShows(a, targets, i, opts.switchTolerance, opts.shortInfo, map, opts.raisedByHead === true)));
  }
  // rig-c/pose#360: per bound set, its bound frames. The selection groups are formed without the bound sets, so a bind
  // never joins two groups; each bound set then cuts its frames out of every group it shares a slot or offset bone with
  // (`overlay`), and shows on them as a span of its own (below).
  const bound = boundMasks(map.alternates, n);
  const boundSets = map.alternates.filter((a) => a.bind !== undefined);
  const touching = (group: readonly AlternateSet[]): AlternateSet[] => {
    const ts = new Set(group.flatMap(touches));
    return boundSets.filter((b) => touches(b).some((t) => ts.has(t)));
  };
  const overlay = (group: readonly AlternateSet[], pick: Array<AlternateSet | null>): void => {
    for (const a of touching(group)) {
      const m = bound.get(a.name)!;
      for (let i = 0; i < n; i++) if (m[i]) pick[i] = a;
    }
  };
  const runOf = (i: number, j: number): FrameRun => ({ frames: [i, j], count: j - i + 1, seconds: r3((j + 1 < n ? times[j + 1]! : duration) - times[i]!) });
  const runsOfFlags = (flag: readonly boolean[]): FrameRun[] => runsOf(flag, 0).map(([i, j]) => runOf(i, j));
  // rig-c/pose#286: the supporting side on each frame, from the report's support spans (null: no foot, or no set declares a phase).
  const supportAt: Array<Side | null> = Array.from({ length: n }, () => null);
  for (const sp of opts.phaseSupports ?? []) for (let i = sp.frames[0]; i <= Math.min(sp.frames[1], n - 1); i++) supportAt[i] = sp.side;
  /** One group's pick, as segments between boundaries, then each boundary moved (#31), pushed as switches. */
  const spans = (pick: ReadonlyArray<AlternateSet | null>, moveOpts: SwitchOptions, own = false): void => {
    const vals: Array<AlternateSet | null> = [pick[0] ?? null];
    const pos: number[] = [];
    for (let i = 1; i < n; i++) {
      if (pick[i] === pick[i - 1]) continue;
      pos.push(i);
      vals.push(pick[i] ?? null);
    }
    const moves = moveBoundaries(vals, pos, map, targets, distances, times, duration, moveOpts, art);
    for (let s = 0; s < vals.length; s++) {
      const a = vals[s];
      // rig-c/pose#360: a bound set's cut in a group's pick is not its span; it is pushed once, on its own.
      if (a === null || a === undefined || (a.bind !== undefined && !own)) continue;
      const i = s === 0 ? 0 : moves[s - 1]!.frame[1];
      const j = s < pos.length ? moves[s]!.frame[1] - 1 : n - 1;
      const from = times[i]!;
      const to = j + 1 < n ? times[j + 1]! : duration;
      const ds = distances.get(a.name)!.slice(i, j + 1);
      const phase: PhaseSpan | undefined = a.phase === undefined ? undefined : { step: a.phase, side: PHASE_SIDE[a.phase], on: i === 0 ? null : { frame: i, from: supportAt[i - 1] ?? null }, off: j + 1 < n ? { frame: j + 1, to: supportAt[j + 1] ?? null } : null };
      switches.push({ set: a.name, chains: a.chains, slots: a.slots, hides: a.hides, offsets: a.offsets, from, to, frames: [i, j], distance: { max: r3(Math.max(...ds)), median: r3(median(ds)) }, artTurn: {}, moved: { on: s === 0 ? null : moves[s - 1]!, off: s < pos.length ? moves[s]! : null }, ...(phase === undefined ? {} : { phase }), ...(a.bind === undefined ? {} : { bound: true as const }) });
    }
  };
  const groups = competing(map.alternates.filter((a) => a.bind === undefined));
  for (const group of groups) {
    // rig-c/pose#286: a group of phase sets shows each exactly on its supporting foot's spans — no tolerance, no minimum run,
    // no hysteresis, no bridging, and its boundaries stay on the hand-overs (no --switch-at peak move). The retarget refuses
    // a group mixing phase and angle sets, or two sets of one side (`phaseGroupProblems`), before it gets here.
    if (group.some((a) => a.phase !== undefined)) {
      const pick = supportAt.map((side) => (side === null ? null : group.find((a) => a.phase !== undefined && PHASE_SIDE[a.phase] === side) ?? null));
      overlay(group, pick);
      spans(pick, { ...opts, switchAt: 'first' });
      continue;
    }
    const layer = groupLayering(group, map, slots);
    const pick: Array<AlternateSet | null> = [];
    for (let i = 0; i < n; i++) {
      // A set with a `frames` window shows only inside it, and there it is chosen
      // over any set without one (a stopgap for what the angles cannot tell apart).
      let best: AlternateSet | null = null;
      let bestD = Infinity;
      let bestWindowed = false;
      for (const a of group) {
        // rig-c/pose#360: a bound set is never picked by distance; it takes its bound frames below.
        if (a.bind !== undefined) continue;
        if (a.frames !== null && !a.frames.some(([f, l]) => i >= f && i <= l)) continue;
        const d = distances.get(a.name)![i]!;
        if (d > opts.switchTolerance) continue;
        // rig-c/pose#355: within its key's tolerance, its art turned past it: not a candidate here.
        if (art.get(a.name)?.[i] === false) {
          turnedOn.get(a.name)![i] = true;
          continue;
        }
        const windowed = a.frames !== null;
        if ((windowed && !bestWindowed) || (windowed === bestWindowed && d < bestD)) {
          best = a;
          bestD = d;
          bestWindowed = windowed;
        }
      }
      pick.push(best);
    }
    for (const a of group) {
      if (a.bind !== undefined) continue;
      nearestOn.set(a.name, pick.map((p) => p === a));
      droppedOn.set(a.name, Array.from({ length: n }, () => false));
    }
    const bridgeSame = (arr: Array<AlternateSet | null>) => {
      for (let i = 0; i < n;) {
        const a = arr[i];
        let j = i;
        while (j + 1 < n && arr[j + 1] === a) j++;
        const before = i > 0 ? arr[i - 1] : null;
        const after = j + 1 < n ? arr[j + 1] : null;
        if (before !== null && before !== undefined && before === after && a !== before) {
          const gap = times[j + 1]! - times[i]!;
          if (gap < opts.switchMin - 1e-9) for (let k = i; k <= j; k++) arr[k] = before;
        }
        i = j + 1;
      }
    };
    // A gap shorter than the minimum span between two runs of one set is that set
    // too: the base art flashing for a frame between them is the flicker the
    // minimum span exists to prevent (measured on the dancer: one-frame breaks at
    // a blurred frame inside a span of one set).
    bridgeSame(pick);
    // #180: hysteresis on leaving a set — bridge internal excursions that stay within
    // tolerance + hyst (never exceeding tolerance + hyst for >= switchMin), then drop
    // runs shorter than switchMin, then hold trailing shelves within tolerance + hyst.
    const useHyst = (a: AlternateSet) =>
      hyst > 0 && (opts.switchHysteresis !== undefined || (a.chains.length >= 2 && opts.shortInfo !== undefined));
    if (hyst > 0) {
      const allowedOn = (a: AlternateSet, k: number) => a.frames === null || a.frames.some(([f, l]) => k >= f && k <= l);
      for (let i = 0; i < n;) {
        const a = pick[i];
        let j = i;
        while (j + 1 < n && pick[j + 1] === a) j++;
        const before = i > 0 ? pick[i - 1] : null;
        const after = j + 1 < n ? pick[j + 1] : null;
        if (a === null && before !== null && before !== undefined && before === after && useHyst(before)) {
          const ds = distances.get(before.name)!;
          let leftLong = false;
          for (let k = i; k <= j;) {
            if (!allowedOn(before, k) || ds[k]! > opts.switchTolerance + hyst) {
              let m = k;
              while (m + 1 <= j && (!allowedOn(before, m + 1) || ds[m + 1]! > opts.switchTolerance + hyst)) m++;
              const to = m + 1 < n ? times[m + 1]! : duration;
              if (!allowedOn(before, k) || to - times[k]! >= opts.switchMin - 1e-9) {
                leftLong = true;
                break;
              }
              k = m + 1;
            } else k++;
          }
          if (!leftLong) for (let k = i; k <= j; k++) pick[k] = before;
        }
        i = j + 1;
      }
    }
    // A run shorter than the minimum span shows the base art.
    for (let i = 0; i < n;) {
      const a = pick[i];
      let j = i;
      while (j + 1 < n && pick[j + 1] === a) j++;
      const to = j + 1 < n ? times[j + 1]! : duration;
      if (a !== null && a !== undefined && to - times[i]! < opts.switchMin - 1e-9) {
        const dropped = droppedOn.get(a.name)!;
        for (let k = i; k <= j; k++) {
          pick[k] = null;
          dropped[k] = true;
        }
      }
      i = j + 1;
    }
    if (hyst > 0) {
      const allowedOn = (a: AlternateSet, k: number) => a.frames === null || a.frames.some(([f, l]) => k >= f && k <= l);
      const anyWithinTol = (a: AlternateSet, k: number) => a.chains.some((cn) => (byChain.get(a.name)?.get(cn)?.[k] ?? Infinity) <= opts.switchTolerance);
      const hasShortAt = (a: AlternateSet, k: number) =>
        opts.shortInfo !== undefined &&
        Object.keys(a.drawn).some((b) => (opts.shortInfo!.fractions.get(b)?.[k] ?? 1) < 0.60);
      for (let i = 0; i < n;) {
        const a = pick[i];
        let j = i;
        while (j + 1 < n && pick[j + 1] === a) j++;
        if (a !== null && a !== undefined && useHyst(a)) {
          const ds = distances.get(a.name)!;
          let l = i;
          while (l - 1 >= 0 && pick[l - 1] === null && allowedOn(a, l - 1) && ds[l - 1]! <= opts.switchTolerance + hyst && anyWithinTol(a, l - 1) && hasShortAt(a, l - 1)) l--;
          let m = j;
          while (m + 1 < n && pick[m + 1] === null && allowedOn(a, m + 1) && ds[m + 1]! <= opts.switchTolerance + hyst && anyWithinTol(a, m + 1)) m++;
          if (i - l >= 1 || m - j >= 2 || (m - j === 1 && hasShortAt(a, j + 1))) {
            for (let k = l; k < i; k++) pick[k] = a;
            for (let k = j + 1; k <= m; k++) pick[k] = a;
            j = m;
          }
        }
        i = j + 1;
      }
      bridgeSame(pick);
    }
    // #136: a short front-set window (< 2 × switchMin) between two behind-set windows is dropped.
    if (layer.torsoRank !== null) {
      let dropped = false;
      for (let i = 0; i < n;) {
        const a = pick[i] ?? null;
        let j = i;
        while (j + 1 < n && (pick[j + 1] ?? null) === a) j++;
        if (a !== null && layer.isFront(a)) {
          let p = i - 1;
          while (p >= 0 && (pick[p] ?? null) === null) p--;
          let q = j + 1;
          while (q < n && (pick[q] ?? null) === null) q++;
          const prev = p >= 0 ? (pick[p] ?? null) : null;
          const next = q < n ? (pick[q] ?? null) : null;
          const to = j + 1 < n ? times[j + 1]! : duration;
          if (prev !== null && next !== null && layer.isBehind(prev) && layer.isBehind(next) && to - times[i]! < 2 * opts.switchMin - 1e-9) {
            const fill = prev === next && p === i - 1 && q === j + 1 && Array.from({ length: j - i + 1 }, (_, k) => distances.get(prev.name)![i + k]! <= opts.switchTolerance).every(Boolean) ? prev : null;
            for (let k = i; k <= j; k++) pick[k] = fill;
            dropped = true;
          }
        }
        i = j + 1;
      }
      if (dropped) bridgeSame(pick);
    }
    // rig-c/pose#279: a dropped frame the set came back to (hysteresis, bridging) was not suppressed.
    for (const a of group) {
      if (a.bind !== undefined) continue;
      const dropped = droppedOn.get(a.name)!;
      for (let k = 0; k < n; k++) if (pick[k] === a) dropped[k] = false;
      const turned = turnedOn.get(a.name)!;
      for (let k = 0; k < n; k++) if (pick[k] === a) turned[k] = false;
    }
    overlay(group, pick);
    spans(pick, opts);
  }
  for (const b of boundSets) spans(bound.get(b.name)!.map((v) => (v ? b : null)), { ...opts, switchAt: 'first' }, true);
  const runs: SetRuns[] = map.alternates.filter((a) => nearestOn.has(a.name)).map((a) => ({ set: a.name, nearest: runsOfFlags(nearestOn.get(a.name)!), suppressed: runsOfFlags(droppedOn.get(a.name)!), turned: runsOfFlags(turnedOn.get(a.name)!) }));
  const order = (name: string) => map.alternates.findIndex((a) => a.name === name);
  switches.sort((x, y) => x.frames[0] - y.frames[0] || order(x.set) - order(y.set));

  // What each touched slot shows per frame, then a key wherever that changes.
  const slotOrder: string[] = [];
  const boneOrder: string[] = [];
  for (const a of map.alternates) {
    for (const s of [...Object.keys(a.slots), ...a.hides]) if (!slotOrder.includes(s)) slotOrder.push(s);
    for (const b of Object.keys(a.offsets)) if (!boneOrder.includes(b)) boneOrder.push(b);
  }
  const shown = new Map<string, Array<string | null>>();
  const slotSets = map.alternates.some(a => a.swing !== undefined) ? new Map<string, Array<string | null>>() : undefined;
  const markSet = (slot: string, frame: number, set: string): void => {
    if (slotSets === undefined) return;
    if (!slotSets.has(slot)) slotSets.set(slot, Array<string | null>(n).fill(null));
    slotSets.get(slot)![frame] = set;
  };
  const moved = new Map<string, Array<[number, number]>>();
  for (const sw of switches) {
    const values: Array<[string, string | null]> = [...Object.entries(sw.slots), ...sw.hides.map((h): [string, null] => [h, null])];
    for (const [s, v] of values) {
      if (!shown.has(s)) shown.set(s, Array.from({ length: n }, () => slots.get(s)!.setup));
      const row = shown.get(s)!;
      for (let i = sw.frames[0]; i <= sw.frames[1]; i++) { row[i] = v; markSet(s, i, sw.set); }
    }
    for (const [b, o] of Object.entries(sw.offsets)) {
      if (!moved.has(b)) moved.set(b, Array.from({ length: n }, (): [number, number] => [0, 0]));
      const row = moved.get(b)!;
      for (let i = sw.frames[0]; i <= sw.frames[1]; i++) row[i] = o;
    }
  }
  // #136/#139/#162/#180/#187: between two gesture sets, switch both arms on one frame t_switch
  // where the measured path crosses halfway between their drawn poses without dropping to the base arm,
  // and in a one-sided gesture set keep an arm whose wrist stays behind the torso on its previous behind set.
  const chainHolds: Array<{ set: string; chain: string; frames: [number, number] }> = [];
  for (const group of groups) {
    if (group.some((a) => a.phase !== undefined)) continue; // #286: a phase group shows exactly its support spans
    const layer = groupLayering(group, map, slots);
    if (!layer.baseInFront) continue;
    const names = new Set(group.map((a) => a.name));
    const gSwitches = switches.filter((s) => names.has(s.set));
    // rig-c/pose#360: the frames a bound set cut out of this group. No hold, bridge or re-aim reaches them: they keep the
    // slots the spans gave them (the bound drawing, setup elsewhere), and the bound drawing is written over them below.
    const blocked: boolean[] = Array.from({ length: n }, () => false);
    for (const b of touching(group)) bound.get(b.name)!.forEach((v, i) => {
      if (v) blocked[i] = true;
    });
    const groupChains = [...new Set(group.flatMap((a) => a.chains))];
    const cClamp = new Map<string, Array<AlternateSet | null>>();
    for (const cn of groupChains) {
      const arr: Array<AlternateSet | null> = Array.from({ length: n }, () => null);
      for (const sw of gSwitches) {
        if (!sw.chains.includes(cn)) continue;
        const set = group.find((a) => a.name === sw.set)!;
        if (layer.isBehind(set)) for (let i = sw.frames[0]; i <= sw.frames[1]; i++) arr[i] = set;
      }
      cClamp.set(cn, arr);
    }
    for (const s of layer.touched) {
      if (!shown.has(s)) shown.set(s, Array.from({ length: n }, () => slots.get(s)!.setup));
    }
    // #187 Rule 3: in a one-sided gesture set (one chain raised with drawn > 0 while another chain has all
    // bones drawn < 0 within switchTolerance of the preceding behind-the-torso set), an arm whose wrist the
    // scan places behind the torso keeps its previous behind-the-torso set and angles.
    const heldBehindOnSwitch = new Map<number, Set<string>>();
    for (let idx = 1; idx < gSwitches.length; idx++) {
      const sw = gSwitches[idx]!;
      const prevSw = gSwitches[idx - 1]!;
      const set = group.find((a) => a.name === sw.set)!;
      const prevSet = group.find((a) => a.name === prevSw.set)!;
      if (!layer.isBehind(prevSet) || set === prevSet || set.chains.length < 2) continue;
      const hasUpChain = set.chains.some((cn) => {
        const c = map.chains.find((x) => x.name === cn);
        return c !== undefined && c.bones.some((b) => (set.drawn[b] ?? -180) > 0);
      });
      if (!hasUpChain) continue;
      for (const cn of set.chains) {
        if (set.support?.includes(cn) === true) continue;
        const c = map.chains.find((x) => x.name === cn);
        if (c === undefined) continue;
        const allDown = c.bones.every((b) => (set.drawn[b] ?? 0) < 0);
        if (!allDown) continue;
        const keyNearPrev =
          c.bones.every((b) => set.drawn[b] !== undefined && prevSet.drawn[b] !== undefined) &&
          c.bones.reduce((s, b) => s + Math.abs(wrap(set.drawn[b]! - prevSet.drawn[b]!)), 0) / c.bones.length <= opts.switchTolerance;
        if (!keyNearPrev) continue;
        const ho = opts.handOffsets?.get(cn);
        if (ho === undefined) continue;
        const slice = ho.slice(sw.frames[0], sw.frames[1] + 1);
        const medDy = median(slice.map((p) => p[1]));
        const medDx = median(slice.map((p) => p[0]));
        const isRight = /(?:^|_)r(?:_|$)/.test(cn);
        const inward = isRight ? medDx >= -0.05 : medDx <= 0.05;
        if (!(medDy > 0.5 && inward)) continue;
        let setHeld = heldBehindOnSwitch.get(idx);
        if (setHeld === undefined) {
          setHeld = new Set();
          heldBehindOnSwitch.set(idx, setHeld);
        }
        setHeld.add(cn);
        const cArr = cClamp.get(cn)!;
        for (let i = sw.frames[0]; i <= sw.frames[1]; i++) {
          if (blocked[i]) continue;
          cArr[i] = prevSet;
          for (const [s, sc] of layer.slotChain) {
            if (sc === cn && shown.has(s)) { shown.get(s)![i] = prevSet.slots[s] ?? null; markSet(s, i, prevSet.name); }
          }
        }
      }
    }
    for (let m = 0; m + 1 < gSwitches.length; m++) {
      const sw0 = gSwitches[m]!;
      const sw1 = gSwitches[m + 1]!;
      const set0 = group.find((a) => a.name === sw0.set)!;
      const set1 = group.find((a) => a.name === sw1.set)!;
      if (!layer.isBehind(set0) && !layer.isBehind(set1)) continue;
      const g0 = sw0.frames[1] + 1;
      const g1 = sw1.frames[0] - 1;
      if (g0 > g1) continue;
      const chains = [...new Set([...set0.chains, ...set1.chains])].filter((cn) => layer.isChainBehindBase(set0, cn) && layer.isChainBehindBase(set1, cn));
      if (chains.length === 0) continue;
      const heldOn0 = heldBehindOnSwitch.get(m);
      const heldOn1 = heldBehindOnSwitch.get(m + 1);
      const heldSetFor = (cn: string): AlternateSet | null => {
        if (heldOn1?.has(cn)) return set0;
        if (heldOn0?.has(cn) && m > 0 && set1 === group.find((a) => a.name === gSwitches[m - 1]!.set)) return set1;
        return null;
      };
      const switchingChains = chains.filter((cn) => heldSetFor(cn) === null);
      for (const cn of chains) {
        if (!layer.isBehind(set0)) for (let i = sw0.frames[0]; i <= sw0.frames[1]; i++) cClamp.get(cn)![i] = set0;
        if (!layer.isBehind(set1)) for (let i = sw1.frames[0]; i <= sw1.frames[1]; i++) cClamp.get(cn)![i] = set1;
      }
      const nearerOf = (cn: string, i: number, d0: number, d1: number): AlternateSet => {
        if (set0 !== set1) {
          const ref = opts.handOffsets?.get(cn)?.[i];
          const k0 = keyHandOffset(set0, map, cn);
          const k1 = keyHandOffset(set1, map, cn);
          if (ref !== undefined && k0 !== null && k1 !== null) {
            const h0 = Math.hypot(ref[0] - k0[0], ref[1] - k0[1]);
            const h1 = Math.hypot(ref[0] - k1[0], ref[1] - k1[1]);
            return h0 <= h1 ? set0 : set1;
          }
        }
        return d0 <= d1 ? set0 : set1;
      };
      const rawChainMax = (a: AlternateSet, cn: string, i: number): number => {
        const c = map.chains.find((x) => x.name === cn);
        if (c === undefined) return Infinity;
        return Math.max(...c.bones.map((b) => (a.drawn[b] !== undefined ? Math.abs(wrap(targets.get(b)![i]! - a.drawn[b]!)) : 0)));
      };
      const isTightSet = (a: AlternateSet, cn: string): boolean => {
        const c = map.chains.find((x) => x.name === cn);
        return c !== undefined && c.bones.some((b) => a.turn[b] !== undefined && a.turn[b]![1] - a.turn[b]![0] <= 10);
      };
      const cPick = new Map<string, Array<AlternateSet | null>>();
      for (const cn of chains) {
        const heldSet = heldSetFor(cn);
        const arr: Array<AlternateSet | null> = Array.from({ length: n }, () => null);
        for (let i = sw0.frames[0]; i <= sw0.frames[1]; i++) arr[i] = heldSet ?? set0;
        for (let i = sw1.frames[0]; i <= sw1.frames[1]; i++) arr[i] = heldSet ?? set1;
        if (heldSet !== null) {
          for (let i = g0; i <= g1; i++) {
            arr[i] = heldSet;
            cClamp.get(cn)![i] = heldSet;
          }
          cPick.set(cn, arr);
          continue;
        }
        const d0s = byChain.get(set0.name)?.get(cn);
        const d1s = byChain.get(set1.name)?.get(cn);
        for (let i = g0; i <= g1; i++) {
          const d0 = d0s?.[i] ?? Infinity;
          const d1 = d1s?.[i] ?? Infinity;
          if (Math.min(d0, d1) <= opts.switchTolerance) arr[i] = d0 <= d1 ? set0 : set1;
        }
        for (let i = g0; i <= g1;) {
          const a = arr[i];
          let j = i;
          while (j + 1 <= g1 && arr[j + 1] === a) j++;
          const before = arr[i - 1] ?? null;
          const after = arr[j + 1] ?? null;
          if (before !== null && before === after && a !== before) {
            const gap = times[j + 1]! - times[i]!;
            if (gap < opts.switchMin - 1e-9) for (let k = i; k <= j; k++) arr[k] = before;
          }
          i = j + 1;
        }
        for (let i = g0; i <= g1;) {
          const a = arr[i];
          let j = i;
          while (j + 1 <= g1 && arr[j + 1] === a) j++;
          if (a !== null && i > g0 && j < g1 && times[j + 1]! - times[i]! < opts.switchMin - 1e-9) {
            for (let k = i; k <= j; k++) arr[k] = null;
          }
          i = j + 1;
        }
        const tight0 = isTightSet(set0, cn);
        const tight1 = isTightSet(set1, cn);
        if (tight0 && set0 !== set1 && g1 - g0 + 1 <= 10) {
          let i = g0;
          while (i <= g1 && rawChainMax(set0, cn, i) <= opts.switchTolerance + hyst) {
            cClamp.get(cn)![i] = set0;
            i++;
          }
        }
        if (tight1 && set0 !== set1 && g1 - g0 + 1 <= 10) {
          let enter1 = g1 + 1;
          for (let i = g0; i <= g1; i++) {
            if (rawChainMax(set1, cn, i) <= opts.switchTolerance) {
              enter1 = i;
              break;
            }
          }
          for (let i = enter1; i <= g1; i++) cClamp.get(cn)![i] = set1;
        }
        if (!tight0 && !tight1) {
          for (let i = g0; i <= g1; i++) {
            if (arr[i] !== null) cClamp.get(cn)![i] = arr[i]!;
          }
        }
        cPick.set(cn, arr);
      }
      // #187 Rule 1 & Rule 2 / #206: when two gesture sets are adjacent (gap <= 10 frames),
      // unwrap any bone that turned the long way (> 180° through inverted angles in its own joint
      // space — world angle for a chain's root bone, parent-local angle for a child bone) onto the
      // short arc and pick one shared switch frame t_switch where the measured path crosses halfway
      // between set0.drawn and set1.drawn.
      const bridgeDirect = set0 !== set1 && g1 - g0 + 1 <= 10;
      let tSwitch = g1 + 1;
      if (bridgeDirect && switchingChains.length > 0) {
        for (const cn of switchingChains) {
          const ch = map.chains.find((c) => c.name === cn);
          if (!ch) continue;
          for (let bIdx = 0; bIdx < ch.bones.length; bIdx++) {
            const b = ch.bones[bIdx]!;
            const parentBone = bIdx > 0 ? ch.bones[bIdx - 1] : undefined;
            const tg = targets.get(b) as number[] | undefined;
            const parentTg = parentBone !== undefined ? targets.get(parentBone) : undefined;
            const d0World = set0.drawn[b];
            const d1World = set1.drawn[b];
            if (tg === undefined || d0World === undefined || d1World === undefined) continue;
            const pd0 = parentBone !== undefined ? set0.drawn[parentBone] : undefined;
            const pd1 = parentBone !== undefined ? set1.drawn[parentBone] : undefined;
            const jointAngle = (i: number): number =>
              parentTg !== undefined ? wrap(tg[i]! - parentTg[i]!) : tg[i]!;
            const d0 = pd0 !== undefined ? wrap(d0World - pd0) : d0World;
            const d1 = pd1 !== undefined ? wrap(d1World - pd1) : d1World;
            const i0 = sw0.frames[1];
            const i1 = sw1.frames[0];
            const startA = jointAngle(i0);
            const endA = jointAngle(i1);
            const unwrapped: number[] = [startA];
            for (let i = i0 + 1; i <= i1; i++) {
              unwrapped.push(unwrapped[unwrapped.length - 1]! + wrap(jointAngle(i) - jointAngle(i - 1)));
            }
            const totalTurn = unwrapped[unwrapped.length - 1]! - startA;
            const shortTurn = wrap(endA - startA);
            const invertsBetween = Array.from({ length: g1 - g0 + 1 }, (_, k) => {
              const a = jointAngle(g0 + k);
              return Math.abs(wrap(a - d0)) > 90 && Math.abs(wrap(a - d1)) > 90;
            }).some(Boolean);
            if (Math.abs(totalTurn) > 180 && Math.abs(totalTurn - shortTurn) > 1e-6 && invertsBetween && Math.abs(shortTurn) <= 150) {
              for (let i = g0; i <= g1; i++) {
                if (blocked[i]) continue;
                const p = (unwrapped[i - i0]! - startA) / totalTurn;
                const localA = wrap(startA + p * shortTurn);
                tg[i] = parentTg !== undefined ? wrap(parentTg[i]! + localA) : localA;
              }
            }
          }
        }
        let clampEnd0 = g0 - 1;
        while (clampEnd0 + 1 <= g1 && switchingChains.every((cn) => cClamp.get(cn)![clampEnd0 + 1] === set0)) {
          clampEnd0++;
        }
        const effAngle = (b: string, i: number): number => {
          const raw = targets.get(b)![i]!;
          if (clampEnd0 >= g0 && i > clampEnd0) {
            const frac = opts.shortInfo?.fractions.get(b)?.[i] ?? 1;
            const d0 = set0.drawn[b];
            const d1 = set1.drawn[b];
            if (frac < 0.6 && d0 !== undefined && d1 !== undefined) {
              const steps = g1 + 1 - clampEnd0;
              return wrap(d0 + ((i - clampEnd0) / steps) * wrap(d1 - d0));
            }
          }
          return raw;
        };
        const activeSwChains = switchingChains.filter((cn) => !set1.support?.includes(cn) && !set0.support?.includes(cn));
        const measureChains = activeSwChains.length > 0 ? activeSwChains : switchingChains;
        const measureBones = measureChains.flatMap((cn) => map.chains.find((c) => c.name === cn)?.bones ?? []);
        const rootBones = measureChains
          .map((cn) => map.chains.find((c) => c.name === cn)?.bones[0])
          .filter((b): b is string => b !== undefined && set0.drawn[b] !== undefined && set1.drawn[b] !== undefined);
        const pairs = measureBones.filter((b) => set0.drawn[b] !== undefined && set1.drawn[b] !== undefined);
        const span = pairs.length > 0
          ? pairs.reduce((s, b) => s + Math.abs(wrap(set1.drawn[b]! - set0.drawn[b]!)), 0) / pairs.length
          : 0;
        for (let i = Math.max(g0, clampEnd0 + 1); i <= g1; i++) {
          const d0 = pairs.length > 0
            ? pairs.reduce((s, b) => s + Math.abs(wrap(effAngle(b, i) - set0.drawn[b]!)), 0) / pairs.length
            : (distances.get(set0.name)?.[i] ?? Infinity);
          const d1 = pairs.length > 0
            ? pairs.reduce((s, b) => s + Math.abs(wrap(effAngle(b, i) - set1.drawn[b]!)), 0) / pairs.length
            : (distances.get(set1.name)?.[i] ?? Infinity);
          const rootsCrossed =
            switchingChains.length === 1 ||
            rootBones.length === 0 ||
            rootBones.every((b) => Math.abs(wrap(effAngle(b, i) - set1.drawn[b]!)) <= Math.abs(wrap(effAngle(b, i) - set0.drawn[b]!)));
          if ((d1 <= d0 || (span > 1e-6 && d0 >= 0.5 * span)) && rootsCrossed) {
            tSwitch = i;
            break;
          }
        }
      }
      const syncBridgeClamp = (cn: string, i: number, picked: AlternateSet) => {
        if (isTightSet(picked, cn)) cClamp.get(cn)![i] = picked;
      };
      const anyHeldBehind = switchingChains.some((cn) => {
        const arr = cPick.get(cn)!;
        for (let i = g0; i <= g1; i++) if (arr[i] === null) return false;
        return true;
      });
      if (!anyHeldBehind) {
        const frontNear = group.filter((a) => layer.isFront(a) && a !== set0 && a !== set1).some((a) => {
          for (let i = g0; i <= g1; i++) if (distances.get(a.name)![i]! <= opts.switchTolerance) return true;
          return false;
        });
        if (bridgeDirect) {
          for (const cn of switchingChains) {
            for (let i = g0; i <= g1; i++) {
              const picked = i < tSwitch ? set0 : set1;
              cPick.get(cn)![i] = picked;
              syncBridgeClamp(cn, i, picked);
            }
          }
        } else if (!frontNear) for (const cn of chains) for (let i = g0; i <= g1; i++) cPick.get(cn)![i] = set0;
      } else {
        for (const cn of chains) {
          if (heldSetFor(cn) !== null) continue;
          const arr = cPick.get(cn)!;
          const frontSets = group.filter((a) => layer.isFront(a) && a.chains.includes(cn) && a !== set0 && a !== set1);
          const d0s = byChain.get(set0.name)?.get(cn);
          const d1s = byChain.get(set1.name)?.get(cn);
          for (let i = g0; i <= g1; i++) {
            if (arr[i] !== null) continue;
            const claimedFront = frontSets.some((f) => (byChain.get(f.name)?.get(cn)?.[i] ?? Infinity) <= opts.switchTolerance);
            if (!claimedFront) {
              const d0 = d0s?.[i] ?? Infinity;
              const d1 = d1s?.[i] ?? Infinity;
              arr[i] = nearerOf(cn, i, d0, d1);
            }
          }
          for (let i = g0; i <= g1;) {
            const a = arr[i];
            let j = i;
            while (j + 1 <= g1 && arr[j + 1] === a) j++;
            const before = arr[i - 1] ?? null;
            const after = arr[j + 1] ?? null;
            const span = times[j + 1]! - times[i]!;
            if (span < opts.switchMin - 1e-9) {
              if (a === null && before !== null && after !== null) {
                for (let k = i; k <= j; k++) {
                  const d0 = d0s?.[k] ?? Infinity;
                  const d1 = d1s?.[k] ?? Infinity;
                  arr[k] = nearerOf(cn, k, d0, d1);
                }
              } else if (before !== null && before === after && a !== before) {
                for (let k = i; k <= j; k++) arr[k] = before;
              }
            }
            i = j + 1;
          }
          for (let i = g0; i <= g1;) {
            const a = arr[i];
            let j = i;
            while (j + 1 <= g1 && arr[j + 1] === a) j++;
            const before = arr[i - 1] ?? null;
            const after = arr[j + 1] ?? null;
            if (before !== null && before === after && a !== before && times[j + 1]! - times[i]! < opts.switchMin - 1e-9) {
              for (let k = i; k <= j; k++) arr[k] = before;
            } else if (a !== null && i > g0 && j < g1 && times[j + 1]! - times[i]! < opts.switchMin - 1e-9) {
              const fill = before ?? after ?? null;
              for (let k = i; k <= j; k++) arr[k] = fill;
            }
            i = j + 1;
          }
        }
        if (bridgeDirect) {
          for (const cn of switchingChains) {
            for (let i = g0; i <= g1; i++) {
              const picked = i < tSwitch ? set0 : set1;
              cPick.get(cn)![i] = picked;
              syncBridgeClamp(cn, i, picked);
            }
          }
        }
      }
      for (let i = g0; i <= g1; i++) {
        if (blocked[i]) continue;
        for (const [s, cn] of layer.slotChain) {
          const a = cPick.get(cn)?.[i] ?? null;
          if (a !== null) { shown.get(s)![i] = a.slots[s] ?? null; markSet(s, i, a.name); }
        }
        if (layer.torsoSlot !== null && shown.has(layer.torsoSlot)) {
          const picked = (switchingChains.length > 0 ? switchingChains : chains).map((cn) => cPick.get(cn)![i]);
          if (picked.every((a) => a !== null)) { shown.get(layer.torsoSlot)![i] = picked[0]!.slots[layer.torsoSlot] ?? slots.get(layer.torsoSlot)!.setup; markSet(layer.torsoSlot, i, picked[0]!.name); }
        }
      }
    }
    // rig-c/pose#360: no hold reaches a bound frame.
    for (const cn of groupChains) {
      const arr = cClamp.get(cn)!;
      for (let i = 0; i < n; i++) if (blocked[i]) arr[i] = null;
    }
    for (const cn of groupChains) {
      const arr = cClamp.get(cn)!;
      for (let i = 0; i < n;) {
        const a = arr[i];
        let j = i;
        while (j + 1 < n && arr[j + 1] === a) j++;
        if (a !== null) chainHolds.push({ set: a.name, chain: cn, frames: [i, j] });
        i = j + 1;
      }
    }
  }
  // rig-c/pose#360: a bound span wins its slots outright on its frames.
  for (const sw of switches) {
    if (sw.bound !== true) continue;
    for (let i = sw.frames[0]; i <= sw.frames[1]; i++) {
      for (const [sl, v] of Object.entries(sw.slots)) { shown.get(sl)![i] = v; markSet(sl, i, sw.set); }
      for (const h of sw.hides) { shown.get(h)![i] = null; markSet(h, i, sw.set); }
    }
  }
  const slotTracks: SlotTrack[] = [];
  for (const s of slotOrder) {
    const row = shown.get(s);
    if (row === undefined) continue;
    let prev = slots.get(s)!.setup;
    const keys: AttachmentKey[] = [];
    row.forEach((v, i) => {
      if (v === prev) return;
      keys.push({ t: keyAtFrame(times, i), v });
      prev = v;
    });
    if (keys.length > 0) slotTracks.push({ slot: s, property: 'attachment', keys });
  }
  const offsetTracks: MotionTrack[] = [];
  for (const b of boneOrder) {
    const row = moved.get(b);
    if (row === undefined) continue;
    const keys: MotionKey[] = [{ t: 0, v: [r3(row[0]![0]), r3(row[0]![1])] }];
    row.forEach((v, i) => {
      const prev = row[i - 1];
      if (i === 0 || (prev![0] === v[0] && prev![1] === v[1])) return;
      keys.push({ t: keyAtFrame(times, i), v: [r3(v[0]), r3(v[1])] });
    });
    // Every key but the last holds until the next (a stepped curve on the last has nothing to ease to).
    for (let k = 0; k + 1 < keys.length; k++) keys[k]!.ease = 'stepped';
    offsetTracks.push({ bone: b, property: 'translate', keys });
  }
  return { switches, runs, slotTracks, offsetTracks, shown, distances, chainHolds, ...(slotSets === undefined ? {} : { slotSets }) };
}

/**
 * The art-range clamp eases in and out at a span's edges over at least
 * `ART_EASE_FRAMES` frames, or enough frames to keep the clamp's step at the
 * boundary within `ART_EASE_STEP` degrees per frame (#110).
 */
export const ART_EASE_FRAMES = 3;

export const ART_EASE_STEP = 3;

/**
 * Inside each span, a bone with a `turn` in the set is held within it: its
 * target world angle is drawn + clamp(wrap(target − drawn), min, max), eased
 * in and out over at least `ART_EASE_FRAMES` frames at an edge where the clamp
 * switches on or off across the boundary (#110). Each bone is clamped on its
 * own world angle, and keys are differences of world angles, so a forearm
 * under a clamped upper arm keeps its own target.
 */
export function clampArt(switches: readonly Switch[], map: JointMap, targets: Map<string, number[]>, chainHolds?: ReadonlyArray<{ set: string; chain: string; frames: [number, number] }>): void {
  const boneChain = new Map<string, string>();
  for (const c of map.chains) for (const b of c.bones) boneChain.set(b, c.name);
  const clampSpan = (set: AlternateSet, bone: string, [a, b]: [number, number]) => {
    const limits = set.turn[bone];
    if (limits === undefined) return;
    const drawn = set.drawn[bone]!;
    const target = targets.get(bone)!;
    const n = target.length;
    const delta = (i: number): number => {
      const t = wrap(target[i]! - drawn);
      const c = Math.min(Math.max(t, limits[0]), limits[1]);
      return Math.abs(c - t) > RANGE_SLACK ? c - t : 0;
    };
    const tightHold = limits[1] - limits[0] <= 10;
    const prevNearSw = switches.some((s) => s.frames[1] < a && a - s.frames[1] <= 11);
    const nextNearSw = switches.some((s) => s.frames[0] > b && s.frames[0] - b <= 11);
    const da = delta(a);
    const db = delta(b);
    const easeIn = a > 0 && da !== 0 && Math.sign(delta(a - 1)) === Math.sign(da) && !(tightHold && prevNearSw)
      ? Math.max(ART_EASE_FRAMES, Math.ceil(Math.abs(da) / ART_EASE_STEP) - 1)
      : 0;
    const easeOut = b + 1 < n && db !== 0 && Math.sign(delta(b + 1)) === Math.sign(db) && !(tightHold && nextNearSw)
      ? Math.max(ART_EASE_FRAMES, Math.ceil(Math.abs(db) / ART_EASE_STEP) - 1)
      : 0;
    for (let i = a; i <= b; i++) {
      const d = delta(i);
      if (d === 0) continue;
      const wIn = i - a < easeIn ? (i - a + 1) / (easeIn + 1) : 1;
      const wOut = b - i < easeOut ? (b - i + 1) / (easeOut + 1) : 1;
      const w = Math.min(wIn, wOut);
      target[i] = wrap(target[i]! + w * d);
    }
  };
  const heldChains = new Set((chainHolds ?? []).map((h) => `${h.set}:${h.chain}`));
  for (const sw of switches) {
    const set = map.alternates.find((a) => a.name === sw.set)!;
    for (const bone of Object.keys(set.turn)) {
      const cn = boneChain.get(bone);
      if (cn !== undefined && heldChains.has(`${sw.set}:${cn}`)) continue;
      clampSpan(set, bone, sw.frames);
    }
  }
  for (const h of chainHolds ?? []) {
    const set = map.alternates.find((a) => a.name === h.set)!;
    for (const bone of Object.keys(set.turn)) {
      if (boneChain.get(bone) === h.chain) clampSpan(set, bone, h.frames);
    }
  }
}
