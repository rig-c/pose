import type { Chain } from './map-model.ts';
import { finitePair, missingChain } from './map-alternates-values.ts';

/** The joints a wrist is, for `place: "by-hip"`: a chain whose last joint is one of them carries a wrist. */
export const WRISTS: readonly string[] = ['r_wrist', 'l_wrist'];

/**
 * `place: "by-hip"` (rig-c/pose#93): the set's chains that carry a wrist (their
 * last joint) which its key skeleton puts within one hip width of the mid-hip —
 * |wrist − (r_hip + l_hip) / 2| ≤ |r_hip − l_hip| — and each wrist chain's
 * distance in hip widths; or why the key skeleton cannot be read so.
 */
export function byHipChains(pose: Readonly<Record<string, readonly [number, number]>>, chains: readonly Chain[]): { chains: string[]; distances: Array<{ chain: string; wrist: string; hipWidths: number }> } | { problem: string } {
  const at = (joint: string) => Object.hasOwn(pose, joint) ? pose[joint] : undefined;
  const r = at('r_hip');
  const l = at('l_hip');
  if (r === undefined || l === undefined) return { problem: `its "pose" has no ${[r === undefined ? '"r_hip"' : '', l === undefined ? '"l_hip"' : ''].filter((x) => x !== '').join(' or ')}; "by-hip" reads the hip width and the mid-hip off the key skeleton's two hips, which the map's author supplies` };
  if (!finitePair(r) || !finitePair(l)) return { problem: 'its "pose" needs two finite coordinates for each of r_hip and l_hip' };
  const problem = missingChain(chains);
  if (problem) return { problem };
  const noWrist = chains.filter((c) => WRISTS.includes(c.joints[c.joints.length - 1]!) && at(c.joints[c.joints.length - 1]!) === undefined);
  if (noWrist.length > 0) return { problem: noWrist.map((c) => `its "pose" has no "${c.joints[c.joints.length - 1]}", the wrist of chain "${c.name}"`).join('; ') + '; "by-hip" reads each wrist\'s distance from the mid-hip off the key skeleton' };
  const width = Math.hypot(l[0] - r[0], l[1] - r[1]);
  if (!Number.isFinite(width)) return { problem: `its "pose" has hip width ${width}; r_hip and l_hip must give a finite width` };
  if (!(width > 1e-9)) return { problem: `its "pose" puts r_hip and l_hip at the same point; a hip width of 0 is no unit` };
  const mid: [number, number] = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
  if (!finitePair(mid)) return { problem: `its "pose" has mid-hip [${mid}]; r_hip and l_hip must give a finite midpoint` };
  const distances: Array<{ chain: string; wrist: string; hipWidths: number }> = [];
  for (const c of chains) {
    const wrist = c.joints[c.joints.length - 1]!;
    if (!WRISTS.includes(wrist)) continue;
    const w = at(wrist);
    if (!finitePair(w)) return { problem: `its "pose" needs two finite coordinates for ${wrist} of chain "${c.name}"` };
    const hipWidths = Math.hypot(w[0] - mid[0], w[1] - mid[1]) / width;
    if (!Number.isFinite(hipWidths)) return { problem: `its "pose" puts ${wrist} of chain "${c.name}" at ${hipWidths} hip widths; a finite distance is required` };
    distances.push({ chain: c.name, wrist, hipWidths });
  }
  if (distances.length === 0) return { problem: `none of its chains (${chains.map((c) => c.name).join(', ')}) ends at a wrist (${WRISTS.join(', ')}); "by-hip" places a wrist` };
  const near = distances.filter((d) => d.hipWidths <= 1);
  if (near.length === 0) return { problem: `its "pose" puts no wrist within one hip width of the mid-hip (${distances.map((d) => `chain "${d.chain}" ${d.wrist} ${d.hipWidths.toFixed(2)} hip widths`).join(', ')}); "by-hip" places a hand that meets the body` };
  return { chains: near.map((d) => d.chain), distances };
}
