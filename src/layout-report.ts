import type { DrawOrderKey } from './draworder.ts';
import { groupName, type LayoutAgainst, type LayoutDepth } from './layoutmap.ts';

/** The group lines' cap, characters (the DRAWORDER lines'). */
const LINE_MAX = 260;

export type LayoutTarget = { limb: string } | { part: string };
export interface LayoutPlacement {
  limb: string;
  parts: string[];
  before?: LayoutTarget;
  after?: LayoutTarget;
  slots: string[];
  target_slots: string[];
}
export interface Layout {
  /** The companion's path, and the SHA-256 of its bytes. */
  path: string;
  sha256: string;
  setup: string[];
  placements: LayoutPlacement[];
}
/** A bound group, resolved: its blocks in the setup order, and the two arrangements. */
export interface LayoutGroup {
  limb: string;
  parts: string[];
  depth: LayoutDepth;
  against: LayoutAgainst;
  /** Where the producer put the group at setup; null when no layout declares a target. */
  setup: 'before' | 'after' | null;
  slots: string[];
  target: string[];
  keyed: boolean;
  /** √(1 − 0.95²) × the forearm's rest length, px; null where it is never read. */
  tie: number | null;
  why?: string;
}

/** One group's readable frames in the chosen order (including held ties), and unread.
 * Missing depth can hold an emitted pelvis order but stays unread, outside front/back runs. */
export interface GroupOrder extends LayoutGroup {
  front: Array<[number, number]>;
  back: Array<[number, number]>;
  frames: { front: number; back: number; unread: number };
  /** Each frame's depth, px (+ toward the camera; rounded to 0.01), null where the segment is not named. */
  depthPx: Array<number | null>;
}

const spanText = (runs: ReadonlyArray<[number, number]>): string => runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');

/** The group lines: one per group, keyed or not, cut to 260 characters (the report's `drawOrder.groups` carries every run). */
export function groupLines(groups: readonly GroupOrder[], keys: readonly DrawOrderKey[], prefix = 'DRAWORDER '): string[] {
  return groups.map((g) => {
    if (!g.keyed && g.target.length === 0) return `${prefix}${g.limb} / ${g.against} by ${g.depth} not keyed: ${g.why}`.slice(0, LINE_MAX);
    const head = `${prefix}${groupName(g)} by ${g.depth} against the ${g.against} ("${g.target.join('", "')}", the group ${g.setup} it at setup; tie ${g.tie === null ? 'none' : `${g.tie} px`})`;
    if (!g.keyed) return `${head} not keyed: ${g.why}`.slice(0, LINE_MAX);
    const tail = `; behind on ${g.frames.back}, unread on ${g.frames.unread}; ${keys.length} key(s) in the timeline`;
    let runs = g.front.length;
    const line = (n: number) => `${head}: in front on ${g.frames.front} of ${g.frames.front + g.frames.back + g.frames.unread} frame(s)${g.front.length === 0 ? '' : ` (${spanText(g.front.slice(0, n))}${n < g.front.length ? `, … +${g.front.length - n} more in the report's drawOrder.groups` : ''})`}${tail}`;
    while (runs > 1 && line(runs).length > LINE_MAX) runs--;
    return line(runs).slice(0, LINE_MAX);
  });
}

/** The report's `drawOrder.groups` and `drawOrder.layout`: each group without its per-frame depth list. */
export function groupsReport(layout: Layout | null, groups: readonly GroupOrder[]): { layout?: { path: string; sha256: string }; groups: Array<Omit<GroupOrder, 'depthPx'>> } {
  return { ...(layout === null ? {} : { layout: { path: layout.path, sha256: layout.sha256 } }), groups: groups.map(({ depthPx: _d, ...g }) => g) };
}
