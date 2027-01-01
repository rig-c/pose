import { percentile } from './legs.ts';
import type { Alternates } from './retarget-alternates.ts';
import type { RetargetInput } from './retarget-input.ts';
import type { LegMeasurements } from './retarget-legs.ts';
import { nodKeys } from './retarget-nod-keys.ts';
import { neckLength, nodAncestors, nodBaseline, nodProblem, nodReference } from './retarget-nod-signal.ts';
import { formatNodLine, r3, wrap } from './retarget-readings.ts';
import type { DirectTargets } from './retarget-targets.ts';
import type { Pt, NodWindow, HeadNodReading, NodSkipped, MotionTrack } from './retarget-types.ts';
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
  const { map, rest, opts, t, n, series, heldOf, keyTimes } = input;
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
      if (Object.hasOwn(c, 'nod') && c.nod === false) {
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
      const ancestors = nodAncestors(rest, hb);
      const underScaled = ancestors.find(a => scales.has(a.name));
      if (underScaled !== undefined) {
        skip(`bone "${hb}" hangs below the scaled bone "${underScaled.name}"`);
        break;
      }
      const neckSeries = series.get('neck') ?? (() => {
        const h = heldOf('neck');
        return 'never' in h ? undefined : h.at;
      })();
      if (neckSeries === undefined) {
        skip('neck is good on no frame');
        break;
      }
      const { refEN, nodScale } = nodReference(input, hb, ha, neckSeries);
      if (nodScale === null) {
        skip(`no scale: the map translates no bone and aim ${JSON.stringify(ha)} names no two points to measure the eye distance on`);
        break;
      }
      const neckRestLen = neckLength(rest.get(hb)!, ancestors);
      const maxNod = !inPlace && neckRestLen > 1e-6 ? 0.02 * neckRestLen : Infinity;
      const halfWin = Math.max(1, Math.round(0.5 / Math.max(1e-6, (keyTimes[n - 1]! - keyTimes[0]!) / Math.max(1, n - 1))));
      const windowed = maxNod < Infinity && n > 2 * halfWin;
      // #241: on a `clean --loop` sequence the window wraps (the last frame runs into the first), as clean's own
      // windows do; cut at the ends instead, the two ends of the loop are read against different baselines.
      const nodWindow: NodWindow = !windowed ? 'in-place' : opts.loop === true ? 'wrapped' : 'cut';
      const nodBase = nodBaseline(refEN, nodWindow, halfWin);
      const rawNod = refEN.map((v, i) => (v - nodBase[i]!) * nodScale!);
      const bad = rawNod.findIndex(v => !Number.isFinite(v));
      if (bad >= 0) nodProblem(hb, `frame ${bad} raw nod is ${rawNod[bad]}, expected finite travel before clamping`);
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
        const { keys, nod } = nodKeys(headNodReading, refEN, nodScale, poseScale, keyTimes, ancestors[0] ?? null, turnAbove);
        headNodBone = hb;
        headNod = nod;
        headNodTrack = { bone: hb, property: 'translate', keys };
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
      const limits = hc !== undefined && Object.hasOwn(hc.range, hb) ? hc.range[hb] : undefined;
      const cov = hc !== undefined ? covered.get(hc.name) : undefined;
      for (let i = 0; i < n; i++) {
        const nodY = nodCoupled[i]!;
        if (nodY === 0) continue;
        let next = wrap(tg[i]! + NOD_RESIDUAL_HEAD_GAIN * nodY);
        if (limits !== undefined && cov?.[i] !== true) {
          const key = wrap((next - restOf.get(hb)!) - (above === null ? 0 : turn(above, i)));
          if (!Number.isFinite(key)) nodProblem(hb, `frame ${i} relative angle is ${key}, expected finite degrees`);
          if (overflow(key, limits) > RANGE_SLACK) {
            next = wrap(next + Math.min(Math.max(key, limits[0]), limits[1]) - key);
          }
        }
        if (!Number.isFinite(next)) nodProblem(hb, `frame ${i} coupled angle is ${next}, expected finite degrees`);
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
