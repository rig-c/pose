import type { JointMap, AlternateSet } from './map.ts';
import type { ShortSwitchInfo } from './switch-types.ts';
import { pictureAngle, wrap } from './switch-angles.ts';

export const SHORT_SWITCH_WEIGHT = 0.5;

/** Per set and chain, its distance to the pose on every frame: the largest segment difference over that chain (with foreshortened `SHORT` segments weighted by `SHORT_SWITCH_WEIGHT`, #180). */
export function chainDistances(map: JointMap, targets: ReadonlyMap<string, readonly number[]>, n: number, shortInfo?: ShortSwitchInfo): Map<string, Map<string, number[]>> {
  const out = new Map<string, Map<string, number[]>>();
  const wShort = shortInfo?.weight ?? SHORT_SWITCH_WEIGHT;
  for (const a of map.alternates) {
    const byChain = new Map<string, number[]>();
    for (const cn of a.chains) {
      const c = map.chains.find((x) => x.name === cn)!;
      const foldedKey = c.joints.length >= 3 && (() => {
        const j0 = a.pose[c.joints[0]!];
        const j1 = a.pose[c.joints[1]!];
        const j2 = a.pose[c.joints[c.joints.length - 1]!];
        return j0 !== undefined && j1 !== undefined && j2 !== undefined && Math.hypot(j2[0] - j0[0], j2[1] - j0[1]) <= Math.hypot(j1[0] - j0[0], j1[1] - j0[1]);
      })();
      const segs = c.bones.map((b, k) => {
        const frac = shortInfo?.fractions.get(b);
        const hasShort = frac !== undefined && frac.some((f) => f < shortInfo!.cutoff);
        return {
          asked: targets.get(b)!,
          key: pictureAngle(a.pose[c.joints[k]!]!, a.pose[c.joints[k + 1]!]!),
          frac,
          alwaysShort: foldedKey && hasShort,
        };
      });
      const d: number[] = [];
      for (let i = 0; i < n; i++) {
        d.push(
          Math.max(
            ...segs.map((s) => {
              const isShort = s.alwaysShort || (s.frac !== undefined && s.frac[i]! < shortInfo!.cutoff);
              return (isShort ? wShort : 1) * Math.abs(wrap(s.asked[i]! - s.key));
            }),
          ),
        );
      }
      byChain.set(cn, d);
    }
    out.set(a.name, byChain);
  }
  return out;
}

/** Per set, its distance to the pose on every frame: the largest segment difference over its chains. */
export function setDistances(map: JointMap, targets: ReadonlyMap<string, readonly number[]>, n: number, shortInfo?: ShortSwitchInfo): Map<string, number[]> {
  const byChain = chainDistances(map, targets, n, shortInfo);
  const out = new Map<string, number[]>();
  for (const a of map.alternates) {
    const cs = a.chains.map((cn) => byChain.get(a.name)!.get(cn)!);
    const d: number[] = [];
    for (let i = 0; i < n; i++) d.push(Math.max(...cs.map((c) => c[i]!)));
    out.set(a.name, d);
  }
  return out;
}

/** rig-c/pose#355: degrees within which a set's key and drawn angle, or its art turn, read as on the tolerance (pixel keys against drawn numbers). */
export const TURN_EPS = 1e-6;

/**
 * rig-c/pose#355 scope: whether the set shows bone b by its drawing unaided — the bone has no `turn`, and the set is not
 * re-solved after selection (no `place`, `support` or `anchor`, and not an arm set under --raised-by-head). Elsewhere the
 * art is re-aimed on purpose, and a key apart from the drawing is the contract.
 */
export function unaided(a: AlternateSet, b: string, map: JointMap, raisedByHead: boolean): boolean {
  if (Object.hasOwn(a.turn, b) && a.turn[b] !== undefined) return false;
  if ((a.place ?? null) !== null || a.support !== undefined || a.anchor !== undefined) return false;
  if (raisedByHead && a.chains.some((cn) => map.chains.find((c) => c.name === cn)?.joints[0]?.endsWith('_shoulder') === true)) return false;
  return true;
}

/**
 * rig-c/pose#355: what the retarget refuses about the map's angle sets (no `phase`) against the tolerance, one text each:
 * a bone whose key skeleton's direction and `drawn` angle disagree by more than it. The set is chosen by the key and shown
 * at the drawn angle, so such a key chooses a drawing for a pose the drawing is not of.
 */
export function keyDrawnProblems(map: JointMap, tolerance: number, raisedByHead = false): string[] {
  const out: string[] = [];
  const sg1 = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}°`;
  for (const a of map.alternates) {
    // rig-c/pose#360: a bound set is not chosen by its key; its drawing is its own.
    if (a.phase !== undefined || a.bind !== undefined) continue;
    for (const cn of a.chains) {
      const c = map.chains.find((x) => x.name === cn)!;
      c.bones.forEach((b, k) => {
        const drawn = Object.hasOwn(a.drawn, b) ? a.drawn[b] : undefined;
        const p0 = a.pose[c.joints[k]!];
        const p1 = a.pose[c.joints[k + 1]!];
        if (drawn === undefined || p0 === undefined || p1 === undefined || !unaided(a, b, map, raisedByHead)) return;
        const key = pictureAngle(p0, p1);
        const d = Math.abs(wrap(key - drawn));
        if (d > tolerance + TURN_EPS) out.push(`set "${a.name}" bone "${b}": its key skeleton ${c.joints[k]} → ${c.joints[k + 1]} points at ${sg1(key)} and its "drawn" angle is ${sg1(drawn)}, ${d.toFixed(2)}° apart, more than --switch-tolerance ${tolerance}°; the set is chosen by its key and shown at its drawn angle, so it would show this drawing turned that far from its pose — make the key skeleton the drawing's, or correct "drawn"`);
      });
    }
  }
  return out;
}
