import { type Chain } from './map.ts';
import type { Problems } from './problems.ts';
import type { BendEvent, RetargetOptions } from './retarget-types.ts';
import { wrap } from './retarget-angles.ts';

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
