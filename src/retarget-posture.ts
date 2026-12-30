import { type Chain } from './map.ts';
import type { SlotTrack } from './switch.ts';
import type { Hold } from './retarget-points.ts';
import type { HeadNodReading, MotionTrack, NodSkipped, PelvisReading, RetargetOptions, SliderTrack, TorsoAnchor } from './retarget-types.ts';
import { r3 } from './retarget-angles.ts';

/** rig-c/pose#288: the pelvis bone's source, from the chain, the track and the keys written. */
export function pelvisReadingOf(chain: Chain | null, given: RetargetOptions['pelvis'], track: ReadonlyArray<number | null> | null, fromTrack: string | null, tracks: ReadonlyArray<MotionTrack | SlotTrack | SliderTrack>): PelvisReading | null {
  if (chain === null && given === undefined) return null;
  const bone = chain?.bones[0] ?? null;
  const keys = bone === null ? null : tracks.find((tr): tr is MotionTrack => 'bone' in tr && tr.bone === bone && tr.property === 'rotate');
  const vs = keys === null || keys === undefined ? [] : keys.keys.map((k) => k.v[0]!);
  const swing = vs.length === 0 ? null : r3(Math.max(...vs) - Math.min(...vs));
  const n = vs.length;
  const declined: Array<[number, number]> = [];
  (track ?? []).forEach((v, i) => {
    if (v !== null) return;
    const last = declined[declined.length - 1];
    if (last !== undefined && last[1] === i - 1) last[1] = i;
    else declined.push([i, i]);
  });
  const onTrack = fromTrack === null ? 0 : (track ?? []).filter((v) => v !== null).length;
  return {
    source: fromTrack !== null ? given!.source : 'hip line',
    trackSource: given?.source ?? null,
    bone,
    chain: chain?.name ?? null,
    swing,
    track: onTrack,
    hipLine: bone === null ? 0 : n - onTrack,
    declined: given === undefined ? [] : declined,
  };
}

/**
 * The PELVIS line (rig-c/pose#288): where the pelvis bone's rotation came from and
 * its swing — "from <source>, swing N°", or "from hip line (no track)".
 */
export function pelvisLine(r: PelvisReading, frames: number): string {
  const spans = (rs: Array<[number, number]>) => rs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
  const where = r.bone === null ? '' : `bone "${r.bone}", chain "${r.chain}"`;
  if (r.bone === null) return `PELVIS: not keyed — the sequence carries a ${r.trackSource} track (${frames - r.declined.reduce((s, [a, b]) => s + b - a + 1, 0)} of ${frames} frames read) and the map has no pelvis chain (one bone, joints r_hip → l_hip); no bone turns with the pelvis`;
  const swing = r.swing === null ? '' : `, swing ${r.swing.toFixed(2)}°`;
  if (r.trackSource === null) return `PELVIS: from hip line (no track)${swing} (${where}; every frame from r_hip → l_hip)${anchorClause(r.anchor)}`;
  if (r.track === 0) return `PELVIS: from hip line (the ${r.trackSource} track read none of the ${frames} frames)${swing} (${where}; every frame from r_hip → l_hip)${anchorClause(r.anchor)}`;
  const rest = r.hipLine === 0 ? `all ${frames} frames from the track` : `${r.track} of ${frames} frames from the track, the hip line on the ${r.hipLine} it declined (frames ${spans(r.declined)})`;
  return `PELVIS: from ${r.source}${swing} (${where}; ${rest})${anchorClause(r.anchor)}`;
}

/** rig-c/pose#344: the PELVIS line's clause for the torso held over the pelvis. */
function anchorClause(a: TorsoAnchor | undefined): string {
  if (a === undefined) return '';
  return `; torso anchored (in-place ${a.gait}): bone "${a.bone}" keyed with the pelvis's counter, "${a.point}" carried on the drawn ${a.joint}'s sideways path about x ${a.x.toFixed(2)} (× ${a.factor.toFixed(4)}, the pelvis's rig ÷ drawn sway; ${a.neck.toFixed(2)} peak to peak, the counter ${a.sway.toFixed(2)}), the pelvis swaying under it`;
}

export function holdLine(h: Hold, times: readonly number[]): string {
  const span = h.from === h.to ? `frame ${h.from} (t=${times[h.from]!.toFixed(3)}s)` : `frames ${h.from}–${h.to} (t=${times[h.from]!.toFixed(3)}–${times[h.to]!.toFixed(3)}s)`;
  return `point "${h.point}" ${span}: ${h.why}; held frame ${h.source}'s value`;
}

export function formatNodLine(h: HeadNodReading | null, skipped: NodSkipped | null, pitch: boolean, headGain: number, pitchGain: number): string | null {
  if (h === null) return skipped === null ? null : `none on bone "${skipped.bone}" (chain "${skipped.chain}", r_eye → l_eye): ${skipped.why} — no translate keyed, nothing coupled into its rotate${pitch ? ' or the face pitch' : ''}`;
  const head = `bone "${h.bone}" (chain "${h.chain}", r_eye → l_eye)`;
  if (!h.keyed) return `${head}: the eyes do not move against the neck past the writer's 0.001 units — no translate keyed, nothing coupled`;
  const lo = Math.min(...h.clampedY);
  const hi = Math.max(...h.clampedY);
  const sign = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(3)}`;
  const window = h.window === 'in-place'
    ? 'window none (in-place): the baseline is frame 0, no clamp, nothing coupled'
    : `window ±${h.halfWin} frame(s) (0.5 s) running median, detrended, ${h.window === 'wrapped' ? 'wrapped on the loop' : 'cut at the clip\'s ends'}`;
  const clamped = h.residual.filter((r) => r !== 0).length;
  const clamp = h.window === 'in-place'
    ? ''
    : clamped === 0
      ? `; clamp ±${h.maxNod.toFixed(3)} units (2% of the neck's setup length) never acted, so nothing is coupled`
      : `; clamp ±${h.maxNod.toFixed(3)} units (2% of the neck's setup length) acted on ${clamped} frame(s), so the clamped nod is coupled in phase into bone "${h.bone}"'s rotate (+${headGain}°/unit)${pitch ? ` and the face pitch (+${pitchGain}°/unit)` : ''} on every frame`;
  return `${head}: translate y ${sign(lo)} … ${sign(hi)} units over ${h.clampedY.length} frame(s); ${window}${clamp}`;
}
