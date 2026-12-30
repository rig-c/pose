import { depthScaleLine } from './depthscale.ts';
import type { JointMap } from './map.ts';
import { bendGroupLine, bendGroups, bendLine, endOnLine, flipLine, holdLine, pelvisLine, rangeLine, reachCostLine, reachOriginLine, reachOriginWarn, shortLine, turnLine, type Retarget } from './retarget.ts';
import { artRangeLine, phaseLines, raisedLine, RAISED_WITHIN, reachLine, switchBindLines, switchLine, switchMinLines, switchTurnLines } from './switch.ts';
import { legScaleLine, legScaleNoClamp, supportScaleLine } from './run-feet.ts';
import type { RunInputs } from './run-inputs.ts';
import type { RetargetArgs } from './run-types.ts';

export function describeRetarget(inputs: RunInputs, r: Retarget, output: RetargetArgs['output'], say: (line: string) => void) {
  const { a, map, seq, depthScale } = inputs;
  for (const h of r.holds) say(`  HOLD   ${holdLine(h, r.times)}`);
  for (const s of r.short) say(`  ${s.across === true ? 'HOLD  ' : 'SHORT '} ${shortLine(s, r.times, a.short)}`);
  if (a.short !== 'off') {
    for (const e of r.endOn) say(`  END-ON ${endOnLine(e, r.times, a.short)}`);
  }
  if (a.flip !== 'off') for (const fl of r.flips) say(`  FLIP   ${flipLine(fl, r.times, a.flip)}`);
  if (output === 'verbose') for (const e of r.bends) say(`  BEND   ${bendLine(e)} — clamped straight`);
  else for (const g of bendGroups(r.bends)) say(`  BEND   ${bendGroupLine(g, 'clamp')}`);
  for (const e of r.turns) say(`  TURN   ${turnLine(e, r.times)}`);
  for (const u of r.turnsUnread) say(`  TURN   line "${u.line}" (${u.joints[0]} → ${u.joints[1]}) not measured: ${u.why}`);
  if (map.alternates.length > 0) {
    if (r.switches.length === 0) say(`  SWITCH none — no set within ${a.switchTolerance}° of the pose for ${a.switchMin}s`);
    for (const s of r.switches) say(`  SWITCH ${switchLine(s, r.times)}`);
    // #279: only for a set the minimum span held back, so a run where nothing was suppressed prints what it always has.
    for (const l of switchMinLines(r.switchRuns, a.switchMin)) say(`  SWITCH-MIN ${l}`);
    // #355: only for a set whose art turn kept it off some frames.
    for (const l of switchTurnLines(r.switchRuns, a.switchTolerance)) say(`  SWITCH-TURN ${l}`);
    // #360: only for a set with a `bind`.
    for (const l of switchBindLines(map, r.switchBinds, r.switches)) say(`  SWITCH-BIND ${l}`);
    for (const l of windowLines(map, r.switches, r.distances, r.times, a.switchTolerance)) say(`  FRAMES ${l}`);
    for (const l of phaseLines(map, r.switches)) say(`  PHASE  ${l}`);
  }
  for (const e of r.range) say(`  RANGE  ${rangeLine(e, r.times)}`);
  if (a.raisedByHead === true && r.raised.length === 0) say(`  RAISED none — no set drawing an arm within ${RAISED_WITHIN}° of straight up showed; no key moved`);
  for (const e of r.raised) say(`  RAISED ${raisedLine(e, r.times)}`);
  for (const e of r.raised) if (e.short.length > 0) say(`  REACH  ${reachLine(e, r.times)}`);
  if (map.alternates.some((x) => x.place !== undefined && x.place !== null) && r.byHip.length === 0) say(`  BY-HIP none — no set with "place": "by-hip" showed; no key moved`);
  for (const e of r.byHip) say(`  BY-HIP ${raisedLine(e, r.times)}`);
  for (const e of r.byHip) if (e.short.length > 0) say(`  REACH  ${reachLine(e, r.times)}`);
  for (const e of r.reach) say(`  REACH  ${reachCostLine(e, r.times)}`);
  // rig-c/pose#282: each reach chain's origin against its source joint; a map without one prints none.
  for (const e of r.reachOrigin) {
    say(`  REACH-ORIGIN ${reachOriginLine(e, r.times)}`);
    if (e.warn) say(`  WARN   ${reachOriginWarn(e)}`);
  }
  for (const e of r.artRange) say(`  ART-RANGE ${artRangeLine(e, r.times)}`);
  // #287: a range that clamps no frame says so once, on the last segment's line (the line count stays one per segment).
  if (depthScale !== null) for (const row of depthScale) say(`  DEPTH-SCALE ${depthScaleLine(row)}`);
  const noClamp = legScaleNoClamp(r.legScale);
  r.legScale.forEach((l, k) => say(`  LEG-SCALE ${legScaleLine(l, r.times, r.feet?.legLength ?? null, r.rigLeg)}${k === r.legScale.length - 1 && noClamp !== null ? `; ${noClamp}` : ''}`));
  for (const l of r.legScale) for (const s of l.support ?? []) say(`  LEG-SCALE ${supportScaleLine(l, s, r.times)}`);
  if (r.pelvis !== null) say(`  ${pelvisLine(r.pelvis, seq.frames.length)}`);
}

/**
 * For each set with `frames` windows: every stretch of a window the set did not
 * show on, and why — the pose there was past the tolerance (with the largest
 * distance), or within it but the run was dropped (shorter than --switch-min, or
 * taken by another set's span). A window never forces a set; this says so.
 */
function windowLines(map: JointMap, switches: ReadonlyArray<{ set: string; frames: [number, number] }>, distances: ReadonlyMap<string, readonly number[]>, times: readonly number[], tolerance: number): string[] {
  const out: string[] = [];
  for (const set of map.alternates) {
    if (set.frames === null) continue;
    const shown = new Set<number>();
    for (const sw of switches) if (sw.set === set.name) for (let i = sw.frames[0]; i <= sw.frames[1]; i++) shown.add(i);
    const d = distances.get(set.name)!;
    for (const [first, last] of set.frames) {
      const lastIn = Math.min(last, times.length - 1);
      const parts: string[] = [];
      for (let i = first; i <= lastIn;) {
        if (shown.has(i)) { i++; continue; }
        let j = i;
        while (j + 1 <= lastIn && !shown.has(j + 1)) j++;
        const ds = d.slice(i, j + 1);
        const worst = Math.max(...ds);
        const over = ds.filter((x) => x > tolerance).length;
        const span = i === j ? `frame ${i}` : `frames ${i}–${j}`;
        parts.push(over === ds.length ? `${span} outside the tolerance (up to ${worst.toFixed(1)}° > ${tolerance}°)` : over === 0 ? `${span} within the tolerance but not shown (a run shorter than --switch-min, or another set's span)` : `${span} partly outside the tolerance (up to ${worst.toFixed(1)}°)`);
        i = j + 1;
      }
      const head = `set "${set.name}" window ${first}–${last}`;
      out.push(parts.length === 0 ? `${head}: shown on every frame` : `${head}: ${parts.join('; ')} — a window restricts a set, it never forces one`);
    }
  }
  return out;
}
