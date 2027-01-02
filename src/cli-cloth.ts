import { Usage, animationNameOf, need, num, skirtSlotsOf, windowsOf } from './cli-values.ts';
import type { ClothArgs } from './cloth.ts';

export function buildClothArgs(f: Map<string, string>): ClothArgs {
  const out = need(f, 'out');
  if (f.has('rig') === f.has('frames')) {
    throw new Usage(f.has('rig') ? '--rig and --frames are both given; measure either a rig (--rig) or isolated PNG frames (--frames), not both' : '--rig <path> (the rig to pose) or --frames <dir> (the skirt PNGs to read) is required');
  }
  const windows = f.has('windows') ? windowsOf(f.get('windows')!, '--windows') : undefined;
  if (f.has('rig')) {
    for (const bad of ['pose', 'person', 'alpha-min']) {
      if (f.has(bad)) throw new Usage(`--${bad} is given with --rig; --${bad} is a --frames flag`);
    }
    const map = need(f, 'map');
    const skirtSlots = skirtSlotsOf(need(f, 'skirt-slots'));
    const animation = animationNameOf(f.get('animation') ?? 'dance', '--animation');
    const fps = num(f, 'fps', 24, (n) => n > 0, 'a number > 0 (frames per second)');
    return { kind: 'rig', rig: f.get('rig')!, map, skirtSlots, animation, fps, windows, out };
  }
  for (const bad of ['map', 'skirt-slots', 'animation', 'fps']) {
    if (f.has(bad)) throw new Usage(`--${bad} is given with --frames; --${bad} is a --rig flag`);
  }
  const pose = need(f, 'pose');
  const alphaMin = num(f, 'alpha-min', 16, (n) => Number.isInteger(n) && n >= 1 && n <= 255, 'a whole number in 1..255');
  return { kind: 'frames', frames: f.get('frames')!, pose, person: f.get('person'), alphaMin, windows, out };
}
