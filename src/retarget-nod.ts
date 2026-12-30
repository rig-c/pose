import { percentile } from './legs.ts';
import { aimEnds, descends, rigPoint } from './map.ts';
import type { Alternates } from './retarget-alternates.ts';
import { DEG } from './retarget-geometry.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { LegMeasurements } from './retarget-legs.ts';
import { formatNodLine, r3, wrap } from './retarget-readings.ts';
import { median } from './retarget-scale.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt, NodWindow, HeadNodReading, NodSkipped, MotionKey, MotionTrack } from './retarget-types.ts';
import type { WorldPose } from './retarget-world.ts';
import { overflow, RANGE_SLACK, type Switches } from './switch.ts';

/**
 * Beat-nod phase-coupling gain (`°/unit`) from the clamped `head.translate.y`
 * offset (`clampedY`, bounded by `±2%` of neck length) onto `map.face.pitch`
 * (`pitch_dial.rotate`, `rig-c/pose#190`, `#205`) when the neck-length clamp
 * acts on the sequence. Measured on the dancer reference hand pass (`hand/p1`
 * HP2: `+2.8°/unit`).
 */
export const NOD_RESIDUAL_PITCH_GAIN = 2.8;

/**
 * Beat-nod phase-coupling gain (`°/unit`) from the clamped `head.translate.y`
 * offset (`clampedY`, bounded by `±2%` of neck length) onto the head chain
 * bone's `rotate` track (`head.rotate`, `rig-c/pose#190`, `#205`) when the
 * neck-length clamp acts on the sequence. Measured on the dancer reference
 * hand pass (`hand/p1` HP2: `+1.6°/unit`).
 */
export const NOD_RESIDUAL_HEAD_GAIN = 1.6;

export interface Nod {
  headNodTrack: MotionTrack | null;
  headNodReading: HeadNodReading | null;
  nodSkipped: NodSkipped | null;
}

export function readNod(
  input: RetargetInput, world: WorldPose, measurements: LegMeasurements, sw: Switches,
): Nod {
  const { map, rest, opts, t, n, series, heldOf, scale, keyTimes } = input;
  const { scales, inPlace, poseScale } = measurements;
  const { turnAbove } = world;
  let headNodBone: string | null = null;
  let headNod: Pt[] | null = null;
  let headNodTrack: MotionTrack | null = null;
  let headNodReading: HeadNodReading | null = null;
  let nodSkipped: NodSkipped | null = null;

  // #111 / #181: the head chain's nod channel — the eyes' vertical travel against the
  // neck, measured in the rig's own units against a detrended running median (window ≈ 1 s),
  // keyed as a translate on the head bone (whose rotate track carries roll only).
  for (const c of map.chains) {
    for (let k = 0; k + 1 < c.joints.length; k++) {
      const ja = c.joints[k]!;
      const jb = c.joints[k + 1]!;
      if (!((ja === 'r_eye' && jb === 'l_eye') || (ja === 'l_eye' && jb === 'r_eye'))) continue;
      const hb = c.bones[k]!;
      const ha = c.aim[k]!;
      const skip = (why: string): void => {
        nodSkipped = { bone: hb, chain: c.name, why };
      };
      if (c.nod === false) {
        skip(`the chain declares "nod": false`);
        break;
      }
      if (t?.bone === hb) {
        skip(`the map's translate moves bone "${hb}"`);
        break;
      }
      if (sw.offsetTracks.some((tr) => tr.bone === hb)) {
        skip(`a set's offsets translate bone "${hb}"`);
        break;
      }
      let underScaled: string | null = null;
      for (let a = rest.get(hb)!.parent; a !== null; a = rest.get(a)!.parent) if (scales.has(a) && underScaled === null) underScaled = a;
      if (underScaled !== null) {
        skip(`bone "${hb}" hangs below the scaled bone "${underScaled}"`);
        break;
      }
      const rEye = series.get('r_eye')!;
      const lEye = series.get('l_eye')!;
      const neckSeries = series.get('neck') ?? (() => {
        const h = heldOf('neck');
        return 'never' in h ? undefined : h.at;
      })();
      let nodScale: number | null = scale?.factor ?? null;
      if (nodScale === null && ha.includes('>')) {
        const [pa, pb] = aimEnds(hb, ha);
        const a0 = rigPoint(rest, pa)!;
        const b0 = rigPoint(rest, pb)!;
        const rigEye = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]);
        const refEye = median(rEye.map((re, i) => Math.hypot(lEye[i]![0] - re[0], lEye[i]![1] - re[1])));
        if (refEye > 1e-6 && rigEye > 1e-6) nodScale = rigEye / refEye;
      }
      if (neckSeries === undefined) skip('neck is good on no frame');
      else if (nodScale === null) skip(`no scale: the map translates no bone and aim ${JSON.stringify(ha)} names no two points to measure the eye distance on`);
      if (neckSeries !== undefined && nodScale !== null) {
        const bone = rest.get(hb)!;
        const parent = bone.parent === null ? null : rest.get(bone.parent)!;
        let neckRestLen = 0;
        if (rest.has('neck') && descends(rest, hb, 'neck')) {
          const nk = rest.get('neck')!;
          neckRestLen = Math.hypot(bone.worldX - nk.worldX, bone.worldY - nk.worldY);
        }
        if (neckRestLen <= 1e-6) {
          for (let a = parent; a !== null; a = a.parent === null ? null : rest.get(a.parent)!) {
            const d = Math.hypot(bone.worldX - a.worldX, bone.worldY - a.worldY);
            if (d > 1e-6) {
              neckRestLen = d;
              break;
            }
          }
        }
        const maxNod = !inPlace && neckRestLen > 1e-6 ? 0.02 * neckRestLen : Infinity;
        const refEN = rEye.map((re, i) => -((re[1] + lEye[i]![1]) / 2 - neckSeries[i]![1]));
        const halfWin = Math.max(1, Math.round(0.5 / Math.max(1e-6, (keyTimes[n - 1]! - keyTimes[0]!) / Math.max(1, n - 1))));
        const windowed = maxNod < Infinity && n > 2 * halfWin;
        // #241: on a `clean --loop` sequence the window wraps (the last frame runs into the first), as clean's own
        // windows do; cut at the ends instead, the two ends of the loop are read against different baselines.
        const nodWindow: NodWindow = !windowed ? 'in-place' : opts.loop === true ? 'wrapped' : 'cut';
        const around = (xs: readonly number[], i: number): number[] => {
          if (nodWindow !== 'wrapped') return xs.slice(Math.max(0, i - halfWin), Math.min(n, i + halfWin + 1));
          const out: number[] = [];
          for (let j = i - halfWin; j <= i + halfWin; j++) out.push(xs[((j % n) + n) % n]!);
          return out;
        };
        const nodMed = windowed ? refEN.map((_, i) => median(around(refEN, i))) : refEN.map(() => refEN[0]!);
        const nodBase = windowed
          ? nodMed.map((_, i) => {
              const sl = around(nodMed, i);
              return sl.reduce((a, b) => a + b, 0) / sl.length;
            })
          : nodMed;
        const rawNod = refEN.map((v, i) => (v - nodBase[i]!) * nodScale!);
        const p90Nod = maxNod < Infinity ? percentile(rawNod.map((v) => Math.abs(v)), 0.92) : 0;
        const kneeNod = 0.82 * maxNod;
        const dy = rawNod.map((v) => {
          if (p90Nod > maxNod && Math.abs(v) > kneeNod) {
            const tail = kneeNod + (Math.abs(v) - kneeNod) * ((maxNod - kneeNod) / (p90Nod - kneeNod));
            return Math.sign(v) * Math.min(maxNod, tail);
          }
          return Math.max(-maxNod, Math.min(maxNod, v));
        });
        const residual = rawNod.map((v, i) => v - dy[i]!);
        const keyed = dy.some((v) => Math.abs(r3(v)) > 0);
        headNodReading = { bone: hb, chain: c.name, maxNod, rawY: rawNod, clampedY: dy, residual, window: nodWindow, halfWin: windowed ? halfWin : 0, keyed };
        if (keyed) {
          const keys: MotionKey[] = [];
          const nod: Pt[] = [];
          const ref0 = refEN[0]! / (poseScale?.[0] ?? 1);
          for (let i = 0; i < n; i++) {
            const wy = dy[i]!;
            const wy0 = Math.max(-maxNod, Math.min(maxNod, (refEN[i]! / (poseScale?.[i] ?? 1) - ref0) * nodScale!));
            let lx = 0;
            let ly = r3(wy);
            let awx = 0;
            let awy = r3(wy0);
            if (parent !== null) {
              const r = turnAbove(parent.name, i) / DEG;
              const pa = Math.cos(r) * parent.a - Math.sin(r) * parent.c;
              const pb = Math.cos(r) * parent.b - Math.sin(r) * parent.d;
              const pc = Math.sin(r) * parent.a + Math.cos(r) * parent.c;
              const pd = Math.sin(r) * parent.b + Math.cos(r) * parent.d;
              const det = pa * pd - pb * pc;
              lx = r3((-pb * wy) / det);
              ly = r3((pa * wy) / det);
              const lx0 = r3((-pb * wy0) / det);
              const ly0 = r3((pa * wy0) / det);
              awx = pa * lx0 + pb * ly0;
              awy = pc * lx0 + pd * ly0;
            }
            keys.push({ t: keyTimes[i]!, v: [lx, ly] });
            nod.push([awx, awy]);
          }
          headNodBone = hb;
          headNod = nod;
          headNodTrack = { bone: hb, property: 'translate', keys };
        }
      }
      break;
    }
    if (headNodTrack !== null) break;
  }
  world.setNod(headNodBone, headNod);
  return { headNodTrack, headNodReading, nodSkipped };
}

export function coupleNod(
  input: RetargetInput, direct: DirectTargets, world: WorldPose, alternates: Alternates, nod: Nod,
) {
  const { map, n } = input;
  const { targets, restOf } = direct;
  const { mappedAbove, turn } = world;
  const { covered } = alternates;
  const { headNodReading } = nod;
  // #190 / #205: when the neck-length clamp acts on the sequence, couple the clamped
  // head.translate.y (`clampedY`, the signal the gains were calibrated against) into
  // head.rotate (+NOD_RESIDUAL_HEAD_GAIN °/unit) and pitch_dial.rotate (+NOD_RESIDUAL_PITCH_GAIN °/unit).
  const nodCoupled = headNodReading !== null && headNodReading.residual.some((r) => r !== 0) ? headNodReading.clampedY : null;
  if (headNodReading !== null && nodCoupled !== null) {
    const hb = headNodReading.bone;
    const tg = targets.get(hb);
    if (tg !== undefined) {
      const above = mappedAbove(hb);
      const hc = map.chains.find((c) => c.bones.includes(hb));
      const limits = hc?.range[hb];
      const cov = hc !== undefined ? covered.get(hc.name) : undefined;
      for (let i = 0; i < n; i++) {
        const nodY = nodCoupled[i]!;
        if (nodY === 0) continue;
        let next = wrap(tg[i]! + NOD_RESIDUAL_HEAD_GAIN * nodY);
        if (limits !== undefined && cov?.[i] !== true) {
          const key = wrap((next - restOf.get(hb)!) - (above === null ? 0 : turn(above, i)));
          if (overflow(key, limits) > RANGE_SLACK) {
            next = wrap(next + Math.min(Math.max(key, limits[0]), limits[1]) - key);
          }
        }
        tg[i] = next;
      }
    }
  }
  return nodCoupled;
}

/**
 * The `NOD` line (rig-c/pose#241): what the eye-line chain did to the head — the keyed range, the window its baseline
 * was read over, whether the neck clamp acted and so coupled the nod into the head's rotate (and the face pitch). Or,
 * when no nod is keyed, why. `pitch`: the map keys a face pitch dial.
 */
export function nodLine(h: HeadNodReading | null, skipped: NodSkipped | null, pitch: boolean): string | null {
  return formatNodLine(h, skipped, pitch, NOD_RESIDUAL_HEAD_GAIN, NOD_RESIDUAL_PITCH_GAIN);
}
