import { type RawBone } from '@rig-c/core/core';
import { type Body18 } from './joints.ts';
import { aimEnds, pointAt, type JointMap } from './map.ts';
import type { Retarget } from './retarget.ts';
import { type BounceSpan, detrend, bounceMetric } from './verify-stats.ts';

export function measureBounce(
  posed: Array<Map<string, RawBone>>,
  lengths: ReadonlyMap<string, number>,
  map: JointMap,
  r: Retarget,
  rigShoulder: string | null,
  at: (i: number, j: Body18) => [number, number] | null,
): BounceSpan[] {
  if (map.translate === null || r.origin === null || r.scale === null) return [];
  const s = r.scale.factor;
  const bounce: BounceSpan[] = [];
  if (r.planted && r.feet !== null && r.feet.supports.length > 0) {
    const scaleNeckIdx = map.translate.scale.pose.indexOf('neck');
    const neckChain = map.chains.find((c) => c.joints.includes('neck'));
    const neckJointIdx = neckChain === undefined ? -1 : neckChain.joints.indexOf('neck');
    const rigNeck = posed[0]?.has('neck')
      ? 'neck'
      : scaleNeckIdx >= 0
        ? map.translate.scale.rig[scaleNeckIdx]!
        : neckChain !== undefined && neckJointIdx > 0
          ? (neckChain.aim[neckJointIdx - 1] === 'x' ? `${neckChain.bones[neckJointIdx - 1]}:tip` : neckChain.aim[neckJointIdx - 1]!)
          : rigShoulder;
    const headChain = map.chains.find((c) => c.joints.includes('r_eye') && c.joints.includes('l_eye'));
    const rigNeckY = (b: Map<string, RawBone>): number | null => (rigNeck === null ? null : (pointAt(b, lengths, rigNeck)?.[1] ?? null));
    const rigEyesY = (b: Map<string, RawBone>): number | null => {
      if (headChain !== undefined) {
        const k = headChain.joints.findIndex((j, idx) => idx + 1 < headChain.joints.length && ((j === 'r_eye' && headChain.joints[idx + 1] === 'l_eye') || (j === 'l_eye' && headChain.joints[idx + 1] === 'r_eye')));
        if (k >= 0) {
          const ha = headChain.aim[k]!;
          const hb = headChain.bones[k]!;
          if (ha.includes('>')) {
            const [pa, pb] = aimEnds(hb, ha);
            const ya = pointAt(b, lengths, pa);
            const yb = pointAt(b, lengths, pb);
            if (ya !== null && yb !== null) return (ya[1] + yb[1]) / 2;
          }
          const p = pointAt(b, lengths, ha === 'x' ? hb : ha);
          if (p !== null) return p[1];
        }
      }
      if (b.has('eye_r') && b.has('eye_l')) return (b.get('eye_r')!.worldY + b.get('eye_l')!.worldY) / 2;
      if (b.has('head')) return b.get('head')!.worldY;
      return rigNeckY(b);
    };
    const headBoneName = (() => {
      if (headChain !== undefined) {
        const k = headChain.joints.findIndex((j, idx) => idx + 1 < headChain.joints.length && ((j === 'r_eye' && headChain.joints[idx + 1] === 'l_eye') || (j === 'l_eye' && headChain.joints[idx + 1] === 'r_eye')));
        if (k >= 0) return headChain.bones[k]!;
      }
      return posed[0]?.has('head') ? 'head' : null;
    })();
    const maxNod = (() => {
      if (headBoneName === null || rigNeck === null || posed.length === 0) return Infinity;
      const b0 = posed[0]!;
      const hb0 = b0.get(headBoneName);
      const nk0 = pointAt(b0, lengths, rigNeck);
      if (hb0 === undefined || nk0 === null) return Infinity;
      const d = Math.hypot(hb0.worldX - nk0[0], hb0.worldY - nk0[1]);
      return d > 1e-6 ? 0.022 * d : Infinity;
    })();
    for (const sp of r.feet.supports) {
      const refHip: number[] = [];
      const rigHipY: number[] = [];
      const refNeck: number[] = [];
      const rigNeckS: number[] = [];
      const refEyesNeck: number[] = [];
      const rigEyesNeck: number[] = [];
      const rigEyeHead: number[] = [];
      for (let i = sp.frames[0]; i <= sp.frames[1]; i++) {
        if (i < 0 || i >= posed.length) continue;
        const b = posed[i]!;
        const rh = at(i, 'r_hip');
        const lh = at(i, 'l_hip');
        if (rh !== null && lh !== null) {
          refHip.push(-((rh[1] + lh[1]) / 2) * s);
          rigHipY.push(b.get(r.origin.bone)!.worldY);
        }
        const nk = at(i, 'neck');
        const ny = rigNeckY(b);
        if (nk !== null && ny !== null) {
          refNeck.push(-nk[1] * s);
          rigNeckS.push(ny);
          const re = at(i, 'r_eye');
          const le = at(i, 'l_eye');
          const ey = rigEyesY(b);
          if (re !== null && le !== null && ey !== null) {
            refEyesNeck.push(-((re[1] + le[1]) / 2 - nk[1]) * s);
            rigEyesNeck.push(ey - ny);
            const hy = headBoneName !== null && b.has(headBoneName) ? b.get(headBoneName)!.worldY : ny;
            rigEyeHead.push(ey - hy);
          }
        }
      }
      const boundedRefEyesNeck = (() => {
        if (!(maxNod < Infinity) || refEyesNeck.length === 0) return refEyesNeck;
        const dr = detrend(refEyesNeck);
        const dgEH = detrend(rigEyeHead);
        return refEyesNeck.map((v, i) => {
          const base = v - dr[i]!;
          const nod = Math.max(-maxNod, Math.min(maxNod, dr[i]! - dgEH[i]!));
          return base + dgEH[i]! + nod;
        });
      })();
      bounce.push({
        side: sp.side,
        frames: [sp.frames[0], sp.frames[1]],
        hip: bounceMetric(refHip, rigHipY),
        neck: bounceMetric(refNeck, rigNeckS),
        eyesNeck: bounceMetric(boundedRefEyesNeck, rigEyesNeck),
      });
    }
  }
  return bounce;
}
