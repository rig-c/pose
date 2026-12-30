import { type RawBone } from '@rig-c/core/core';
import { type Body18 } from './joints.ts';
import { aimAngle, aimEnds, partBone, pointAt, pointParts, type JointMap } from './map.ts';
import { type HipsInferred, type Joint, type PelvisFit, type Run } from './pose.ts';
import { type Retarget, pictureAngle, pointOn, wrap } from './retarget.ts';
import { type Range, type BounceMetric, type BounceSpan, detrend, bounceMetric, rangeOf, medianOf } from './verify-stats.ts';

export interface Posture {
  /** The chain read as the pelvis (joints r_hip → l_hip), and the rig points the reading used. */
  pelvis: string;
  rigHip: string;
  rigShoulder: string | null;
  /** Reference frames on which the hips (tilt) and the hips and shoulders (sway) are all good. */
  frames: { tilt: number; sway: number; of: number };
  /**
   * Hip-line tilt, Spine degrees (r_hip → l_hip; the rig: the pelvis chain's
   * aim). Null when every frame with both hips good has an `inferred` hip
   * (#63): the tilt is not read, and `tiltWhy` says why.
   */
  tilt: { reference: Range; rig: Range; ratio: number } | null;
  /** Present only when `tilt` is null: why it was not read. */
  tiltWhy?: string;
  /**
   * rig-c/pose#295: present only when the retarget keyed the pelvis bone from the
   * sequence's pelvis track: the reference tilt is the track's on every frame it
   * read (`frames`), and the hip line's on the frames it declined (`declined`).
   */
  tiltTrack?: { source: string; frames: number; declined: Run[] };
  /**
   * Present only when some frame with both hips good has an `inferred` hip:
   * how many such frames the tilt left out, and where the state came from.
   */
  hipsInferred?: { frames: number; source: string };
  /**
   * Present only when the hips were measured (#86, #106, `hipsInferred.by` is
   * `measured`): the method, how many frames the tilt was read on — the
   * record's read, interpolated, scaled and held frames with both hips good,
   * each class counted — and the record's spans. Any `unmeasured` frame (corr
   * < 0.9) or other frame with an inferred hip is left out of `tilt`.
   */
  tiltMeasured?: {
    method: string;
    frames: number;
    read: number;
    interpolated: number;
    held: number;
    heldSpans: Run[];
    scaled?: number;
    scaledSpans?: Run[];
    unmeasured?: number;
    unmeasuredSpans?: Run[];
    fit?: PelvisFit;
  };
  /**
   * Sway: the x-range of mid_hip − mid_shoulder, in rig units (the reference's
   * picture px × the figure scale) and in each body's own shoulder widths.
   */
  sway: {
    reference: Range & { shoulderWidth: number; rangeSw: number };
    rig: (Range & { shoulderWidth: number | null; rangeSw: number | null }) | null;
    ratio: number | null;
    ratioSw: number | null;
    /**
     * rig-c/pose#295: present only when the pelvis bone keyed from the track
     * (`bone`, `source`) is above the rig's mid-shoulder: the bones it carries
     * (`origins`, its children on the way to the mid-shoulder), the x-range of
     * their origin about the pelvis bone's (`carry`, units), and the sway with
     * that carry taken out — mid_shoulder about the carried origin (`trunk`),
     * against the reference (`ratio`).
     */
    carried?: { bone: string; source: string; origins: string[]; carry: number; trunk: Range; ratio: number | null };
  } | null;
  /**
   * Present with `--plant-feet` when there is at least one support span (#107):
   * per support span, the detrended (centred ±12-frame moving mean removed)
   * vertical sd, rig/reference ratio and correlation for the hip, the neck, and
   * eyes − neck.
   */
  bounce?: BounceSpan[];
}

const unwrapped = (xs: number[]): number[] => xs.map((x) => xs[0]! + wrap(x - xs[0]!));

/**
 * The pelvis, the reference beside the rig. A reading, not a gate: the
 * reference is the pose as read (no hold, no smoothing; a frame counts where
 * the joints it needs are good), the rig is the gated build posed by rig-c.
 * Null when the map has no pelvis chain (joints exactly r_hip, l_hip) or no
 * translate.
 *
 * Inferred hips (#63): a frame on which either hip is `inferred` is left out of
 * the tilt — its hip line is a position the detector supplied but did not see,
 * and a tilt read off it would be the detector's guess reported as the dancer's.
 * When that is every frame (`clean --hips-inferred` marks them all), the tilt
 * is null and `tiltWhy` names the reason and its source (`inferredSource`, read
 * from the clean record). On some frames only, the tilt is read over the rest
 * and the line counts the frames left out. Sway is read as before, inferred
 * hips included: it is a different measure, and the card leaves it as it is.
 *
 * Measured hips (#86, #106, `measured`): the hips are inferred on every frame,
 * and turned to a measured angle: read off the picture, interpolated between two
 * close reads, scaled from the detector's hip line when `fit.corr >= 0.9`, or
 * held from the earlier read. Those four are the measurement, so the tilt is
 * read on them; any `unmeasured` frame (`fit.corr < 0.9`) or other frame with
 * an inferred hip is left out and counted.
 *
 * The pelvis track (#295, `track`): when the retarget keyed the pelvis bone from
 * it, the reference tilt is the track's on every frame it read and the hip
 * line's (as above) on the frames it declined. The sway is read as before, and
 * beside it what the track's turn carries: the x-range of the carried bones'
 * origin about the pelvis bone's, and the sway with it taken out.
 */
export function measurePosture(posed: Array<Map<string, RawBone>>, lengths: ReadonlyMap<string, number>, map: JointMap, r: Retarget, frames: ReadonlyArray<Partial<Record<Body18, Joint>>>, minScore: number, inferredSource = 'source not stated', measured: Extract<HipsInferred, { by: 'measured' }> | null = null, track: { source: string; tilt: ReadonlyArray<number | null> } | null = null): Posture | null {
  const pelvis = map.chains.find((c) => c.joints.length === 2 && c.joints[0] === 'r_hip' && c.joints[1] === 'l_hip');
  if (pelvis === undefined || map.translate === null || r.origin === null || r.scale === null) return null;
  const s = r.scale.factor;
  const at = (i: number, j: Body18): [number, number] | null => {
    const v = pointOn(frames[i]!, j, minScore);
    return typeof v === 'string' ? null : v;
  };
  const refTilt: number[] = [];
  const refSway: number[] = [];
  const refSw: number[] = [];
  let inferred = 0;
  const inClass = (rs: Run[], i: number) => rs.some(([a, b]) => a <= i && i <= b);
  const counts = { read: 0, interpolated: 0, held: 0, scaled: 0, unmeasured: 0 };
  // rig-c/pose#295: the track the retarget keyed the pelvis bone from (its PELVIS line names it), null otherwise.
  const keyed = track !== null && r.pelvis !== null && r.pelvis.source !== 'hip line' && r.pelvis.bone === pelvis.bones[0] && track.tilt.length === frames.length ? track : null;
  const declined: Run[] = [];
  let onTrack = 0;
  frames.forEach((f, i) => {
    const tv = keyed === null ? null : (keyed.tilt[i] ?? null);
    if (tv !== null) {
      onTrack++;
      refTilt.push(tv);
    } else if (keyed !== null) {
      const last = declined[declined.length - 1];
      if (last !== undefined && last[1] === i - 1) last[1] = i;
      else declined.push([i, i]);
    }
    const rh = at(i, 'r_hip');
    const lh = at(i, 'l_hip');
    if (rh === null || lh === null) return;
    if (tv === null) readHipLine(f, i, rh, lh);
    const rs = at(i, 'r_shoulder');
    const ls = at(i, 'l_shoulder');
    if (rs === null || ls === null) return;
    refSway.push(((rh[0] + lh[0]) / 2 - (rs[0] + ls[0]) / 2) * s);
    refSw.push(Math.hypot(ls[0] - rs[0], ls[1] - rs[1]) * s);
  });
  function readHipLine(f: Partial<Record<Body18, Joint>>, i: number, rh: [number, number], lh: [number, number]): void {
    const isInferred = f.r_hip?.state === 'inferred' || f.l_hip?.state === 'inferred';
    const cls = measured === null ? undefined : (['read', 'interpolated', 'held'] as const).find((c) => inClass(measured[c], i));
    const isScaled = measured !== null && measured.scaled !== undefined && inClass(measured.scaled, i);
    const isUnmeasured = measured !== null && measured.unmeasured !== undefined && inClass(measured.unmeasured, i);
    if (isInferred && cls !== undefined) {
      counts[cls]++;
      refTilt.push(pictureAngle(rh, lh));
    } else if (isInferred && isScaled) {
      counts.scaled++;
      refTilt.push(pictureAngle(rh, lh));
    } else if (isInferred && isUnmeasured) {
      counts.unmeasured++;
    } else if (isInferred) inferred++;
    else refTilt.push(pictureAngle(rh, lh));
  }
  const bone = pelvis.bones[0]!;
  const aim = pelvis.aim[0]!;
  let tilt: Posture['tilt'] = null;
  const why = `hips inferred (${inferredSource})`;
  if ((inferred === 0 && counts.unmeasured === 0) || refTilt.length > 0) {
    const rigTilt = posed.map((b) => aimAngle(b, lengths, bone, aim));
    tilt = { reference: rangeOf(unwrapped(refTilt)), rig: rangeOf(unwrapped(rigTilt)), ratio: 0 };
    tilt.ratio = tilt.rig.range / tilt.reference.range;
  }

  // The rig's mid-shoulder: the point a reach aims at, else the midpoint of the arms' first bones.
  const reach = map.chains.find((c) => c.reach);
  const first = (j: string) => map.chains.find((c) => c.joints[0] === j)?.bones[0];
  const armR = first('r_shoulder');
  const armL = first('l_shoulder');
  const rigShoulder = reach !== undefined ? reach.aim[0]! : armR !== undefined && armL !== undefined ? `${armR}+${armL}` : null;
  let sway: Posture['sway'] = null;
  if (refSway.length > 0) {
    const refR = rangeOf(refSway);
    const refWidth = medianOf(refSw);
    const reference = { ...refR, shoulderWidth: refWidth, rangeSw: refR.range / refWidth };
    let rig: NonNullable<Posture['sway']>['rig'] = null;
    if (rigShoulder !== null) {
      const xs = posed.map((b) => b.get(r.origin!.bone)!.worldX - pointAt(b, lengths, rigShoulder)![0]);
      const rr = rangeOf(xs);
      const width = armR !== undefined && armL !== undefined ? medianOf(posed.map((b) => {
        const p = pointAt(b, lengths, armR)!;
        const q = pointAt(b, lengths, armL)!;
        return Math.hypot(q[0] - p[0], q[1] - p[1]);
      })) : null;
      rig = { ...rr, shoulderWidth: width, rangeSw: width === null ? null : rr.range / width };
    }
    sway = {
      reference,
      rig,
      ratio: rig === null ? null : rig.range / reference.range,
      ratioSw: rig === null || rig.rangeSw === null ? null : rig.rangeSw / reference.rangeSw,
    };
    // rig-c/pose#295: a pelvis bone keyed from the track turns the bones it carries about its own origin, and the
    // rig's mid-shoulder with them; the trunk's own sway is the mid-shoulder about the origin it carries.
    if (keyed !== null && rigShoulder !== null && rig !== null) {
      const h = pelvis.bones[0]!;
      const b0 = posed[0]!;
      /** The child of `h` on the way up from `name`, or null when `h` is not above it. */
      const childOf = (name: string): string | null => {
        let at: string | null = name;
        while (at !== null) {
          const up: string | null = b0.get(at)?.parent ?? null;
          if (up === h) return at;
          at = up;
        }
        return null;
      };
      const carriers = pointParts(rigShoulder).map((part) => childOf(partBone(part)));
      if (carriers.some((c) => c !== null)) {
        const carryX = (b: Map<string, RawBone>) => carriers.reduce((sum, c) => sum + (c === null ? 0 : b.get(c)!.worldX - b.get(h)!.worldX), 0) / carriers.length;
        const xs = posed.map((b) => b.get(r.origin!.bone)!.worldX - pointAt(b, lengths, rigShoulder)![0] + carryX(b));
        const trunk = rangeOf(xs);
        sway.carried = {
          bone: h,
          source: keyed.source,
          origins: [...new Set(carriers.filter((c): c is string => c !== null))],
          carry: rangeOf(posed.map(carryX)).range,
          trunk,
          ratio: reference.range > 0 ? trunk.range / reference.range : null,
        };
      }
    }
  }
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
  const has106 = measured !== null && (measured.scaled !== undefined || measured.unmeasured !== undefined || measured.fit !== undefined);
  return {
    pelvis: pelvis.name,
    rigHip: r.origin.bone,
    rigShoulder,
    frames: { tilt: refTilt.length, sway: refSway.length, of: frames.length },
    tilt,
    ...(tilt === null ? { tiltWhy: why } : {}),
    ...(keyed !== null ? { tiltTrack: { source: keyed.source, frames: onTrack, declined } } : {}),
    ...(inferred > 0 ? { hipsInferred: { frames: inferred, source: inferredSource } } : {}),
    ...(measured !== null
      ? {
          tiltMeasured: {
            method: measured.method,
            frames: counts.read + counts.interpolated + counts.scaled + counts.held,
            read: counts.read,
            interpolated: counts.interpolated,
            held: counts.held,
            heldSpans: measured.held.map(([a, b]): Run => [a, b]),
            ...(has106
              ? {
                  scaled: counts.scaled,
                  scaledSpans: (measured.scaled ?? []).map(([a, b]): Run => [a, b]),
                  unmeasured: counts.unmeasured,
                  unmeasuredSpans: (measured.unmeasured ?? []).map(([a, b]): Run => [a, b]),
                  ...(measured.fit !== undefined ? { fit: { frames: measured.fit.frames, gain: measured.fit.gain, corr: measured.fit.corr } } : {}),
                }
              : {}),
          },
        }
      : {}),
    sway,
    ...(bounce.length > 0 ? { bounce } : {}),
  };
}

const f1 = (x: number) => x.toFixed(1);
const f3 = (x: number) => x.toFixed(3);
const sg = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`;
const spansText = (rs: Run[] | undefined) => (rs === undefined || rs.length === 0 ? 'none' : rs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', '));

/** The POSTURE lines. */
export function postureLines(q: Posture): string[] {
  const over = (k: number) => (k === q.frames.of ? '' : ` over ${k} of ${q.frames.of} frames`);
  const t = q.tilt;
  const m = q.tiltMeasured;
  const heldSpans = spansText(m?.heldSpans);
  const scaledPart =
    m?.scaled !== undefined && m.scaled > 0
      ? `, ${m.scaled} scaled (scaled: ${spansText(m.scaledSpans)}${m.fit?.gain !== undefined && m.fit.gain !== null && m.fit.corr !== null ? `, gain ${m.fit.gain.toFixed(2)}×, r=${m.fit.corr.toFixed(3)}` : ''})`
      : '';
  const unmeasuredPart =
    m?.unmeasured !== undefined && (m.unmeasured > 0 || (m.fit !== undefined && (m.fit.corr === null || m.fit.corr < 0.9)))
      ? `; ${m.unmeasured} unmeasured (${spansText(m.unmeasuredSpans)}${m.fit !== undefined ? `, r=${m.fit.corr === null ? 'none' : m.fit.corr.toFixed(3)} < 0.9` : ''})`
      : '';
  const measured = m === undefined ? '' : `; tilt measured (${m.method}) on ${m.frames} frame(s): ${m.read} read, ${m.interpolated} interpolated${scaledPart}, ${m.held} held (held: ${heldSpans})${unmeasuredPart}`;
  const left = q.hipsInferred === undefined ? '' : `; ${q.hipsInferred.frames} frame(s) with an inferred hip not read (${q.hipsInferred.source})`;
  // rig-c/pose#295: the reference read off the pelvis track, named as the PELVIS line names it.
  const tr = q.tiltTrack;
  const fromTrack =
    tr === undefined
      ? ''
      : tr.declined.length === 0
        ? `; all ${q.frames.of} frames from the track`
        : `; ${tr.frames} of ${q.frames.of} frames from the track, the hip line on the ${q.frames.of - tr.frames} it declined (frames ${spansText(tr.declined)})`;
  const out = [
    t === null
      ? `hip tilt not read: ${q.tiltWhy}`
      : `hip tilt range (chain "${q.pelvis}", r_hip → l_hip, Spine degrees): reference ${f1(t.reference.range)}°${tr === undefined ? '' : ` from ${tr.source}`} (${sg(t.reference.min)}° … ${sg(t.reference.max)}°${over(q.frames.tilt)}${fromTrack}), rig ${f1(t.rig.range)}° (${sg(t.rig.min)}° … ${sg(t.rig.max)}°) — rig/reference ${f3(t.ratio)}${measured}${left}`,
  ];
  const w = q.sway;
  if (w === null) out.push('sway: the reference has no frame with both hips and both shoulders good; not measured');
  else {
    const ref = `reference ${f1(w.reference.range)} units = picture px × scale (${f3(w.reference.rangeSw)} shoulder widths${over(q.frames.sway)})`;
    if (w.rig === null) out.push(`sway, x-range of mid_hip − mid_shoulder: ${ref}; the rig has no mid-shoulder to read (no reach, no chains from r_shoulder and l_shoulder)`);
    else {
      const sw = w.rig.rangeSw === null ? 'no shoulder width' : `${f3(w.rig.rangeSw)} shoulder widths`;
      const ratioSw = w.ratioSw === null ? '' : `, ${f3(w.ratioSw)} in shoulder widths`;
      out.push(`sway, x-range of mid_hip − mid_shoulder: ${ref}, rig ${f1(w.rig.range)} units (${sw}; mid_hip = "${q.rigHip}", mid_shoulder = "${q.rigShoulder}") — rig/reference ${f3(w.ratio!)} in units${ratioSw}`);
      const c = w.carried;
      if (c !== undefined) {
        const origins = c.origins.map((o) => `"${o}"`).join(', ');
        out.push(`sway: the rig's ${f1(w.rig.range)} units include the pelvis track's turn — bone "${c.bone}" (keyed from ${c.source}) carries ${origins} over ${f1(c.carry)} units of x; the trunk alone (mid_shoulder about that origin) ${f1(c.trunk.range)} units — rig/reference ${c.ratio === null ? 'n/a' : f3(c.ratio)} in units`);
      }
    }
  }
  if (q.bounce !== undefined) {
    const fmt = (bm: BounceMetric) => `${bm.ratio === null ? 'n/a' : f3(bm.ratio)} (${f1(bm.rig)}/${f1(bm.reference)}u, r=${bm.corr === null ? 'none' : f3(bm.corr)})`;
    for (const b of q.bounce) {
      out.push(`bounce ${b.side} ${b.frames[0]}–${b.frames[1]} (detrended y sd, rig/reference): hip ${fmt(b.hip)}, neck ${fmt(b.neck)}, eyes − neck ${fmt(b.eyesNeck)}`);
    }
  }
  return out;
}
