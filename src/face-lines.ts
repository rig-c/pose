import { BODY_TURN_DEG, type BodyReading, type FaceReading, type YawSetSwitch } from './face-model.ts';

const f1 = (x: number): string => x.toFixed(1);
const sg = (x: number): string => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`;

function formatYawSets(sets: readonly YawSetSwitch[] | undefined, raw: readonly number[]): string {
  if (sets === undefined || sets.length === 0) return '';
  const parts = sets.map((s) => {
    const spanStr = s.spans.length === 0
      ? 'none (0 swaps)'
      : `${s.spans.map(([lo, hi]) => {
          const slice = raw.slice(lo, hi + 1);
          const sMin = Math.min(...slice);
          const sMax = Math.max(...slice);
          const where = lo === hi ? `frame ${lo}` : `frames ${lo}–${hi}`;
          return `${where} (${lo === hi ? `${sg(sMax)}°` : `${sg(sMin)}° … ${sg(sMax)}°`})`;
        }).join(', ')} (${s.swaps} swap${s.swaps === 1 ? '' : 's'})`;
    const hidesStr = s.hidesKeyed.length === 0
      ? ''
      : `; hides keyed by another track: ${s.hidesKeyed.map((h) => `slot "${h.slot}" (${h.by})`).join(', ')}`;
    return `set "${s.set}" (≥ ${s.above}°, leave < ${s.leave}°): ${spanStr}${hidesStr}`;
  });
  return `; sets ${parts.join('; ')}`;
}

export function faceLine(f: FaceReading): string {
  const joints = f.ears ? 'nose against r_eye + l_eye, r_ear + l_ear' : 'nose against r_eye + l_eye (ears absent)';
  const readPart = `read yaw ${sg(f.read.yaw.min)}° … ${sg(f.read.yaw.max)}° (${f1(f.read.yaw.range)}°), pitch ${sg(f.read.pitch.min)}° … ${sg(f.read.pitch.max)}° (${f1(f.read.pitch.range)}°)`;
  const axes: string[] = [];
  for (const name of ['yaw', 'pitch'] as const) {
    const ax = f[name];
    if (ax === undefined) continue;
    const tgt = ax.slider !== undefined ? `slider "${ax.slider}"` : `bone "${ax.bone}"`;
    axes.push(`${name} → ${tgt} [${ax.limits[0]}, ${ax.limits[1]}]° (knee [${ax.knee[0]}, ${ax.knee[1]}]°): ${sg(ax.mapped.min)}° … ${sg(ax.mapped.max)}° (scale ${ax.scale[0].toFixed(3)}/${ax.scale[1].toFixed(3)}, r=${ax.corr.toFixed(3)})`);
  }
  const mappedPart = axes.length === 0 ? '' : `; mapped ${axes.join(', ')}`;
  return `${joints}: ${readPart}${mappedPart}${formatYawSets(f.sets, f.read.rawYaw)}`;
}

export function bodyLine(b: BodyReading): string {
  const openEnd = Math.min(b.read.rawYaw.length, 48) - 1;
  const openAbs = Math.max(Math.abs(b.read.opening.min), Math.abs(b.read.opening.max));
  const spans = b.over45.map(([lo, hi]) => {
    const slice = b.read.rawYaw.slice(lo, hi + 1);
    const sMin = Math.min(...slice);
    const sMax = Math.max(...slice);
    const where = lo === hi ? `frame ${lo}` : `frames ${lo}–${hi}`;
    return `${where} (${lo === hi ? `${sg(sMax)}°` : `${sg(sMin)}° … ${sg(sMax)}°`})`;
  });
  const overPart = b.framesOver45.length === 0
    ? `≥ ${BODY_TURN_DEG}°: none`
    : `≥ ${BODY_TURN_DEG}° on ${b.framesOver45.length} frame(s): ${spans.join(', ')}`;
  const head = `r_shoulder + l_shoulder, r_hip + l_hip (standing shoulder ${b.standing.shoulder.toFixed(1)}px, hip ${b.standing.hip.toFixed(1)}px): read yaw ${sg(b.read.yaw.min)}° … ${sg(b.read.yaw.max)}° (${f1(b.read.yaw.range)}°), opening (frames 0–${openEnd}) ${sg(b.read.opening.min)}° … ${sg(b.read.opening.max)}° (max |yaw| ${f1(openAbs)}°); ${overPart}`;
  const tgt = b.yaw === undefined ? '' : b.yaw.slider !== undefined ? `slider "${b.yaw.slider}"` : `bone "${b.yaw.bone}"`;
  const mappedPart = b.yaw === undefined
    ? ''
    : `; mapped yaw → ${tgt} [${b.yaw.limits[0]}, ${b.yaw.limits[1]}]° (knee [${b.yaw.knee[0]}, ${b.yaw.knee[1]}]°): ${sg(b.yaw.mapped.min)}° … ${sg(b.yaw.mapped.max)}° (scale ${b.yaw.scale[0].toFixed(3)}/${b.yaw.scale[1].toFixed(3)}, r=${b.yaw.corr.toFixed(3)})`;
  return `${head}${mappedPart}${formatYawSets(b.sets, b.read.rawYaw)}`;
}
