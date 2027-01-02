import type { AlternateSet, JointMap } from './map.ts';
import { Refusal } from './problems.ts';
import { turnAdjustment } from './switch-turn.ts';
import { heldBySet } from './switch-selection.ts';
import type { Switch } from './switch-types.ts';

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
  const setByName = new Map<string, AlternateSet>();
  for (const a of map.alternates) setByName.set(a.name, a);
  const requireSet = (name: string, kind: string): AlternateSet => {
    const set = setByName.get(name);
    if (set === undefined) {
      throw new Refusal([{ code: 'SWITCH_REPORT', text: `${kind} references unknown alternate set "${name}"` }]);
    }
    return set;
  };
  const clampSpan = (set: AlternateSet, bone: string, [a, b]: [number, number]) => {
    const { delta, apply, n, tightHold } = turnAdjustment(set, bone, targets);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a || b >= n) {
      throw new Refusal([{ code: 'SWITCH_REPORT', text: `set "${set.name}" bone "${bone}" clamp span [${a}, ${b}] outside [0, ${n - 1}]` }]);
    }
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
      apply(i, w * d);
    }
  };
  const heldChains = heldBySet(chainHolds);
  for (const sw of switches) {
    const set = requireSet(sw.set, 'switch');
    for (const bone of Object.keys(set.turn)) {
      const cn = boneChain.get(bone);
      if (cn !== undefined && heldChains.get(sw.set)?.has(cn)) continue;
      clampSpan(set, bone, sw.frames);
    }
  }
  for (const h of chainHolds ?? []) {
    const set = requireSet(h.set, 'chain hold');
    for (const bone of Object.keys(set.turn)) {
      if (boneChain.get(bone) === h.chain) clampSpan(set, bone, h.frames);
    }
  }
}
