import type { FaceAxis, JointMap, Rest, RigSliders } from './map-model.ts';
import { checkXAxis } from './map-resolve-geometry.ts';
import type { Problems } from './problems.ts';

function validRange(range: readonly [number, number]): boolean {
  return Number.isFinite(range[0]) && Number.isFinite(range[1]) && range[0] <= range[1];
}

/** Resolve dials and time sliders, keeping bone and slider track ownership independent. */
export function resolveAxes(
  p: Problems, map: JointMap, rest: Rest, listed: string, owner: Map<string, string>, sliders: RigSliders,
): void {
  const allSliders = [...sliders.keys()];
  const listedSliders = allSliders.length === 0 ? 'none' : allSliders.join(', ');
  const sliderOwner = new Map<string, string>();
  const resolveAxis = (ax: FaceAxis, label: string, rangeCode: 'MAP_FACE_RANGE' | 'MAP_BODY_RANGE'): void => {
    if (ax.slider !== undefined) {
      const sl = sliders.get(ax.slider) ?? [...sliders.values()].find((s) => s.bone === ax.slider);
      if (sl === undefined) {
        p.add('MAP_SLIDER_EXISTS', `${label} — slider "${ax.slider}" is not in the rig; its sliders are ${listedSliders}`);
        return;
      }
      ax.slider = sl.name;
      if (sl.bone !== null) {
        if (!validRange(sl.range)) {
          p.add(rangeCode, `${label} — slider "${sl.name}" has range [${sl.range.join(', ')}]; expected two finite limits in ascending order`);
        }
        ax.bone = sl.bone;
        if (!ax.rangeStated) {
          ax.range = [sl.range[0], sl.range[1]];
        } else {
          ax.range = [Math.max(sl.range[0], ax.range[0]), Math.min(sl.range[1], ax.range[1])];
          if (validRange(sl.range) && !validRange(ax.range)) {
            p.add(rangeCode, `${label} — slider "${sl.name}" and the declared range intersect at [${ax.range.join(', ')}]; the limits must overlap`);
          }
        }
      } else {
        ax.bone = sl.name;
        ax.sliderTrack = sl.name;
        ax.sliderWindow = [0, sl.duration];
        const validDuration = Number.isFinite(sl.duration) && sl.duration >= 0;
        if (!validDuration) p.add(rangeCode, `${label} — slider "${sl.name}" has duration ${sl.duration}; expected finite nonnegative seconds`);
        if (!ax.rangeStated) {
          const half = sl.duration > 0 ? Math.round((sl.duration / (2 * 0.0625)) * 1e6) / 1e6 : 15;
          ax.range = [-half, half];
          if (validDuration && !validRange(ax.range)) {
            p.add(rangeCode, `${label} — slider "${sl.name}" at duration ${sl.duration}s gives range [${ax.range.join(', ')}]; expected finite degree limits`);
          }
        }
        const prev = sliderOwner.get(sl.name);
        if (prev !== undefined) p.add('MAP_BONE_ONCE', `slider "${sl.name}" is in ${prev} and in ${label}; a slider carries one time track`);
        sliderOwner.set(sl.name, label);
        return;
      }
    }
    if (!rest.has(ax.bone)) {
      p.add('MAP_BONE_EXISTS', `${label} — bone "${ax.bone}" is not in the rig; its bones are ${listed}`);
      return;
    }
    const prev = owner.get(ax.bone);
    if (prev !== undefined) p.add('MAP_BONE_ONCE', `bone "${ax.bone}" is in ${prev.startsWith('"') ? prev : `chain "${prev}"`} and in ${label}; a bone carries one rotate track`);
    owner.set(ax.bone, label);
    checkXAxis(p, rest.get(ax.bone)!, `${label} — bone "${ax.bone}"`);
  };
  if (map.face !== undefined) {
    for (const axis of ['yaw', 'pitch'] as const) {
      const ax = map.face[axis];
      if (ax === undefined) continue;
      resolveAxis(ax, `"face.${axis}"`, 'MAP_FACE_RANGE');
    }
  }
  if (map.body?.yaw !== undefined) {
    resolveAxis(map.body.yaw, '"body.yaw"', 'MAP_BODY_RANGE');
  }
}
