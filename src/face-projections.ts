import { Refusal } from './problems.ts';

export type Pt = [number, number];

/** Eye and ear offsets in the eye-line basis, held through a collapsed eye chord. */
export function projectFace(
  nose: readonly Pt[],
  rEye: readonly Pt[],
  lEye: readonly Pt[],
  rEar: readonly Pt[] | null,
  lEar: readonly Pt[] | null,
) {
  const n = nose.length;
  const ears = rEar !== null && lEar !== null && rEar.length === n && lEar.length === n;
  const des: number[] = [];
  const xne: number[] = [];
  const xna: number[] = [];
  const xea: number[] = [];
  const yne: number[] = [];
  const yna: number[] = [];

  for (let i = 0; i < n; i++) {
    const N = nose[i]!;
    const Er = rEye[i]!;
    const El = lEye[i]!;
    const ex = El[0] - Er[0];
    const ey = El[1] - Er[1];
    const de = Math.hypot(ex, ey);
    if (!(de > 1e-9)) {
      des.push(des[i - 1] ?? 0);
      xne.push(xne[i - 1] ?? 0);
      yne.push(yne[i - 1] ?? 0);
      if (ears) {
        xna.push(xna[i - 1] ?? 0);
        xea.push(xea[i - 1] ?? 0);
        yna.push(yna[i - 1] ?? 0);
      }
      continue;
    }
    des.push(de);
    const ux = ex / de;
    const uy = ey / de;
    const vx = -uy;
    const vy = ux;
    const mex = 0.5 * (Er[0] + El[0]);
    const mey = 0.5 * (Er[1] + El[1]);
    xne.push(((mex - N[0]) * ux + (mey - N[1]) * uy) / de);
    yne.push(((N[0] - mex) * vx + (N[1] - mey) * vy) / de);
    if (ears) {
      const Ar = rEar[i]!;
      const Al = lEar[i]!;
      const max = 0.5 * (Ar[0] + Al[0]);
      const may = 0.5 * (Ar[1] + Al[1]);
      const da = Math.max(de, (Al[0] - Ar[0]) * ux + (Al[1] - Ar[1]) * uy);
      if (!Number.isFinite(da)) {
        throw new Refusal([{ code: 'FACE_AXIS', text: `frame ${i} ear chord projection scale is ${da}, expected a finite projection` }]);
      }
      xna.push(((max - N[0]) * ux + (may - N[1]) * uy) / da);
      xea.push(((max - mex) * ux + (may - mey) * uy) / da);
      yna.push(((N[0] - max) * vx + (N[1] - may) * vy) / de);
    }
  }
  return { ears, des, xne, xna, xea, yne, yna };
}

/** Widths perpendicular to the trunk and the evidence for each turn's direction. */
export function projectBody(
  rShoulder: readonly Pt[],
  lShoulder: readonly Pt[],
  rHip: readonly Pt[] | null,
  lHip: readonly Pt[] | null,
  neck: readonly Pt[] | null,
  scale: readonly number[] | null,
  faceYaw: readonly number[] | null,
) {
  const n = rShoulder.length;
  const hasHips = rHip !== null && lHip !== null && rHip.length === n && lHip.length === n;
  const wSh: number[] = [];
  const wHip: number[] = [];
  const signs: number[] = [];
  const revSh: boolean[] = [];

  for (let i = 0; i < n; i++) {
    const rS = rShoulder[i]!;
    const lS = lShoulder[i]!;
    let s = 1;
    if (scale !== null && scale[i] !== undefined) {
      s = scale[i]!;
      if (!Number.isFinite(s) || !(s > 1e-6)) {
        throw new Refusal([{ code: 'FACE_AXIS', text: `body scale frame ${i} is ${s}, expected a positive finite scale > 1e-6` }]);
      }
    }
    const mS: Pt = [0.5 * (rS[0] + lS[0]), 0.5 * (rS[1] + lS[1])];
    const mH: Pt = hasHips ? [0.5 * (rHip[i]![0] + lHip[i]![0]), 0.5 * (rHip[i]![1] + lHip[i]![1])] : [mS[0], mS[1] + 100];
    const top: Pt = neck !== null && neck[i] !== undefined ? neck[i]! : mS;
    const tx = top[0] - mH[0];
    const ty = top[1] - mH[1];
    const tl = Math.hypot(tx, ty);
    const nx = tl > 1e-6 ? -ty / tl : 1;
    const ny = tl > 1e-6 ? tx / tl : 0;

    const projSh = ((lS[0] - rS[0]) * nx + (lS[1] - rS[1]) * ny) / s;
    const absSh = Math.abs(projSh);
    wSh.push(absSh);
    revSh.push(projSh < -1e-6);

    if (hasHips) {
      const rH = rHip[i]!;
      const lH = lHip[i]!;
      const projHip = ((lH[0] - rH[0]) * nx + (lH[1] - rH[1]) * ny) / s;
      wHip.push(Math.abs(projHip));
    } else {
      wHip.push(absSh);
    }

    const neckOff = neck !== null && neck[i] !== undefined ? ((mS[0] - neck[i]![0]) * nx + (mS[1] - neck[i]![1]) * ny) / s : 0;
    const fy = faceYaw !== null && faceYaw[i] !== undefined ? faceYaw[i]! : 0;
    let sign = 1;
    if (Math.abs(neckOff) > 0.05 * Math.max(1, absSh)) sign = neckOff >= 0 ? 1 : -1;
    else if (Math.abs(fy) > 0.5) sign = fy >= 0 ? 1 : -1;
    else {
      const shear = (mS[0] - mH[0]) * nx + (mS[1] - mH[1]) * ny;
      if (Math.abs(shear) > 1e-6) sign = shear >= 0 ? 1 : -1;
      else if (i > 0) sign = signs[i - 1]!;
    }
    signs.push(sign);
  }
  return { hasHips, wSh, wHip, signs, revSh };
}
