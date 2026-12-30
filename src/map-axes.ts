import { isObject, Problems, refuseUnknownKeys, typeName } from './problems.ts';
import { type YawSet, type FaceAxis, type FaceMap, type BodyMap } from './map-model.ts';

function readYawSets(p: Problems, where: string, raw: unknown, shapeCode: string): YawSet[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) {
    p.add(shapeCode, `${where} is ${typeName(raw)}; it must be a non-empty array of { set, above }`);
    return undefined;
  }
  const out: YawSet[] = [];
  const seen = new Set<string>();
  raw.forEach((entry: unknown, i: number) => {
    const ew = `${where}[${i}]`;
    if (!isObject(entry)) {
      p.add(shapeCode, `${ew} is ${typeName(entry)}; it is { set, above }`);
      return;
    }
    refuseUnknownKeys(p, 'MAP_KEYS', ew, entry, ['set', 'above']);
    const set = typeof entry.set === 'string' && entry.set !== '' ? entry.set : null;
    if (set === null) p.add('MAP_SET_NAME', `${ew} "set" is ${typeName(entry.set)}; it must be a non-empty string`);
    else if (seen.has(set)) p.add('MAP_SET_NAME', `${ew} "set" "${set}" names two entries`);
    if (set !== null) seen.add(set);
    const above = typeof entry.above === 'number' && Number.isFinite(entry.above) && entry.above > 0 ? entry.above : null;
    if (above === null) p.add('MAP_SET_ABOVE', `${ew} "above" is ${JSON.stringify(entry.above)}; it must be a positive finite number of degrees`);
    if (set !== null && above !== null) out.push({ set, above });
  });
  return out.length > 0 ? out : undefined;
}

export function faceYawSets(face: FaceMap | undefined): YawSet[] | undefined {
  return face?.yaw?.sets ?? face?.sets;
}

export function bodyYawSets(body: BodyMap | undefined): YawSet[] | undefined {
  return body?.sets ?? body?.yaw?.sets;
}

function readAxis(
  p: Problems,
  aw: string,
  label: string,
  ax: Record<string, unknown>,
  allowSets: boolean,
  shapeCode: 'MAP_FACE_SHAPE' | 'MAP_BODY_SHAPE',
  boneCode: 'MAP_FACE_BONE' | 'MAP_BODY_BONE',
  rangeCode: 'MAP_FACE_RANGE' | 'MAP_BODY_RANGE',
): { axis?: FaceAxis; sets?: YawSet[] } {
  refuseUnknownKeys(p, 'MAP_KEYS', aw, ax, allowSets ? ['bone', 'slider', 'range', 'sets'] : ['bone', 'slider', 'range']);
  const sets = allowSets && 'sets' in ax ? readYawSets(p, `${aw} "sets"`, ax.sets, shapeCode) : undefined;
  const hasBone = 'bone' in ax;
  const hasSlider = 'slider' in ax;
  const hasRange = 'range' in ax;
  const hasAxis = hasBone || hasSlider || hasRange || !('sets' in ax);
  if (!hasAxis) return { ...(sets === undefined ? {} : { sets }) };
  let bone: string | null = null;
  let slider: string | undefined;
  if (hasBone && hasSlider) {
    p.add(boneCode, `${aw} (${label}) names both "bone" ("${String(ax.bone)}") and "slider" ("${String(ax.slider)}"); state one or the other, never both`);
  } else if (hasSlider) {
    if (typeof ax.slider === 'string' && ax.slider !== '') {
      slider = ax.slider;
      bone = ax.slider;
    } else {
      p.add(boneCode, `${aw} (${label}) "slider" is ${typeName(ax.slider)}; it must name a slider`);
    }
  } else {
    if (typeof ax.bone === 'string' && ax.bone !== '') {
      bone = ax.bone;
    } else {
      p.add(boneCode, `${aw} "bone" is ${typeName(ax.bone)}; it must name a bone`);
    }
  }
  if (hasRange || !hasSlider) {
    const v = ax.range;
    if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x)) || (v[0] as number) > 0 || (v[1] as number) < 0 || (v[0] as number) >= (v[1] as number)) {
      p.add(rangeCode, `${aw} "range" is ${JSON.stringify(v)}; it must be [min, max], two finite numbers of degrees with min ≤ 0 ≤ max and min < max`);
      return {};
    }
    if (bone === null) return {};
    return {
      axis: {
        bone,
        ...(slider === undefined ? {} : { slider }),
        range: [v[0] as number, v[1] as number],
        rangeStated: true,
        ...(sets === undefined ? {} : { sets }),
      },
    };
  }
  if (bone === null) return {};
  return {
    axis: {
      bone,
      ...(slider === undefined ? {} : { slider }),
      range: [-15, 15],
      rangeStated: false,
      ...(sets === undefined ? {} : { sets }),
    },
  };
}

export function readFaceMap(p: Problems, where: string, raw: unknown): FaceMap | undefined {
  const fw = `${where} "face"`;
  if (!isObject(raw)) {
    p.add('MAP_FACE_SHAPE', `${fw} is ${typeName(raw)}; it is { yaw?: { bone | slider, range?: [min, max], sets? }, pitch?: { bone | slider, range?: [min, max] }, sets? }`);
    return undefined;
  }
  refuseUnknownKeys(p, 'MAP_KEYS', fw, raw, ['yaw', 'pitch', 'sets']);
  if (!('yaw' in raw) && !('pitch' in raw) && !('sets' in raw)) {
    p.add('MAP_FACE_SHAPE', `${fw} names neither "yaw" nor "pitch"; it must name at least one axis`);
    return undefined;
  }
  const out: FaceMap = {};
  if ('sets' in raw) {
    const sets = readYawSets(p, `${fw} "sets"`, raw.sets, 'MAP_FACE_SHAPE');
    if (sets !== undefined) out.sets = sets;
  }
  for (const axis of ['yaw', 'pitch'] as const) {
    if (!(axis in raw)) continue;
    const aw = `${fw} "${axis}"`;
    const ax = raw[axis];
    if (!isObject(ax)) {
      p.add('MAP_FACE_SHAPE', `${aw} is ${typeName(ax)}; it is { bone | slider, range?: [min, max] }`);
      continue;
    }
    const read = readAxis(p, aw, `"face.${axis}"`, ax, axis === 'yaw', 'MAP_FACE_SHAPE', 'MAP_FACE_BONE', 'MAP_FACE_RANGE');
    if (read.axis !== undefined) out[axis] = read.axis;
    else if (read.sets !== undefined) out.sets = read.sets;
  }
  return out;
}

export function readBodyMap(p: Problems, where: string, raw: unknown): BodyMap | undefined {
  const bw = `${where} "body"`;
  if (!isObject(raw)) {
    p.add('MAP_BODY_SHAPE', `${bw} is ${typeName(raw)}; it is { yaw?: { bone | slider, range?: [min, max] }, sets?: [{ set, above }] }`);
    return undefined;
  }
  refuseUnknownKeys(p, 'MAP_KEYS', bw, raw, ['yaw', 'sets']);
  if (!('yaw' in raw) && !('sets' in raw)) {
    p.add('MAP_BODY_SHAPE', `${bw} does not name "yaw" or "sets"; it must name at least one`);
    return undefined;
  }
  const out: BodyMap = {};
  if ('sets' in raw) {
    const sets = readYawSets(p, `${bw} "sets"`, raw.sets, 'MAP_BODY_SHAPE');
    if (sets !== undefined) out.sets = sets;
  }
  if ('yaw' in raw) {
    const aw = `${bw} "yaw"`;
    const ax = raw.yaw;
    if (!isObject(ax)) {
      p.add('MAP_BODY_SHAPE', `${aw} is ${typeName(ax)}; it is { bone | slider, range?: [min, max] }`);
      return undefined;
    }
    const read = readAxis(p, aw, '"body.yaw"', ax, true, 'MAP_BODY_SHAPE', 'MAP_BODY_BONE', 'MAP_BODY_RANGE');
    if (read.axis !== undefined) out.yaw = read.axis;
    else if (read.sets !== undefined) out.sets = read.sets;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
