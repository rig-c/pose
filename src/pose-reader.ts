import {
  type PoseSequence,
  POSE_SPEC,
  POSE_SPEC_FRAMES0,
  POSE_MINOR,
  POSE_SPEC_DEPTH,
  POSE_SPEC_PELVIS,
  POSE_SPACE,
  type PoseFrame,
  type Person,
  type PelvisSource,
  PELVIS_SOURCES,
  TRAVEL_IN_PLACE,
  type FrameDepth,
  DEPTH_SEGMENT_NAMES,
  DEPTH_SOURCES,
  type DepthSegment,
  type DepthSource,
  type CameraFrame,
  type Joint,
  STATES,
  type JointState,
} from './pose-model.ts';
import { parseJson, Problems, isObject, typeName, refuseUnknownKeys } from './problems.ts';
import { readCleaned } from './pose-record.ts';
import { type Body18, isBody18, BODY18 } from './joints.ts';

const TOP_KEYS = ['spec', 'space', 'width', 'height', 'source', 'frames'];

const OPTIONAL_KEYS = ['cameraSource', 'camera', 'cleaned', 'travel'];

const CAMERA_KEYS = ['s', 'tx', 'ty', 'inliers'];

const FRAMES0_SPACE = { units: 'painting-px', origin: 'top-left', y: 'down' } as const;

/** Read and check a pose sequence; every problem is collected and thrown once. */
export function readPoseSequence(text: string, where: string): PoseSequence {
  const doc = parseJson(text, where, 'POSE_JSON');
  const p = new Problems();
  if (!isObject(doc)) {
    p.add('POSE_SHAPE', `${where} is ${typeName(doc)}; a ${POSE_SPEC} document is an object`);
    p.throwIfAny();
    throw new Error('unreachable');
  }
  const frames0 = doc.spec === POSE_SPEC_FRAMES0;
  // rig-c/pose#288: the minor the file says it was written as; a newer one is read, and what it adds is refused naming it.
  const minor = frames0 ? 0 : minorOf(doc.spec);
  const note = minor !== null && minor > POSE_MINOR ? `; the file says it was written as ${JSON.stringify(doc.spec)}, a newer minor than this reader's "${POSE_SPEC_DEPTH}" — read it with a rig-pose that reads that minor` : '';
  const pelvisKnown = minor !== null && minor >= 1;
  // rig-c/pose#281: depth is minor 2's.
  const depthKnown = minor !== null && minor >= 2;
  /** A key of a later minor in a file that says an earlier one: one line naming the minor, not an unknown key. */
  const minorKey = (key: string, on: string) => (key === 'depth'
    ? p.add('POSE_SPEC', `${on} carries "depth", a key of "${POSE_SPEC_DEPTH}", and the file says ${JSON.stringify(doc.spec)}; a sequence carrying depth is written as "${POSE_SPEC_DEPTH}" (rig-pose clean --depth)`)
    : p.add('POSE_SPEC', `${on} carries ${JSON.stringify(key)}, a key of "${POSE_SPEC_PELVIS}", and the file says ${JSON.stringify(doc.spec)}; a sequence carrying the pelvis track is written as "${POSE_SPEC_PELVIS}" (rig-pose pelvis)`));
  const without = (o: Record<string, unknown>, key: string) => (pelvisKnown || !(key in o) ? o : Object.fromEntries(Object.entries(o).filter(([k]) => k !== key)));
  const withoutDepth = (o: Record<string, unknown>) => (depthKnown || !('depth' in o) ? o : Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'depth')));
  if (!pelvisKnown && 'pelvisSource' in doc) minorKey('pelvisSource', where);
  refuseUnknownKeys(p, 'POSE_KEYS', where, without(doc, 'pelvisSource'), frames0 ? [...TOP_KEYS, ...OPTIONAL_KEYS, 'fps'] : [...TOP_KEYS, ...OPTIONAL_KEYS, ...(pelvisKnown ? ['pelvisSource'] : [])], note);
  for (const k of TOP_KEYS) if (!(k in doc)) p.add('POSE_KEYS', `${where} has no "${k}"; a ${POSE_SPEC} document carries ${TOP_KEYS.join(', ')}`);
  if ('spec' in doc && minor === null) p.add('POSE_SPEC', `${where} "spec" is ${typeName(doc.spec)}; this reader reads "${POSE_SPEC}" and its minors ("${POSE_SPEC_PELVIS}", "${POSE_SPEC_DEPTH}"; a newer minor is read, and a key it adds is refused naming it), and the older name "${POSE_SPEC_FRAMES0}"`);
  const space = frames0 ? FRAMES0_SPACE : POSE_SPACE;
  if ('space' in doc && JSON.stringify(doc.space) !== JSON.stringify(space)) {
    p.add('POSE_SPACE', `${where} "space" is ${JSON.stringify(doc.space)}; for "${frames0 ? POSE_SPEC_FRAMES0 : POSE_SPEC}" it must be exactly ${JSON.stringify(space)}`);
  }
  if (frames0 && 'fps' in doc && !(typeof doc.fps === 'number' && Number.isFinite(doc.fps) && doc.fps > 0)) p.add('POSE_FPS', `${where} "fps" is ${typeName(doc.fps)}; it must be a positive number (each frame's "t" is the time read)`);
  for (const k of ['width', 'height'] as const) {
    if (k in doc && !(Number.isInteger(doc[k]) && (doc[k] as number) > 0)) p.add('POSE_SIZE', `${where} "${k}" is ${typeName(doc[k])}; it must be a positive integer (picture pixels)`);
  }
  if ('source' in doc && (typeof doc.source !== 'string' || doc.source.trim() === '')) p.add('POSE_SOURCE', `${where} "source" is ${typeName(doc.source)}; it must say what produced the file`);
  const frames: PoseFrame[] = [];
  if ('frames' in doc) {
    if (!Array.isArray(doc.frames) || doc.frames.length === 0) {
      p.add('POSE_FRAMES', `${where} "frames" is ${typeName(doc.frames)}; it must be a non-empty array`);
    } else {
      let lastT = -Infinity;
      const minorFrames: number[] = [];
      const depthFrames: number[] = [];
      doc.frames.forEach((f: unknown, i: number) => {
        const fw = `${where} frames[${i}]`;
        if (!isObject(f)) {
          p.add('POSE_FRAME_SHAPE', `${fw} is ${typeName(f)}; a frame is { t, people }`);
          return;
        }
        if (!pelvisKnown && 'pelvisTilt' in f) minorFrames.push(i);
        if (!depthKnown && 'depth' in f) depthFrames.push(i);
        refuseUnknownKeys(p, 'POSE_KEYS', fw, withoutDepth(without(f, 'pelvisTilt')), [...(pelvisKnown ? ['t', 'people', 'pelvisTilt'] : ['t', 'people']), ...(depthKnown ? ['depth'] : [])], note);
        const depth = depthKnown && 'depth' in f ? readDepth(p, fw, f.depth) : undefined;
        let pelvisTilt: number | null | undefined;
        if (pelvisKnown && 'pelvisTilt' in f) {
          const v = f.pelvisTilt;
          if (v === null || (typeof v === 'number' && Number.isFinite(v) && v > -180 && v <= 180)) pelvisTilt = v;
          else p.add('POSE_PELVIS', `${fw} "pelvisTilt" is ${typeName(v)}; it must be Spine degrees in (-180, 180] (the direction r_hip → l_hip, counter-clockwise, y up), or null where the reading declined the frame`);
        }
        const t = f.t;
        if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) {
          p.add('POSE_TIME', `${fw} "t" is ${typeName(t)}; it must be a finite number of seconds ≥ 0`);
        } else if (t <= lastT) {
          p.add('POSE_TIME', `${fw} "t" is ${t}s, not after frame ${i - 1}'s ${lastT}s; times must strictly increase`);
        }
        if (typeof t === 'number' && Number.isFinite(t)) lastT = Math.max(lastT, t);
        const people: Person[] = [];
        if (!Array.isArray(f.people)) {
          p.add('POSE_PEOPLE', `${fw} "people" is ${typeName(f.people)}; it must be an array (empty when nobody was found)`);
        } else {
          const ids = new Set<string>();
          f.people.forEach((person: unknown, j: number) => {
            const pw = `${fw} people[${j}]`;
            if (!isObject(person)) {
              p.add('POSE_PERSON_SHAPE', `${pw} is ${typeName(person)}; a person is { id, joints }`);
              return;
            }
            refuseUnknownKeys(p, 'POSE_KEYS', pw, person, ['id', 'joints'], note);
            if (typeof person.id !== 'string' || person.id === '') {
              p.add('POSE_PERSON_ID', `${pw} "id" is ${typeName(person.id)}; it must be a non-empty string`);
              return;
            }
            if (ids.has(person.id)) p.add('POSE_PERSON_ID', `${pw} "id" "${person.id}" appears twice in frame ${i}`);
            ids.add(person.id);
            people.push({ id: person.id, joints: readJoints(p, pw, person.joints, note) });
          });
        }
        frames.push({ t: typeof t === 'number' ? t : NaN, people, ...(pelvisTilt !== undefined ? { pelvisTilt } : {}), ...(depth !== undefined ? { depth } : {}) });
      });
      const framesText = (fs: number[]) => `${where} ${fs.length === 1 ? `frames[${fs[0]}]` : `${fs.length} frames (${fs[0]}–${fs[fs.length - 1]})`}`;
      if (minorFrames.length > 0) minorKey('pelvisTilt', framesText(minorFrames));
      if (depthFrames.length > 0) minorKey('depth', framesText(depthFrames));
    }
  }
  let pelvisSource: PelvisSource | undefined;
  if (pelvisKnown && 'pelvisSource' in doc) {
    if (typeof doc.pelvisSource === 'string' && (PELVIS_SOURCES as readonly string[]).includes(doc.pelvisSource)) pelvisSource = doc.pelvisSource as PelvisSource;
    else p.add('POSE_PELVIS', `${where} "pelvisSource" is ${typeName(doc.pelvisSource)}; it must be one of ${PELVIS_SOURCES.map((x) => `"${x}"`).join(', ')} (where every frame's "pelvisTilt" came from)`);
  }
  if (pelvisKnown && Array.isArray(doc.frames)) {
    const carry = doc.frames.map((f: unknown) => isObject(f) && 'pelvisTilt' in f);
    const lacking = carry.flatMap((c: boolean, i: number) => (c ? [] : [i]));
    if ('pelvisSource' in doc && lacking.length > 0) p.add('POSE_PELVIS', `${where} has "pelvisSource" and frame(s) ${spansText(lacking)} carry no "pelvisTilt"; with a pelvis track every frame carries one (null where the reading declined it)`);
    if (!('pelvisSource' in doc) && lacking.length < carry.length) p.add('POSE_PELVIS', `${where} has "pelvisTilt" on ${carry.length - lacking.length} frame(s) and no "pelvisSource"; a pelvis track says where it came from (${PELVIS_SOURCES.join(', ')})`);
    if ('pelvisSource' in doc) {
      const ids = [...new Set(frames.flatMap((f) => f.people.map((q) => q.id)))].sort();
      if (ids.length > 1) p.add('POSE_PELVIS', `${where} carries a pelvis track and ${ids.length} people (${ids.join(', ')}); the track is one figure's, so the sequence holds one person (rig-pose pelvis --person writes only that one)`);
    }
  }
  if (depthKnown && Array.isArray(doc.frames)) {
    const carry = doc.frames.map((f: unknown) => isObject(f) && 'depth' in f);
    const lacking = carry.flatMap((c: boolean, i: number) => (c ? [] : [i]));
    if (lacking.length > 0 && lacking.length < carry.length) p.add('POSE_DEPTH', `${where} has "depth" on ${carry.length - lacking.length} frame(s) and none on frame(s) ${spansText(lacking)}; a sequence with depth carries it on every frame (an empty object where no segment is placed)`);
    if (lacking.length < carry.length) {
      const ids = [...new Set(frames.flatMap((f) => f.people.map((q) => q.id)))].sort();
      if (ids.length > 1) p.add('POSE_DEPTH', `${where} carries depth and ${ids.length} people (${ids.join(', ')}); the depth is one figure's, so the sequence holds one person (rig-pose clean writes only the one it cleaned)`);
    }
  }
  const camera = 'camera' in doc ? readCamera(p, where, doc.camera, Array.isArray(doc.frames) ? doc.frames.length : null, note) : undefined;
  if ('cameraSource' in doc) {
    if (typeof doc.cameraSource !== 'string' || doc.cameraSource.trim() === '') p.add('POSE_CAMERA_SOURCE', `${where} "cameraSource" is ${typeName(doc.cameraSource)}; it must be a non-empty string saying where the camera came from ("tracked", "hand-labelled, N keys")`);
    else if (!('camera' in doc)) p.add('POSE_CAMERA_SOURCE', `${where} has "cameraSource" ${JSON.stringify(doc.cameraSource)} and no "camera"; it states where a camera came from, so it needs one`);
  }
  if ('travel' in doc && doc.travel !== TRAVEL_IN_PLACE) p.add('POSE_TRAVEL', `${where} "travel" is ${typeName(doc.travel)}; the one value is "${TRAVEL_IN_PLACE}" (a gait filmed without the figure travelling), and without the key the picture's travel is the figure's`);
  const cleaned = 'cleaned' in doc ? readCleaned(p, where, doc.cleaned, Array.isArray(doc.frames) ? doc.frames.length : null, pelvisKnown, note, depthKnown) : undefined;
  if (depthKnown) {
    // rig-c/pose#281: "derived" depth is clean's, and clean records the gait it read it for; "measured" is a 3D detector's.
    const sources = new Set(frames.flatMap((f) => Object.values(f.depth ?? {}).map((d) => d.source)));
    const recorded = isObject(doc.cleaned) && isObject(doc.cleaned.params) && 'depth' in doc.cleaned.params;
    if (sources.size > 1) p.add('POSE_DEPTH', `${where} carries "derived" and "measured" depth together; a sequence's depth comes from one source — clean --depth derives it, a 3D detector measures it`);
    else if (sources.has('derived') && !recorded) p.add('POSE_DEPTH', `${where} carries "derived" depth and ${'cleaned' in doc ? 'its "cleaned" record has no "params" "depth"' : 'no "cleaned" record'}; derived depth is written by rig-pose clean --depth walk|run, which records the gait it was read for`);
    if (recorded && cleaned !== undefined && frames.some((f) => f.depth === undefined || Object.values(f.depth).some((d) => d.source !== 'derived'))) p.add('POSE_DEPTH', `${where} "cleaned" "params" has "depth" and the frames do not all carry derived depth; the record says clean derived it on every frame`);
  }
  if (cleaned !== undefined && pelvisKnown) {
    const hasPelvis = isObject(doc.cleaned) && isObject(doc.cleaned.params) && 'pelvis' in doc.cleaned.params;
    if ('pelvisSource' in doc && !hasPelvis) p.add('POSE_PELVIS', `${where} carries a pelvis track and its "cleaned" record has no "params" "pelvis"; clean smooths the track and records it, so the track was added after clean — run rig-pose pelvis before rig-pose clean`);
    if (!('pelvisSource' in doc) && hasPelvis) p.add('POSE_PELVIS', `${where} "cleaned" "params" has "pelvis" and the sequence no "pelvisSource"; the record says clean smoothed a pelvis track the frames do not carry`);
  }
  p.throwIfAny();
  const cameraSource = typeof doc.cameraSource === 'string' ? doc.cameraSource : undefined;
  return { spec: POSE_SPEC, space: POSE_SPACE, width: doc.width as number, height: doc.height as number, source: doc.source as string, ...(cameraSource !== undefined ? { cameraSource } : {}), ...(camera !== undefined ? { camera } : {}), ...(cleaned !== undefined ? { cleaned } : {}), ...(doc.travel === TRAVEL_IN_PLACE ? { travel: TRAVEL_IN_PLACE } : {}), ...(pelvisSource !== undefined ? { pelvisSource } : {}), frames };
}

/** rig-c/pose#281: a frame's `depth` — `{ "<segment>": { ratio, sign, source } }`, every part refused by name. */
function readDepth(p: Problems, fw: string, d: unknown): FrameDepth | undefined {
  const dw = `${fw} "depth"`;
  if (!isObject(d)) {
    p.add('POSE_DEPTH', `${dw} is ${typeName(d)}; it must be an object keyed by limb segment (${DEPTH_SEGMENT_NAMES.join(', ')}), each { ratio, sign, source }`);
    return undefined;
  }
  const out: FrameDepth = {};
  for (const [name, v] of Object.entries(d)) {
    const sw = `${dw} "${name}"`;
    if (!(DEPTH_SEGMENT_NAMES as readonly string[]).includes(name)) {
      p.add('POSE_DEPTH', `${dw} names ${JSON.stringify(name)}; the segments are ${DEPTH_SEGMENT_NAMES.join(', ')}`);
      continue;
    }
    if (!isObject(v)) {
      p.add('POSE_DEPTH', `${sw} is ${typeName(v)}; it must be { ratio, sign, source }`);
      continue;
    }
    refuseUnknownKeys(p, 'POSE_DEPTH', sw, v, ['ratio', 'sign', 'source']);
    let ok = true;
    for (const k of ['ratio', 'sign', 'source']) if (!(k in v)) {
      p.add('POSE_DEPTH', `${sw} has no "${k}"; a segment's depth is { ratio, sign, source }`);
      ok = false;
    }
    if ('ratio' in v && !(typeof v.ratio === 'number' && Number.isFinite(v.ratio) && v.ratio >= 0)) {
      p.add('POSE_DEPTH', `${sw} "ratio" is ${typeName(v.ratio)}; it must be a finite number ≥ 0 (the segment's drawn length ÷ its rest length)`);
      ok = false;
    }
    if ('sign' in v && v.sign !== -1 && v.sign !== 0 && v.sign !== 1) {
      p.add('POSE_DEPTH', `${sw} "sign" is ${typeName(v.sign)}; it must be 1 (the distal joint nearer the camera), -1 (farther) or 0 (flat, or not decided)`);
      ok = false;
    }
    if ('source' in v && !(typeof v.source === 'string' && (DEPTH_SOURCES as readonly string[]).includes(v.source))) {
      p.add('POSE_DEPTH', `${sw} "source" is ${typeName(v.source)}; it must be "derived" (clean --depth, from the picture's lengths) or "measured" (a 3D detector)`);
      ok = false;
    }
    if (ok) out[name as DepthSegment] = { ratio: v.ratio as number, sign: v.sign as -1 | 0 | 1, source: v.source as DepthSource };
  }
  return out;
}

/** The minor a sequence's spec names: 0 for "rig-pose-sequence/1", N for "rig-pose-sequence/1.N"; null for anything else. */
function minorOf(spec: unknown): number | null {
  if (spec === POSE_SPEC) return 0;
  const m = typeof spec === 'string' ? /^rig-pose-sequence\/1\.([1-9]\d{0,5})$/.exec(spec) : null;
  return m === null ? null : Number(m[1]);
}

/** Frame indices as runs: "3, 5–9". */
function spansText(fs: readonly number[]): string {
  const out: Array<[number, number]> = [];
  for (const f of fs) {
    const last = out[out.length - 1];
    if (last !== undefined && f === last[1] + 1) last[1] = f;
    else out.push([f, f]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}

/** `camera`: one `{ s > 0, tx, ty, inliers ≥ 0 }` per frame, as many as `frames`. */
function readCamera(p: Problems, where: string, camera: unknown, frames: number | null, note: string): CameraFrame[] {
  const out: CameraFrame[] = [];
  if (!Array.isArray(camera)) {
    p.add('POSE_CAMERA', `${where} "camera" is ${typeName(camera)}; it must be an array with one { s, tx, ty, inliers } per frame`);
    return out;
  }
  if (frames !== null && camera.length !== frames) p.add('POSE_CAMERA', `${where} "camera" has ${camera.length} entr${camera.length === 1 ? 'y' : 'ies'} and "frames" ${frames}; it must have one per frame`);
  camera.forEach((c: unknown, i: number) => {
    const cw = `${where} camera[${i}]`;
    if (!isObject(c)) {
      p.add('POSE_CAMERA', `${cw} is ${typeName(c)}; a camera entry is { s, tx, ty, inliers }`);
      return;
    }
    refuseUnknownKeys(p, 'POSE_CAMERA', cw, c, CAMERA_KEYS, note);
    let ok = true;
    for (const k of CAMERA_KEYS) if (!(k in c)) {
      p.add('POSE_CAMERA', `${cw} has no "${k}"; a camera entry carries ${CAMERA_KEYS.join(', ')}`);
      ok = false;
    }
    const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    if ('s' in c && !(finite(c.s) && c.s > 0)) {
      p.add('POSE_CAMERA', `${cw} "s" is ${typeName(c.s)}; the scale must be a finite number > 0`);
      ok = false;
    }
    for (const k of ['tx', 'ty'] as const) if (k in c && !finite(c[k])) {
      p.add('POSE_CAMERA', `${cw} "${k}" is ${typeName(c[k])}; it must be a finite number of picture px`);
      ok = false;
    }
    if ('inliers' in c && !(Number.isInteger(c.inliers) && (c.inliers as number) >= 0)) {
      p.add('POSE_CAMERA', `${cw} "inliers" is ${typeName(c.inliers)}; it must be an integer ≥ 0`);
      ok = false;
    }
    if (ok) out.push({ s: c.s as number, tx: c.tx as number, ty: c.ty as number, inliers: c.inliers as number });
  });
  return out;
}

function readJoints(p: Problems, pw: string, joints: unknown, note: string): Partial<Record<Body18, Joint>> {
  const out: Partial<Record<Body18, Joint>> = {};
  if (!isObject(joints)) {
    p.add('POSE_JOINTS', `${pw} "joints" is ${typeName(joints)}; it must be an object keyed by body-18 joint names`);
    return out;
  }
  for (const [name, j] of Object.entries(joints)) {
    const jw = `${pw} joint "${name}"`;
    if (!isBody18(name)) {
      p.add('POSE_JOINT_NAME', `${pw} names joint "${name}", which body-18 does not have; the joints are ${BODY18.join(', ')}`);
      continue;
    }
    if (!isObject(j)) {
      p.add('POSE_JOINT_SHAPE', `${jw} is ${typeName(j)}; a joint is { state, at?, score? }`);
      continue;
    }
    refuseUnknownKeys(p, 'POSE_KEYS', jw, j, ['state', 'at', 'score'], note);
    const state = j.state;
    if (typeof state !== 'string' || !(STATES as readonly string[]).includes(state)) {
      p.add('POSE_JOINT_STATE', `${jw} "state" is ${typeName(state)}; it must be one of ${STATES.join(', ')}`);
      continue;
    }
    const joint: Joint = { state: state as JointState };
    if ('at' in j) {
      const at = j.at;
      if (state === 'missing') {
        p.add('POSE_JOINT_AT', `${jw} is "missing" and carries "at"; a missing joint has no position`);
      } else if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => typeof v === 'number' && Number.isFinite(v))) {
        p.add('POSE_JOINT_AT', `${jw} "at" is ${typeName(at)}; it must be [x, y] in picture pixels`);
      } else {
        joint.at = [at[0] as number, at[1] as number];
      }
    } else if (state === 'observed') {
      p.add('POSE_JOINT_AT', `${jw} is "observed" and has no "at"; an observed joint has a position`);
    } else if (state === 'inferred') {
      p.add('POSE_JOINT_AT', `${jw} is "inferred" and has no "at"; an inferred joint is a position the detector supplied but did not see, so it has one`);
    }
    if ('score' in j) {
      if (typeof j.score !== 'number' || !Number.isFinite(j.score)) p.add('POSE_JOINT_SCORE', `${jw} "score" is ${typeName(j.score)}; it must be a finite number`);
      else joint.score = j.score;
    }
    out[name] = joint;
  }
  return out;
}
