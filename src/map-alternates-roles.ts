import type { Problems } from './problems.ts';
import type { Chain } from './map-model.ts';
import { namesOf } from './map-alternates-values.ts';

/** Check the set's arm roles together so a conflict names both declarations. */
export function readArmRoles(
  p: Problems, label: string, a: Record<string, unknown>, cs: string[], own: readonly Chain[],
  drawn: Record<string, number>, ownBones: string[], ownList: string,
) {
  let symmetric: boolean | undefined;
  if ('symmetric' in a) {
    if (a.symmetric !== true) {
      p.add('MAP_ALT_SYMMETRIC', `${label} "symmetric" is ${JSON.stringify(a.symmetric)}; it must be true`);
    } else if (own.length !== 2 || !own.every((c) => c.bones.length === 2)) {
      p.add('MAP_ALT_SYMMETRIC', `${label} "symmetric" is true, and its chains are ${ownList}; a symmetric set normalises a pair of two-bone arm chains`);
    } else {
      const missing = ownBones.filter((b) => !(b in drawn));
      if (missing.length > 0) {
        p.add('MAP_ALT_SYMMETRIC', `${label} "symmetric" is true, and "drawn" has no ${missing.map((b) => `"${b}"`).join(', ')}; a symmetric set normalises both chains around their drawn angles`);
      } else symmetric = true;
    }
  }
  let support: string[] | undefined;
  if ('support' in a) {
    const sup = typeof a.support === 'string' && a.support !== '' ? [a.support] : namesOf(a.support);
    if (sup === null || sup.length === 0) {
      p.add('MAP_ALT_SUPPORT', `${label} "support" is ${JSON.stringify(a.support)}; it must name one or more of the set's chains (${cs.join(', ') || 'none'})`);
    } else {
      if (new Set(sup).size !== sup.length) {
        p.add('MAP_ALT_SUPPORT', `${label} "support" names a chain twice: ${sup.join(', ')}`);
      }
      const outside = sup.filter((c) => !cs.includes(c));
      if (outside.length > 0) {
        p.add('MAP_ALT_SUPPORT', `${label} "support" names chain ${outside.map((c) => `"${c}"`).join(', ')}, which is not in the set's chains (${cs.join(', ') || 'none'})`);
      }
      if (a.symmetric === true) {
        p.add('MAP_ALT_SUPPORT', `${label} names both "symmetric" and "support"; a set either normalises both arms symmetrically or anchors a support arm`);
      }
      const supBones = own.filter((c) => sup.includes(c.name)).flatMap((c) => c.bones);
      const missing = supBones.filter((b) => !(b in drawn));
      if (missing.length > 0) {
        p.add('MAP_ALT_SUPPORT', `${label} "support" chain has no "drawn" angle for ${missing.map((b) => `"${b}"`).join(', ')}; a support chain anchors to its drawn angles`);
      }
      support = sup;
    }
  }
  let anchor: string[] | undefined;
  if ('anchor' in a) {
    const anc = typeof a.anchor === 'string' && a.anchor !== '' ? [a.anchor] : namesOf(a.anchor);
    if (anc === null || anc.length === 0) {
      p.add('MAP_ALT_ANCHOR', `${label} "anchor" is ${JSON.stringify(a.anchor)}; it must name one or more of the set's chains (${cs.join(', ') || 'none'})`);
    } else {
      if (new Set(anc).size !== anc.length) {
        p.add('MAP_ALT_ANCHOR', `${label} "anchor" names a chain twice: ${anc.join(', ')}`);
      }
      const outside = anc.filter((c) => !cs.includes(c));
      if (outside.length > 0) {
        p.add('MAP_ALT_ANCHOR', `${label} "anchor" names chain ${outside.map((c) => `"${c}"`).join(', ')}, which is not in the set's chains (${cs.join(', ') || 'none'})`);
      }
      const ancChains = own.filter((c) => anc.includes(c.name));
      const nonTwo = ancChains.filter((c) => c.bones.length !== 2);
      if (nonTwo.length > 0) {
        p.add('MAP_ALT_ANCHOR', `${label} "anchor" chain ${nonTwo.map((c) => `"${c.name}" (${c.bones.length} bone(s))`).join(', ')} is not a two-bone chain; a head-anchored chain solves a two-bone arm`);
      }
      if (a.symmetric === true) {
        p.add('MAP_ALT_ANCHOR', `${label} names both "symmetric" and "anchor"; a set either normalises both arms symmetrically or anchors an arm to the head`);
      }
      const bothSup = anc.filter((c) => support?.includes(c));
      if (bothSup.length > 0) {
        p.add('MAP_ALT_ANCHOR', `${label} names chain ${bothSup.map((c) => `"${c}"`).join(', ')} in both "support" and "anchor"; a chain is anchored one way`);
      }
      const ancBones = ancChains.flatMap((c) => c.bones);
      const missing = ancBones.filter((b) => !(b in drawn));
      if (missing.length > 0) {
        p.add('MAP_ALT_ANCHOR', `${label} "anchor" chain has no "drawn" angle for ${missing.map((b) => `"${b}"`).join(', ')}; a head-anchored chain derives its head-local offset from its drawn angles`);
      }
      anchor = anc;
    }
  }
  return { symmetric, support, anchor };
}
