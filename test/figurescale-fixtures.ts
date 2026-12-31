import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { clean as cleanPose, type CleanParams } from '../src/clean.ts';
import { figureScaleLines, measureFigureScale } from '../src/figurescale.ts';
import { FIGURE_SCALE_SPEC, readFigureScaleRecord, writeFigureScaleRecord } from '../src/figurescalerecord.ts';
import { personTrack, readPoseSequence, writePoseSequence, type PoseSequence } from '../src/pose.ts';

export const ROOT = join(import.meta.dir, '..');

/** Two plateaus expose the median's actual extrema; all fixtures enter the real reader. */
export function fixture(scales: number[], camera = false): PoseSequence {
  return readPoseSequence(JSON.stringify({
    spec: 'rig-pose-sequence/1', space: { units: 'picture-px', origin: 'top-left', y: 'down' },
    width: 640, height: 480, source: 'synthetic trunk span, fixture for an advisory scale reading',
    ...(camera ? { camera: scales.map(() => ({ s: 1, tx: 0, ty: 0, inliers: 0 })) } : {}),
    frames: scales.map((scale, i) => ({ t: i / 24, people: [{ id: 'a', joints: {
      neck: { state: 'observed', score: 1, at: [200, 100] },
      r_shoulder: { state: 'observed', score: 1, at: [170, 100] },
      l_shoulder: { state: 'observed', score: 1, at: [230, 100] },
      r_hip: { state: 'observed', score: 1, at: [180, 100 + 100 * scale] },
      l_hip: { state: 'observed', score: 1, at: [220, 100 + 100 * scale] },
    } }] })),
  }), 'figure-scale fixture');
}
export const steps = (min: number) => [...Array<number>(8).fill(min), ...Array<number>(8).fill(1)];
export const measure = (seq: PoseSequence) => measureFigureScale(personTrack(seq, undefined, 'reader-checked fixture'));
export const warns = (seq: PoseSequence) => figureScaleLines(measure(seq), seq.camera !== undefined).some((l) => l.startsWith('CAMERA_UNDECLARED WARN:'));
export const reread = (seq: PoseSequence) => readPoseSequence(JSON.stringify(seq), 'edited fixture through real reader');
export const params = { loop: false, legs: 1, rest: 1, hold: 'off' } as const;
export const clean = (seq: PoseSequence, params: CleanParams, person?: string) => cleanPose(seq, params, person, 'reader-checked fixture');
export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
export function recordOf(c: ReturnType<typeof clean>, input = ''): string {
  return writeFigureScaleRecord({ spec: FIGURE_SCALE_SPEC, inputSHA256: sha256(input), sequenceSHA256: sha256(writePoseSequence(c.seq)), person: c.person, cameraDeclared: c.seq.camera !== undefined, figureScale: c.figureScale });
}
export const roundTrip = (c: ReturnType<typeof clean>) => readFigureScaleRecord(recordOf(c), 'sidecar round trip', c.seq.frames.length);

/** Preserve the actual double-valued pixel spans through the real input reader. */
function spanFixture(spans: number[]): PoseSequence {
  const seq = fixture(spans.map(() => 1));
  seq.frames.forEach((f, i) => {
    const j = f.people[0]!.joints;
    j.neck!.at = [0, 0];
    j.r_shoulder!.at = [-10, 0]; j.l_shoulder!.at = [10, 0];
    j.r_hip!.at = [-5, spans[i]!]; j.l_hip!.at = [5, spans[i]!];
  });
  return reread(seq);
}
const plateauSpans = (...spans: number[]) => spans.flatMap((v) => Array<number>(8).fill(v));
export const tiedMinimum = () => spanFixture(plateauSpans(65.40000000000013, 65.40000000000012, 260.6699999999979));
export const tiedMaximum = () => spanFixture(plateauSpans(260.66999999999786, 260.6699999999979, 260.6699999999979));
