import type { Rest } from './map.ts';
import type { ScaleBand, ScaleFit } from './retarget.ts';

/**
 * The SCALE reading's remedy lines (rig-c/pose#240): the scale segment's median
 * against its 95th percentile, the legs' and hips' bands beside the factor (and
 * the line naming a factor outside both), and the hip's travel, pose beside rig.
 */
export function scaleFitLines(factor: number, f: ScaleFit): string[] {
  const out: string[] = [];
  const sg = f.segment;
  const band = (b: ScaleBand) => `${b.lo.toFixed(5)}–${b.hi.toFixed(5)}`;
  const within = (w: boolean) => (w ? 'within' : 'outside');
  const leg = f.leg === null ? 'leg not read (needs both legs)' : `leg ${band(f.leg.band)} (${within(f.leg.within)})`;
  const hip = f.hip === null ? 'hip not read (needs both legs and both hips)' : `hip ${band(f.hip.band)} (${within(f.hip.within)})`;
  out.push(`bands, rig ÷ picture at its 95th percentile – median: ${leg}, ${hip}; scale.factor ${factor.toFixed(5)} (within: rig ÷ factor inside the picture's lengths ± 1 px)`);
  if (f.outside === true) {
    out.push(`outside both bands: scale.factor ${factor.toFixed(5)} sizes the figure as neither its legs nor its hips do — "translate" "scale" ${sg.joints[0]} → ${sg.joints[1]} is proportioned unlike the rig; a pair on the legs or hips reads inside a band`);
  }
  const t = f.travel;
  const per = (v: { legs: [number, number] | null; hips: [number, number] | null }, k: 0 | 1) => `${v.legs === null ? '' : ` = ${v.legs[k].toFixed(3)} legs`}${v.hips === null ? '' : ` = ${v.hips[k].toFixed(3)} hips`}`;
  out.push(`hip travel (${t.joint} → bone "${t.bone}"), range: pose x ${t.pose.x.toFixed(2)}px${per(t.pose, 0)}, y ${t.pose.y.toFixed(2)}px${per(t.pose, 1)}; rig x ${t.rig.x.toFixed(2)}${per(t.rig, 0)}, y ${t.rig.y.toFixed(2)}${per(t.rig, 1)}`);
  return out;
}

/**
 * The SHEAR line's remedy clause (rig-c/pose#240): where the shear comes from
 * and the rig spec's `inherit` setting that removes it. Nothing on a shear that
 * prints as 0.00°, the line's own precision.
 */
export function shearRemedy(x: { bone: string; shear: number }, rest: Rest, measured: ReadonlyArray<{ bone: string }>): string {
  if (!Number.isFinite(x.shear)) return '';
  if (x.shear.toFixed(2) === '0.00') return '';
  const b = rest.get(x.bone);
  if (b === undefined) return '';
  const inherit = b.inherit ?? 'normal';
  const parent = b.parent;
  const carried = parent !== null && measured.some((m) => m.bone === parent);
  if (inherit === 'normal' && carried) {
    return `; it inherits "normal" from scaled "${parent}" — "inherit": "noScale" on bone "${x.bone}" in the rig spec unshears its art and still turns it with "${parent}" ("onlyTranslation" also stops the turn)`;
  }
  if (inherit !== 'normal') return `; bone "${x.bone}" inherits "${inherit}", so the shear is not carried from "${parent ?? 'its parent'}"`;
  return `; its parent ${parent === null ? 'is none' : `"${parent}" is not scaled`}, so the shear is not carried from above`;
}
