/**
 * Per frame, the forearm's depth: what its segment adds to the
 * wrist over the elbow, sign × rest × √(1 − ratio²) px (#281's
 * `segmentDepth`; + toward the camera). In front of its target where that
 * depth is toward the camera by at least the tie, behind it otherwise, for
 * adjacent chest targets; an unnamed segment holds setup there. At an explicit
 * hip-line target (#434), only nonzero depth at or beyond the signed tie
 * decides front or back; inside the tie or unread holds the previous order.
 * Leading undecided frames use setup, or the final decided order on a loop.
 * An entirely undecided clip retains setup. The tie is the
 * legs' (#281, #336), scaled to what is read: √(1 − 0.95²) × the forearm's
 * rest length, what a forearm inside the flat band can hide. The forearm's
 * own lean is read, not the wrist's depth from the shoulder: the trunk is
 * near the picture plane through the shoulder, and the upper arm's derived
 * sign is a gait's reading, not a measurement (rig-c/pose#358: a sign says
 * which way a segment points, not which part is nearer). A group's block and
 * its target change places in their run; a key is written where the whole
 * order changes, half a frame before the frame it shows on, as the legs'
 * (`keyAtFrame`). The legs' keys are complete statements, and a group's run
 * is kept apart from a keyed leg pair's (else the group is not keyed), so
 * the two merge into one timeline. For an explicit hip-line target, the trunk
 * includes pelvis art (#431): the map's consecutive r_hip/l_hip joints identify
 * its bone, not a slot name. Nonadjacent forearms compose over the legs' total
 * order and are encoded once against setup. No layout means an explicit
 * not-keyed reading, with no target guessed.
 */
import { segmentDepth } from './depth.ts';
import { drawnOf, restLength, type Joints } from './layout-depth.ts';
import type { Resolved } from './layout-offsets.ts';
import { groupName } from './layoutmap.ts';
import type { FrameDepth } from './pose.ts';
import type { Problems } from './problems.ts';

/** √(1 − 0.95²): what a segment inside the flat band can hide, per unit of its rest length (the legs' tie, #281). */
const TIE_PER_LENGTH = Math.sqrt(1 - 0.95 * 0.95);

export function groupDepth(
  r: Resolved, track: readonly Joints[], depth: ReadonlyArray<FrameDepth | undefined>, problems: Problems,
) {
  const rest = restLength(track, depth, r.group.depth);
  const tie = rest === null ? null : Math.round(TIE_PER_LENGTH * rest * 100) / 100;
  if (tie !== null && !Number.isFinite(tie)) {
    problems.add('POSE_DEPTH', `${groupName(r.group)}: ${r.group.depth} rest length ${rest}px gives a tie threshold of ${tie}px; required a finite threshold`);
  }
  const z = track.map((j, i) => {
    const d = depth[i]?.[r.group.depth];
    const len = drawnOf(j, r.group.depth);
    if (d === undefined || len === null) return null;
    const value = Math.round(segmentDepth(d, len) * 100) / 100;
    if (!Number.isFinite(value)) {
      problems.add('POSE_DEPTH', `${groupName(r.group)}, frame ${i}: ${r.group.depth} length ${len}px at ratio ${d.ratio} gives depth ${value}px; required a finite depth`);
    } else if (d.ratio > 0 && !Number.isFinite(len / d.ratio)) {
      // A flat sign bypasses the division in segmentDepth, but the sample still enters the median.
      problems.add('POSE_DEPTH', `${groupName(r.group)}, frame ${i}: ${r.group.depth} length ${len}px at ratio ${d.ratio} gives rest length ${len / d.ratio}px; required a finite sample`);
    }
    return value;
  });
  return { tie, z };
}
