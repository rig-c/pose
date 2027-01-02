import { Usage, need } from './cli-values.ts';
import { PELVIS_MODES, type PelvisMode } from './pelvis.ts';

export interface PelvisArgs {
  pose: string;
  out: string;
  frames: string | undefined;
  mode: PelvisMode;
  keys: string | undefined;
  person: string | undefined;
}

export function buildPelvisArgs(f: Map<string, string>): PelvisArgs {
  if (f.has('frames') === f.has('pelvis-keys')) {
    throw new Usage(f.has('frames') ? '--frames and --pelvis-keys are both given; the track is read off the frames or taken from the hand keys, so give one' : '--frames <dir> (the picture to read) or --pelvis-keys <file> (the hand override) is required');
  }
  const mode = f.get('mode') ?? 'silhouette';
  if (f.has('mode') && f.has('pelvis-keys')) throw new Usage('--mode is given with --pelvis-keys; the mode names a reader of the frames, and the hand keys read none');
  if (!(PELVIS_MODES as readonly string[]).includes(mode)) throw new Usage(`--mode is "${mode}"; it must be ${PELVIS_MODES.join(' or ')}`);
  return { pose: need(f, 'pose'), out: need(f, 'out'), frames: f.get('frames'), mode: mode as PelvisMode, keys: f.get('pelvis-keys'), person: f.get('person') };
}
