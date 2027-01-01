import { type PoseSequence, POSE_SPEC, POSE_SPACE, TRAVEL_IN_PLACE } from './pose-model.ts';
import { checkCameraSourceAndTravel, readDocument } from './pose-reader-document.ts';
import { readCamera } from './pose-reader-fields.ts';
import { readFrames } from './pose-reader-frames.ts';
import { checkTrackProvenance, readFrameTracks } from './pose-reader-tracks.ts';
import { readCleaned } from './pose-record.ts';
import { parseJson, Problems, isObject, typeName } from './problems.ts';

/** Read and check a pose sequence; every problem is collected and thrown once. */
export function readPoseSequence(text: string, where: string): PoseSequence {
  const doc = parseJson(text, where, 'POSE_JSON');
  const p = new Problems();
  if (!isObject(doc)) {
    p.add('POSE_SHAPE', `${where} is ${typeName(doc)}; a ${POSE_SPEC} document is an object`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  const version = readDocument(p, where, doc);
  const frames = readFrames(p, where, doc, version);
  const pelvisSource = readFrameTracks(p, where, doc, frames, version);
  const frameCount = Array.isArray(doc.frames) ? doc.frames.length : null;
  const camera = 'camera' in doc ? readCamera(p, where, doc.camera, frameCount, version.note) : undefined;
  checkCameraSourceAndTravel(p, where, doc);
  const cleaned = 'cleaned' in doc ? readCleaned(p, where, doc.cleaned, frameCount, version.pelvisKnown, version.note, version.depthKnown) : undefined;
  checkTrackProvenance(p, where, doc, frames, cleaned, version);
  p.throwIfAny();
  const cameraSource = typeof doc.cameraSource === 'string' ? doc.cameraSource : undefined;
  return { spec: POSE_SPEC, space: POSE_SPACE, width: doc.width as number, height: doc.height as number, source: doc.source as string, ...(cameraSource !== undefined ? { cameraSource } : {}), ...(camera !== undefined ? { camera } : {}), ...(cleaned !== undefined ? { cleaned } : {}), ...(doc.travel === TRAVEL_IN_PLACE ? { travel: TRAVEL_IN_PLACE } : {}), ...(pelvisSource !== undefined ? { pelvisSource } : {}), frames };
}
