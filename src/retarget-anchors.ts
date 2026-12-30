import { aimEnds, type JointMap } from './map.ts';

/** What a placed wrist is measured against: the head (#62, the eyes) or the hip (#93, the hips) — two pose joints and the rig's two points. */
export interface Anchor {
  kind: 'head' | 'hip';
  joints: [string, string];
  points: [string, string];
}

/** The hips as `place: "by-hip"` reads them: two pose joints (r_hip, l_hip) and the rig's two hip points. */
export interface Hips {
  joints: [string, string];
  points: [string, string];
}

/**
 * The rig's hip points for `place: "by-hip"` (#93): the two points a chain
 * carrying the hip line (r_hip → l_hip, either way round) names with an "a>b"
 * aim — a pelvis turned by its hip line; else the origins of the first bones of
 * the two chains that start at r_hip and at l_hip — the legs, whose roots are
 * the hip joints; or why the map names neither.
 */
export function hipOf(map: JointMap): Hips | { problem: string } {
  for (const c of map.chains) {
    for (let k = 0; k + 1 < c.joints.length; k++) {
      const a = c.joints[k]!;
      const b = c.joints[k + 1]!;
      if (!((a === 'r_hip' && b === 'l_hip') || (a === 'l_hip' && b === 'r_hip'))) continue;
      const aim = c.aim[k]!;
      if (!aim.includes('>')) continue;
      const [pa, pb] = aimEnds(c.bones[k]!, aim);
      return { joints: [a, b], points: [pa, pb] };
    }
  }
  const from = (j: string, other: string) => map.chains.find((c) => c.joints[0] === j && c.joints[1] !== other);
  const r = from('r_hip', 'l_hip');
  const l = from('l_hip', 'r_hip');
  if (r !== undefined && l !== undefined) return { joints: ['r_hip', 'l_hip'], points: [r.bones[0]!, l.bones[0]!] };
  return { problem: `"place": "by-hip" places a wrist against the hip in hip widths, read on the rig between two hip points: the two a chain carrying the hip line (r_hip → l_hip) names with an "a>b" aim, or else the first bones' origins of the two chains starting at r_hip and l_hip (the legs); the map has neither (${r === undefined && l === undefined ? 'no chain starts at r_hip or l_hip' : `no chain starts at ${r === undefined ? 'r_hip' : 'l_hip'}`})` };
}

/** The head as --raised-by-head reads it: the chain carrying the eye line, its two pose joints and the rig's two eye points. */
interface Head {
  chain: string;
  joints: [string, string];
  points: [string, string];
}

/** The map's head chain (the one carrying r_eye → l_eye, either way round) and its "a>b" aim; or why there is none to read. */
export function headOf(map: JointMap): Head | { problem: string } {
  const lead = '--raised-by-head places a raised arm\'s wrist against the head in eye distances, read on the rig between the two points the head chain\'s "a>b" aim names';
  for (const c of map.chains) {
    for (let k = 0; k + 1 < c.joints.length; k++) {
      const a = c.joints[k]!;
      const b = c.joints[k + 1]!;
      if (!((a === 'r_eye' && b === 'l_eye') || (a === 'l_eye' && b === 'r_eye'))) continue;
      const aim = c.aim[k]!;
      if (!aim.includes('>')) return { problem: `${lead}; chain "${c.name}" carries ${a} → ${b} on bone "${c.bones[k]}", and aims it ${JSON.stringify(aim)}, not "a>b" between the rig's eye points` };
      const [pa, pb] = aimEnds(c.bones[k]!, aim);
      return { chain: c.name, joints: [a, b], points: [pa, pb] };
    }
  }
  return { problem: `${lead}; no chain of the map carries the eye line (joints r_eye → l_eye), so the rig has no eye points to measure` };
}

/** The rig's head bone (the bone carrying `r_eye → l_eye` or `l_eye → r_eye` in the map), or null if no chain carries the eye line. */
export function headBoneOf(map: JointMap): string | null {
  for (const c of map.chains) {
    for (let k = 0; k + 1 < c.joints.length; k++) {
      const a = c.joints[k]!;
      const b = c.joints[k + 1]!;
      if ((a === 'r_eye' && b === 'l_eye') || (a === 'l_eye' && b === 'r_eye')) {
        return c.bones[k] ?? null;
      }
    }
  }
  return null;
}
