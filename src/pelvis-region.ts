import type { Plate } from '@rig-c/core/plate';
import type { Body18 } from './joints.ts';
import type { Joint } from './pose.ts';
import { ARM_RADIUS, MIN_SPAN, frameOf, type Pt } from './pelvis-frame.ts';

/** Locate the hip columns and mask visible forearms once for either reading. */
export function pelvisRegion(plate: Plate, joints: Partial<Record<Body18, Joint>>) {
  const pt = (n: Body18): Pt | null => {
    const j = Object.hasOwn(joints, n) ? joints[n] : undefined;
    return j === undefined || j.state === 'missing' || j.at === undefined ? null : [j.at[0], j.at[1]];
  };
  const rHip = pt('r_hip');
  const lHip = pt('l_hip');
  if (rHip === null || lHip === null) return { kind: 'no hips', why: `${rHip === null ? 'r_hip' : 'l_hip'} has no position on the frame; the hips place the reading` };
  const badHip = !Number.isFinite(rHip[0]) || !Number.isFinite(rHip[1]) ? rHip
    : !Number.isFinite(lHip[0]) || !Number.isFinite(lHip[1]) ? lHip : null;
  if (badHip !== null) return { kind: 'no hips', why: `${badHip === rHip ? 'r_hip' : 'l_hip'} is at (${badHip[0]}, ${badHip[1]}); the hips need finite pixel coordinates` };
  const span = Math.hypot(lHip[0] - rHip[0], lHip[1] - rHip[1]);
  const x0 = Math.round(Math.min(rHip[0], lHip[0]));
  const x1 = Math.round(Math.max(rHip[0], lHip[0]));
  if (span < MIN_SPAN || x1 - x0 + 1 < MIN_SPAN) return { kind: 'hips side-on', why: `the hips are ${span.toFixed(1)} px apart (${x1 - x0 + 1} column(s)); a line across them needs ≥ ${MIN_SPAN} (a figure seen side-on)` };
  const c: Pt = [(rHip[0] + lHip[0]) / 2, (rHip[1] + lHip[1]) / 2];
  const arms: Array<[Pt, Pt]> = [];
  for (const [e, w] of [['r_elbow', 'r_wrist'], ['l_elbow', 'l_wrist']] as const) {
    const a = pt(e);
    const b = pt(w);
    if (a !== null && b !== null) arms.push([a, b]);
  }
  const f = frameOf(plate, arms, Math.max(3, ARM_RADIUS * span));
  if (x0 < 0 || x1 >= f.w || c[1] < 0 || c[1] >= f.h) return { kind: 'hips outside the frame', why: `the hips (${c[0].toFixed(1)}, ${c[1].toFixed(1)}) lie outside the ${f.w}×${f.h} frame` };
  const cols = x1 - x0 + 1;
  return { f, c, span, x0, x1, cols, rHip, lHip, pt };
}
