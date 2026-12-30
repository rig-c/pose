import { type PoseSequence, type Joint } from './pose-model.ts';
import { type Body18 } from './joints.ts';
import { Problems } from './problems.ts';

/**
 * The one person the retarget follows: `wanted` when given, else the only id
 * the sequence contains. Frames where that person is absent carry no joints.
 */
export function personTrack(seq: PoseSequence, wanted: string | undefined, where: string): Array<Partial<Record<Body18, Joint>>> {
  const ids = [...new Set(seq.frames.flatMap((f) => f.people.map((q) => q.id)))].sort();
  const p = new Problems();
  let id = wanted;
  if (id === undefined) {
    if (ids.length === 1) id = ids[0];
    else if (ids.length === 0) p.add('POSE_PERSON', `${where} has no person on any of its ${seq.frames.length} frames`);
    else p.add('POSE_PERSON', `${where} holds ${ids.length} people (${ids.join(', ')}); name the one to follow with --person`);
  } else if (!ids.includes(id)) {
    p.add('POSE_PERSON', `--person "${id}" is not in ${where}; its people are ${ids.join(', ') || '(none)'}`);
  }
  p.throwIfAny();
  return seq.frames.map((f) => f.people.find((q) => q.id === id)?.joints ?? {});
}
