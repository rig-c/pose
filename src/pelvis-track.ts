import type { PelvisSource, PoseSequence } from './pose.ts';
import { DITHER_RADIUS, type Reading } from './pelvis-frame.ts';

/** Runs of one kind of decline, as the DECLINED lines group them: the first frame's reason, and whether the others' figures differ. */
export function declinedRuns(readings: Reading[]): Array<{ from: number; to: number; kind: string; why: string; same: boolean }> {
  const out: Array<{ from: number; to: number; kind: string; why: string; same: boolean }> = [];
  readings.forEach((r, i) => {
    if (!('why' in r)) return;
    const last = out[out.length - 1];
    if (last !== undefined && last.to === i - 1 && last.kind === r.kind) {
      last.to = i;
      last.same &&= last.why === r.why;
    } else out.push({ from: i, to: i, kind: r.kind, why: r.why, same: true });
  });
  return out;
}

/** How the waistband found its colour where it was not the midpoint's pixels as they are (rig-c/pose#293); empty when every frame read them. */
export function viaNote(readings: Reading[]): string {
  const ok = readings.flatMap((r) => ('tilt' in r ? [r] : []));
  const mean = ok.filter((r) => r.mean === true).length;
  const below = ok.filter((r) => r.below !== undefined).length;
  const parts: string[] = [];
  if (mean > 0) parts.push(`${mean} through the ${2 * DITHER_RADIUS + 1}×${2 * DITHER_RADIUS + 1} window mean (the garment's colour does not hold pixel by pixel: a dithered or paletted picture)`);
  if (below > 0) parts.push(`${below} with the colour found below the hips (up to ${Math.max(...ok.map((r) => r.below ?? 0)).toFixed(1)} px; the hips on the band's edge)`);
  const raised = ok.filter((r) => r.raised !== undefined);
  if (raised.length > 0) parts.push(`${raised.length} with the band's top read above the colour's edge in some columns (up to ${Math.max(...raised.map((r) => r.raised ?? 0))} columns: a strip too thin to carry the colour, read as its top line)`);
  return parts.length === 0 ? '' : `; of the frames read, ${parts.join(', ')}`;
}

/** The sequence with the track: the one person, `pelvisTilt` on every frame, `pelvisSource`. */
export function withPelvis(seq: PoseSequence, person: string, tilt: ReadonlyArray<number | null>, source: PelvisSource): PoseSequence {
  if (tilt.length !== seq.frames.length) throw new Error(`PELVIS_TRACK: got ${tilt.length} tilts for ${seq.frames.length} frames`);
  for (const [i, value] of tilt.entries()) {
    if (value !== null && !Number.isFinite(value)) throw new Error(`PELVIS_TRACK: frame ${i} tilt is ${value}, expected finite degrees or null`);
  }
  return {
    ...seq,
    pelvisSource: source,
    frames: seq.frames.map((f, i) => ({ t: f.t, people: f.people.filter((q) => q.id === person), pelvisTilt: tilt[i] ?? null })),
  };
}
