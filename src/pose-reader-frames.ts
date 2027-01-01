import type { Person, PoseFrame } from './pose-model.ts';
import { type SequenceVersion, omitUnreadKey } from './pose-reader-document.ts';
import { readDepth, readJoints } from './pose-reader-fields.ts';
import { type Problems, isObject, typeName, refuseUnknownKeys } from './problems.ts';

function readPeople(p: Problems, fw: string, raw: unknown, i: number, note: string): Person[] {
  const people: Person[] = [];
  if (!Array.isArray(raw)) {
    p.add('POSE_PEOPLE', `${fw} "people" is ${typeName(raw)}; it must be an array (empty when nobody was found)`);
  } else {
    const ids = new Set<string>();
    raw.forEach((person: unknown, j: number) => {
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
  return people;
}

export function readFrames(p: Problems, where: string, doc: Record<string, unknown>, version: SequenceVersion): PoseFrame[] {
  const { pelvisKnown, depthKnown, note, minorKey } = version;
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
        refuseUnknownKeys(p, 'POSE_KEYS', fw, omitUnreadKey(omitUnreadKey(f, 'pelvisTilt', pelvisKnown), 'depth', depthKnown), [...(pelvisKnown ? ['t', 'people', 'pelvisTilt'] : ['t', 'people']), ...(depthKnown ? ['depth'] : [])], note);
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
        const people = readPeople(p, fw, f.people, i, note);
        frames.push({ t: typeof t === 'number' ? t : NaN, people, ...(pelvisTilt !== undefined ? { pelvisTilt } : {}), ...(depth !== undefined ? { depth } : {}) });
      });
      const framesText = (fs: number[]) => `${where} ${fs.length === 1 ? `frames[${fs[0]}]` : `${fs.length} frames (${fs[0]}–${fs[fs.length - 1]})`}`;
      if (minorFrames.length > 0) minorKey('pelvisTilt', framesText(minorFrames));
      if (depthFrames.length > 0) minorKey('depth', framesText(depthFrames));
    }
  }
  return frames;
}
