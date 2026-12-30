import type { AlternateSet, Phase, JointMap } from './map.ts';
import { PHASE_SIDE } from './map.ts';

/** What a set switches: its slots shown or hidden, and the bones it offsets — each a value that has one track. */
export function touches(a: AlternateSet): string[] {
  return [...Object.keys(a.slots), ...a.hides].map((s) => `slot:${s}`).concat(Object.keys(a.offsets).map((b) => `bone:${b}`));
}

/**
 * rig-c/pose#286: what the retarget refuses about the map's phase sets, one text each. A group of competing sets (a
 * common slot or offset bone, transitively) that holds a phase set must hold only phase sets, and at most one of each
 * side: the hand-over decides which of them shows, and nothing would decide between two of one side, or between a phase
 * set and an angle set over the frames they share.
 */
export function phaseGroupProblems(sets: readonly AlternateSet[]): string[] {
  const out: string[] = [];
  // rig-c/pose#360: the groups are formed without the bound sets, as the selection forms them.
  for (const group of competing(sets.filter((a) => a.bind === undefined))) {
    const phased = group.filter((a) => a.phase !== undefined);
    if (phased.length === 0) continue;
    // rig-c/pose#360: a bound set takes its frames outright, over a phase set too; it is no angle set to decide against.
    const angle = group.filter((a) => a.phase === undefined && a.bind === undefined);
    const named = (xs: readonly AlternateSet[]) => xs.map((a) => `"${a.name}"`).join(', ');
    if (angle.length > 0) out.push(`set(s) ${named(phased)} declare "phase" and compete with set(s) ${named(angle)}, which declare none (they switch a common slot or offset bone); a phase set shows on its supporting foot's spans and an angle set on its distance, and nothing decides between them — give every set of the group a "phase", or none`);
    for (const step of Object.keys(PHASE_SIDE) as Phase[]) {
      const same = phased.filter((a) => a.phase === step);
      if (same.length > 1) out.push(`set(s) ${named(same)} all declare "phase": "${step}" and compete (they switch a common slot or offset bone); one drawing shows per support span — keep one "${step}" set per group`);
    }
  }
  return out;
}

/** Groups of sets that switch a common slot or offset a common bone, transitively; each in map order. */
export function competing(sets: readonly AlternateSet[]): AlternateSet[][] {
  const parent = sets.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const owner = new Map<string, number>();
  sets.forEach((a, i) => {
    for (const s of touches(a)) {
      const j = owner.get(s);
      if (j === undefined) owner.set(s, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, AlternateSet[]>();
  sets.forEach((a, i) => {
    const g = find(i);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(a);
  });
  return [...groups.values()];
}

export function keyHandOffset(a: AlternateSet, map: JointMap, cn: string): [number, number] | null {
  const c = map.chains.find((x) => x.name === cn);
  if (c === undefined || c.joints.length < 2) return null;
  const sh = a.pose[c.joints[0]!];
  const wr = a.pose[c.joints[c.joints.length - 1]!];
  if (sh === undefined || wr === undefined) return null;
  const rs = a.pose.r_shoulder;
  const ls = a.pose.l_shoulder;
  const scale = rs !== undefined && ls !== undefined
    ? Math.hypot(ls[0] - rs[0], ls[1] - rs[1])
    : c.joints.slice(0, -1).reduce((s, j, k) => {
        const p0 = a.pose[j];
        const p1 = a.pose[c.joints[k + 1]!];
        return p0 !== undefined && p1 !== undefined ? s + Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) : s;
      }, 0);
  return scale > 1e-6 ? [(wr[0] - sh[0]) / scale, (wr[1] - sh[1]) / scale] : null;
}
