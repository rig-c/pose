/**
 * Draw order from depth (rig-c/pose#304): `retarget --draw-order depth` keys
 * rig-c's `drawOrder` timeline from the limbs' derived depth (`layers`, #281),
 * so the limb that reads farther from the camera is drawn behind the nearer one
 * on that frame.
 *
 * - **The format.** rig-c's motion spec carries one `drawOrder` timeline per
 *   animation, beside `tracks`: keys of `{ t, offsets? }`, each offset
 *   `{ slot, offset }` = how many places later than its SETUP index the slot is
 *   drawn, every key a complete statement against the setup order, and a key
 *   with no `offsets` the setup order again. Keys are stepped.
 * - **The pairs.** The legs (`r_leg`, `l_leg`); each forearm against the trunk
 *   is keyed from the rig's limb layout (`layout.ts`, rig-c/pose#346). A limb
 *   is the map's chains naming its middle or end joint (knee, ankle), their
 *   bones and every bone under them no other chain maps;
 *   its slots are the slots on those bones, and an alternate set's slot on none
 *   of them goes with the limb whose chain the set depicts, when it depicts one
 *   of the two (a set keeps its own switch and takes the order of the limb it
 *   replaces). A pair's slots are partitioned into maximal contiguous runs of
 *   the setup order (rig-c/pose#424): when every contiguous run carries slots of
 *   both limbs, each run is swapped in place without touching any non-pair slot
 *   drawn between runs. When a contiguous run carries only one limb's slots, a
 *   swap would cross the non-pair slots between the runs — that is changing the
 *   setup order, not keying the pair — so the pair is not keyed and the line
 *   counts the slots between them first, then names them as far as the line's
 *   cap allows (#324; the report's `why` and `between` carry every one).
 * - **The gap (#324).** Per pair, keyed or not, the leg depth gap |depth a −
 *   depth b| over the frames both limbs read — its median and max, in px and as
 *   a fraction of the leg (upper + lower rest length of the limb the tie is read
 *   from) — against the tie, and the frames that passed it: the `DRAWGAP` line
 *   and the report's `drawOrder.gaps`.
 * - **The rule.** On each frame the limb whose depth is the lower (farther from
 *   the camera) is drawn behind: in each contiguous run of the pair, its slots
 *   first in their setup order, then the other's — when the two depths differ by
 *   at least #281's tie: the depth a limb can hold while both its segments read
 *   flat, √(1 − 0.95²) × (upper + lower ÷ 2) of its rest lengths, the smaller
 *   limb's of the two (a flat segment carries no depth, so closer than that the
 *   band cannot tell them). A frame inside the tie, or where either limb is not
 *   ordered, holds the order before; before the first decided frame, the setup
 *   order — or, on a looped sequence, the order the clip ends in, held across
 *   the seam. A key is written where the order changes, and none while it is the
 *   setup order from the start. Its time is half a frame before the frame it
 *   shows on (0 on frame 0), the rule the switches' attachment keys follow
 *   (`keyAtFrame` in `switch.ts`): a key exactly on a frame time is a tie the
 *   render breaks a frame late about half the time (rig-c/pose#325).
 * - **By the joint the gait names** (rig-c/pose#336, rig-c/pose#424, the owner's
 *   two statements). On a sequence cleaned with `--depth walk` the pair is
 *   ordered by each leg's ankle depth under the walk rule (#424): when a leg's
 *   shin folds back (`dl.sign !== 0`), both segments fold in the shin's sense
 *   (`dl.sign × (|thigh| + |shin|)`), and when the thigh sits inside the flat
 *   band (`du.sign === 0`) while the whole leg's foreshortening ratio is under
 *   `WALK_FLAT_THIGH_LEG_RATIO` (`0.94`), the thigh's geometric tilt folds in
 *   the shin's sense as well (0 when the shin reads flat) — in a walk the lifted
 *   foot is behind the supporting leg; with `--depth run` by the knee depth (the
 *   thigh's: its middle) — in a run the lifted leg is in front, its knee
 *   protruding. The limb mean cannot say either: a lifted leg's thigh forward
 *   and shin back cancel in it, and a walk's flat thigh leaves it at most half a
 *   shin (35 px on the fixtures), under the limb tie. The tie is scaled to the
 *   joint, what a flat chain can hold there: √(1 − 0.95²) × thigh at the knee,
 *   × (thigh + shin) at the ankle, the smaller leg's. Measured depth names no
 *   gait and keeps the limb mean and its tie (#304).
 *
 * Pure: no clock, no randomness, no disk.
 */
import { limbJointDepths, type FrameLayers, type Limb } from './depth.ts';
import type { JointMap, Rest, RigSets } from './map.ts';
import { resolvePair, type LegJoint, type DrawOrderOffset, type DrawOrderKey } from './draworder-pair.ts';
import { tieOf, walkAnkleDepth, type Joints } from './draworder-depth.ts';
import { gapOf, type DrawOrderReading, type DrawOrderSpan } from './draworder-report.ts';
import type { DepthGait, FrameDepth } from './pose.ts';
import { roundMeasurement } from './measurement-math.ts';
import { keyAtFrame } from './switch.ts';

export type { LegJoint, DrawOrderOffset, DrawOrderKey, DrawOrderPair } from './draworder-pair.ts';
export { TIE_PER_LENGTH, WALK_FLAT_THIGH_LEG_RATIO, walkAnkleDepth } from './draworder-depth.ts';
export type { DrawOrderGap, DrawOrderSpan, DrawOrderReading } from './draworder-report.ts';
export { DRAW_ORDER_LINE_MAX, drawOrderLines, drawGapLines } from './draworder-report.ts';

/** The limb pairs `--draw-order depth` keys. */
export const DRAW_ORDER_PAIRS: ReadonlyArray<readonly [Limb, Limb]> = [['r_leg', 'l_leg']];
/** The joint a gait's legs are ordered by (rig-c/pose#336): a walk's lifted foot is behind, a run's lifted knee in front. */
export const ORDER_JOINT: Record<DepthGait, LegJoint> = { walk: 'ankle', run: 'knee' };

/**
 * The draw-order keys from the frames' layers. `track` and `depth` are the sequence's
 * joints and depth per frame (the rest lengths the tie reads); `order` is the rig's
 * setup draw order (the compiled model's slots); `times` the frames' times. `gait` is
 * the gait clean recorded for its derived depth: a walk orders by the ankle, a run by
 * the knee (#336); none (measured depth) by the limb mean (#304).
 */
export function drawOrderFromDepth(layers: readonly FrameLayers[], track: readonly Joints[], depth: ReadonlyArray<FrameDepth | undefined>, times: readonly number[], map: JointMap, rest: Rest, order: ReadonlyArray<{ name: string; bone: string }>, sets?: RigSets, loop = false, gait: DepthGait | null = null): DrawOrderReading {
  const by = gait === null ? undefined : ORDER_JOINT[gait];
  const resolved = DRAW_ORDER_PAIRS.map((p) => resolvePair(p, map, rest, order, sets));
  const legs = resolved.map((r) => {
    const t = tieOf(track, depth, r.pair.limbs, by);
    r.pair.tie = t.tie;
    if (by !== undefined) r.pair.by = by;
    return t.leg;
  });
  // #336: per frame, each limb's depth at the gait's joint (rounded as the layers are); without a gait, the layers' limb means.
  const zs: ReadonlyArray<Partial<Record<Limb, number>>> =
    by === undefined
      ? layers.map((l) => l.depth)
      : track.map((j, i) => {
          const z: Partial<Record<Limb, number>> = {};
          for (const limb of new Set(DRAW_ORDER_PAIRS.flat())) {
            const v =
              depth[i] === undefined
                ? null
                : by === 'knee'
                  ? (limbJointDepths(j, depth[i]!, limb)?.mid ?? null)
                  : walkAnkleDepth(j, depth[i]!, limb);
            if (v !== null && Number.isFinite(v)) z[limb] = roundMeasurement(v, 2);
          }
          return z;
        });
  const names = order.map((s) => s.name);
  // Per pair, per frame: who is behind ('a' | 'b'), or null for the setup order before any decision.
  const states = resolved.map((r) => {
    const tie = r.pair.tie ?? 0;
    const pass = (start: 'a' | 'b' | null): Array<'a' | 'b' | null> => {
      let state = start;
      return zs.map((z) => {
        if (!r.pair.keyed) return null;
        const za = z[r.pair.limbs[0]];
        const zb = z[r.pair.limbs[1]];
        if (za !== undefined && zb !== undefined && Number.isFinite(za - zb) && za !== zb && Math.abs(za - zb) >= tie) state = za < zb ? 'a' : 'b';
        return state;
      });
    };
    const first = pass(null);
    // A loop's first frames continue its last: a tie at the start holds the order the clip ends in.
    return loop && first.length > 0 ? pass(first[first.length - 1]!) : first;
  });
  const offsetsAt = (f: number): DrawOrderOffset[] =>
    resolved
      .flatMap((r, k) => {
        const s = states[k]![f];
        return s === null || s === undefined ? [] : s === 'a' ? r.aBehind : r.bBehind;
      })
      .sort((x, y) => names.indexOf(x.slot) - names.indexOf(y.slot));
  const keys: DrawOrderReading['keys'] = [];
  let last = '[]';
  for (let f = 0; f < zs.length; f++) {
    const offs = offsetsAt(f);
    const text = JSON.stringify(offs);
    if (text === last) continue;
    last = text;
    // Half a frame before the frame it shows on, as the switches' keys (`keyAtFrame`, rig-c/pose#325).
    const t = keyAtFrame(times, f);
    keys.push(offs.length === 0 ? { frame: f, t } : { frame: f, t, offsets: offs });
  }
  const spans: DrawOrderSpan[] = [];
  resolved.forEach((r, k) => {
    const st = states[k]!;
    st.forEach((s, f) => {
      if (s === null) return;
      if (f > 0 && st[f - 1] === s) spans[spans.length - 1]!.frames[1] = f;
      else spans.push({ behind: s === 'a' ? r.pair.a : r.pair.b, front: s === 'a' ? r.pair.b : r.pair.a, frames: [f, f], keyed: (s === 'a' ? r.aBehind : r.bBehind).length > 0 });
    });
  });
  return { pairs: resolved.map((r) => r.pair), keys, spans, gaps: resolved.map((r, k) => gapOf(r.pair, zs, legs[k]!)) };
}

/** The animation's `drawOrder` value: the keys without their frames. */
export const drawOrderKeys = (d: DrawOrderReading): DrawOrderKey[] => d.keys.map(({ frame: _frame, ...k }) => k);
