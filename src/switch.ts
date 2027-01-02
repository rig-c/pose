/**
 * Attachment switches: when the pose is in a pose the rig has an alternate set
 * of drawings for, show that set. Pure — no file, no clock, no process.
 *
 * This module owns `selectSwitches`'s per-group selection loop and re-exports
 * the acyclic helpers under `src/switch-*.ts`:
 * - `switch-art.ts`: `artShows` (#355)
 * - `switch-layering.ts`: `slotLayout` and `groupLayering` (#136/#187)
 * - `switch-bridge-gesture.ts`: `bridgeGestureGroup` (#136/#139/#162/#180/#187/#206)
 * - `switch-clamp.ts`: `ART_EASE_FRAMES`, `ART_EASE_STEP`, and `clampArt` (#110)
 */
import type { AlternateSet, JointMap, RigSlots } from './map.ts';
import { PHASE_SIDE } from './map.ts';
import { checkOffsets, frameRuns, switchReadings, switchSpan } from './switch-readings.ts';
import { dropShortFront } from './switch-front.ts';
import type { SwitchOptions, Switches, Switch, SetRuns } from './switch-types.ts';
import { groupLayering } from './switch-layering.ts';
import { filterSwitchSpans } from './switch-spans.ts';
import { switchRows, switchTracks } from './switch-tracks.ts';
import { competing } from './switch-groups.ts';
import { moveBoundaries } from './switch-timing.ts';
import { selectionInputs, selectionSegments } from './switch-selection.ts';
import { artShows } from './switch-art.ts';
import { bridgeGestureGroup } from './switch-bridge-gesture.ts';

export { artShows } from './switch-art.ts';
export { ART_EASE_FRAMES, ART_EASE_STEP, clampArt } from './switch-clamp.ts';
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
export { SWITCH_LEAVE_HYSTERESIS } from './switch-selection.ts';

/**
 * Select the switches, and key them: per frame and per group of competing
 * sets, the nearest within the tolerance; runs shorter than the minimum span
 * dropped; one `attachment` track per slot whose picture changes, back to the
 * slot's setup attachment at each end; one stepped `translate` track per bone
 * a shown set offsets, 0 outside its spans.
 */
export function selectSwitches(map: JointMap, targets: ReadonlyMap<string, readonly number[]>, times: readonly number[], duration: number, slots: RigSlots, opts: SwitchOptions): Switches {
  const n = times.length;
  const { byChain, distances } = switchReadings(map, targets, times, duration, opts.shortInfo);
  const { hyst, supportAt, bound, boundSets, touching } = selectionInputs(map.alternates, n, opts);
  const switches: Switch[] = [];
  const nearestOn = new Map<string, boolean[]>();
  const droppedOn = new Map<string, boolean[]>();
  const art = new Map<string, boolean[]>();
  const turnedOn = new Map<string, boolean[]>();
  for (const a of map.alternates) {
    turnedOn.set(a.name, new Array<boolean>(n).fill(false));
    if (a.phase !== undefined || a.bind !== undefined) continue;
    const allowed = new Array<boolean>(n);
    for (let i = 0; i < n; i++) {
      allowed[i] = artShows(a, targets, i, opts.switchTolerance, opts.shortInfo, map, opts.raisedByHead === true);
    }
    art.set(a.name, allowed);
  }
  const overlay = (group: readonly AlternateSet[], pick: Array<AlternateSet | null>): void => {
    for (const a of touching(group)) {
      const m = bound.get(a.name)!;
      for (let i = 0; i < n; i++) if (m[i]) pick[i] = a;
    }
  };
  const runsOfFlags = (flag: readonly boolean[]) => frameRuns(flag, times, duration);
  const spans = (pick: ReadonlyArray<AlternateSet | null>, moveOpts: SwitchOptions, own = false): void => {
    const { vals, pos } = selectionSegments(pick);
    const moves = moveBoundaries(vals, pos, map, targets, distances, times, duration, moveOpts, art);
    for (let s = 0; s < vals.length; s++) {
      const a = vals[s];
      // rig-c/pose#360: a bound set's cut in a group's pick is not its span; it is pushed once, on its own.
      if (a === null || a === undefined || (a.bind !== undefined && !own)) continue;
      switches.push(switchSpan(a, moves[s - 1], moves[s], times, duration, supportAt, distances.get(a.name)!));
    }
  };
  const groups = competing(map.alternates.filter((a) => a.bind === undefined));
  const layers = new Map<AlternateSet[], ReturnType<typeof groupLayering>>();
  for (const group of groups) {
    // rig-c/pose#286: a group of phase sets shows each exactly on its supporting foot's spans.
    if (group.some((a) => a.phase !== undefined)) {
      const pick = supportAt.map((side) => (side === null ? null : group.find((a) => a.phase !== undefined && PHASE_SIDE[a.phase] === side) ?? null));
      overlay(group, pick);
      spans(pick, { ...opts, switchAt: 'first' });
      continue;
    }
    const layer = groupLayering(group, map, slots);
    layers.set(group, layer);
    const pick: Array<AlternateSet | null> = new Array<AlternateSet | null>(n).fill(null);
    for (let i = 0; i < n; i++) {
      let best: AlternateSet | null = null;
      let bestD = Infinity;
      let bestWindowed = false;
      for (const a of group) {
        if (a.bind !== undefined) continue;
        if (a.frames !== null && !a.frames.some(([f, l]) => i >= f && i <= l)) continue;
        const d = distances.get(a.name)![i]!;
        if (d > opts.switchTolerance) continue;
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
      pick[i] = best;
    }
    for (const a of group) {
      if (a.bind !== undefined) continue;
      nearestOn.set(a.name, pick.map((p) => p === a));
      droppedOn.set(a.name, new Array<boolean>(n).fill(false));
    }
    const spanInputs = { n, times, duration, opts, hyst, distances, byChain, droppedOn };
    filterSwitchSpans(pick, spanInputs);
    if (layer.torsoRank !== null) {
      dropShortFront(pick, layer, spanInputs);
    }
    for (const a of group) {
      if (a.bind !== undefined) continue;
      const dropped = droppedOn.get(a.name)!;
      const turned = turnedOn.get(a.name)!;
      for (let k = 0; k < n; k++) {
        if (pick[k] === a) {
          dropped[k] = false;
          turned[k] = false;
        }
      }
    }
    overlay(group, pick);
    spans(pick, opts);
  }
  for (const b of boundSets) spans(bound.get(b.name)!.map((v) => (v ? b : null)), { ...opts, switchAt: 'first' }, true);
  const runs: SetRuns[] = map.alternates.filter((a) => nearestOn.has(a.name)).map((a) => ({ set: a.name, nearest: runsOfFlags(nearestOn.get(a.name)!), suppressed: runsOfFlags(droppedOn.get(a.name)!), turned: runsOfFlags(turnedOn.get(a.name)!) }));
  const order = new Map(map.alternates.map((a, i) => [a.name, i]));
  switches.sort((x, y) => x.frames[0] - y.frames[0] || order.get(x.set)! - order.get(y.set)!);

  const rows = switchRows(map, slots, switches, n);
  const { shown, markSet, slotSets } = rows;
  const chainHolds: Array<{ set: string; chain: string; frames: [number, number] }> = [];
  const bridgeCtx = { map, targets, times, slots, opts, byChain, distances, hyst, n, shown, markSet, chainHolds };
  for (const [group, layer] of layers) {
    if (!layer.baseInFront) continue;
    bridgeGestureGroup(group, layer, switches, bound, touching, bridgeCtx);
  }
  checkOffsets(switches);
  const { slotTracks, offsetTracks } = switchTracks(rows, switches, slots, times);
  return { switches, runs, slotTracks, offsetTracks, shown, distances, chainHolds, ...(slotSets === undefined ? {} : { slotSets }) };
}
