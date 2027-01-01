import { POSE_SPEC, POSE_SPEC_FRAMES0, POSE_MINOR, POSE_SPEC_DEPTH, POSE_SPEC_PELVIS, POSE_SPACE, TRAVEL_IN_PLACE } from './pose-model.ts';
import { type Problems, typeName, refuseUnknownKeys } from './problems.ts';

const TOP_KEYS = ['spec', 'space', 'width', 'height', 'source', 'frames'];

const OPTIONAL_KEYS = ['cameraSource', 'camera', 'cleaned', 'travel'];

const FRAMES0_SPACE = { units: 'painting-px', origin: 'top-left', y: 'down' } as const;

export interface SequenceVersion {
  pelvisKnown: boolean;
  depthKnown: boolean;
  note: string;
  minorKey(key: 'pelvisSource' | 'pelvisTilt' | 'depth', on: string): void;
}

/** Cap the diagnostic traversal for malformed metadata. The reader still reports its type and checks the rest of the document. */
function hasDeepMetadata(value: unknown, remaining: number): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (remaining === 0) return true;
  return Object.values(value).some(child => hasDeepMetadata(child, remaining - 1));
}

function metadataText(value: unknown): string {
  return hasDeepMetadata(value, 32) ? typeName(value) : JSON.stringify(value) ?? typeName(value);
}

/** Leave keys from a later minor to the specific spec diagnostic. */
export function omitUnreadKey(obj: Record<string, unknown>, key: string, known: boolean): Record<string, unknown> {
  return known || !(key in obj) ? obj : Object.fromEntries(Object.entries(obj).filter(([name]) => name !== key));
}

export function readDocument(p: Problems, where: string, doc: Record<string, unknown>): SequenceVersion {
  const frames0 = doc.spec === POSE_SPEC_FRAMES0;
  // rig-c/pose#288: the minor the file says it was written as; a newer one is read, and what it adds is refused naming it.
  const minor = frames0 ? 0 : minorOf(doc.spec);
  const note = minor !== null && minor > POSE_MINOR ? `; the file says it was written as ${metadataText(doc.spec)}, a newer minor than this reader's "${POSE_SPEC_DEPTH}" — read it with a rig-pose that reads that minor` : '';
  const pelvisKnown = minor !== null && minor >= 1;
  // rig-c/pose#281: depth is minor 2's.
  const depthKnown = minor !== null && minor >= 2;
  /** A key of a later minor in a file that says an earlier one: one line naming the minor, not an unknown key. */
  const minorKey: SequenceVersion['minorKey'] = (key, on) => (key === 'depth'
    ? p.add('POSE_SPEC', `${on} carries "depth", a key of "${POSE_SPEC_DEPTH}", and the file says ${metadataText(doc.spec)}; a sequence carrying depth is written as "${POSE_SPEC_DEPTH}" (rig-pose clean --depth)`)
    : p.add('POSE_SPEC', `${on} carries ${JSON.stringify(key)}, a key of "${POSE_SPEC_PELVIS}", and the file says ${metadataText(doc.spec)}; a sequence carrying the pelvis track is written as "${POSE_SPEC_PELVIS}" (rig-pose pelvis)`));
  if (!pelvisKnown && 'pelvisSource' in doc) minorKey('pelvisSource', where);
  refuseUnknownKeys(p, 'POSE_KEYS', where, omitUnreadKey(doc, 'pelvisSource', pelvisKnown), frames0 ? [...TOP_KEYS, ...OPTIONAL_KEYS, 'fps'] : [...TOP_KEYS, ...OPTIONAL_KEYS, ...(pelvisKnown ? ['pelvisSource'] : [])], note);
  for (const k of TOP_KEYS) if (!(k in doc)) p.add('POSE_KEYS', `${where} has no "${k}"; a ${POSE_SPEC} document carries ${TOP_KEYS.join(', ')}`);
  if ('spec' in doc && minor === null) p.add('POSE_SPEC', `${where} "spec" is ${typeName(doc.spec)}; this reader reads "${POSE_SPEC}" and its minors ("${POSE_SPEC_PELVIS}", "${POSE_SPEC_DEPTH}"; a newer minor is read, and a key it adds is refused naming it), and the older name "${POSE_SPEC_FRAMES0}"`);
  const space = frames0 ? FRAMES0_SPACE : POSE_SPACE;
  const spaceText = 'space' in doc ? metadataText(doc.space) : undefined;
  if (spaceText !== undefined && spaceText !== JSON.stringify(space)) {
    p.add('POSE_SPACE', `${where} "space" is ${spaceText}; for "${frames0 ? POSE_SPEC_FRAMES0 : POSE_SPEC}" it must be exactly ${JSON.stringify(space)}`);
  }
  if (frames0 && 'fps' in doc && !(typeof doc.fps === 'number' && Number.isFinite(doc.fps) && doc.fps > 0)) p.add('POSE_FPS', `${where} "fps" is ${typeName(doc.fps)}; it must be a positive number (each frame's "t" is the time read)`);
  for (const k of ['width', 'height'] as const) {
    if (k in doc && !(Number.isInteger(doc[k]) && (doc[k] as number) > 0)) p.add('POSE_SIZE', `${where} "${k}" is ${typeName(doc[k])}; it must be a positive integer (picture pixels)`);
  }
  if ('source' in doc && (typeof doc.source !== 'string' || doc.source.trim() === '')) p.add('POSE_SOURCE', `${where} "source" is ${typeName(doc.source)}; it must say what produced the file`);
  return { pelvisKnown, depthKnown, note, minorKey };
}

export function checkCameraSourceAndTravel(p: Problems, where: string, doc: Record<string, unknown>): void {
  if ('cameraSource' in doc) {
    if (typeof doc.cameraSource !== 'string' || doc.cameraSource.trim() === '') p.add('POSE_CAMERA_SOURCE', `${where} "cameraSource" is ${typeName(doc.cameraSource)}; it must be a non-empty string saying where the camera came from ("tracked", "hand-labelled, N keys")`);
    else if (!('camera' in doc)) p.add('POSE_CAMERA_SOURCE', `${where} has "cameraSource" ${JSON.stringify(doc.cameraSource)} and no "camera"; it states where a camera came from, so it needs one`);
  }
  if ('travel' in doc && doc.travel !== TRAVEL_IN_PLACE) p.add('POSE_TRAVEL', `${where} "travel" is ${typeName(doc.travel)}; the one value is "${TRAVEL_IN_PLACE}" (a gait filmed without the figure travelling), and without the key the picture's travel is the figure's`);
}

/** The minor a sequence's spec names: 0 for "rig-pose-sequence/1", N for "rig-pose-sequence/1.N"; null for anything else. */
function minorOf(spec: unknown): number | null {
  if (spec === POSE_SPEC) return 0;
  const m = typeof spec === 'string' ? /^rig-pose-sequence\/1\.([1-9]\d{0,5})$/.exec(spec) : null;
  return m === null ? null : Number(m[1]);
}
