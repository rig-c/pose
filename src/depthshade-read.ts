import { savitzkyGolay, windowProblem } from './clean-filters.ts';
import { LEGS } from './clean-model.ts';
import { LIMBS, limbJointDepths, type Limb } from './depth.ts';
import type { Joints, ShadeCleanParams, ShadeLimb } from './depthshade-model.ts';
import { refuse, shadeLimit } from './depthshade-problems.ts';
import { heldShadeSigns } from './depthshade-signs.ts';
import { walkAnkleDepth } from './draworder-depth.ts';
import { DEPTH_SEGMENTS, type DepthGait, type DepthSegment, type FrameDepth, type Joint, type SegmentDepth } from './pose-model.ts';
import { isObject, typeName } from './problems.ts';

function sampleText(sample: unknown): string {
  try {
    return JSON.stringify(sample) ?? typeName(sample);
  } catch {
    return typeName(sample);
  }
}

function readSegment(depths: ReadonlyArray<FrameDepth | undefined>, limb: Limb, frame: number, segment: DepthSegment): SegmentDepth {
  const depth = Object.hasOwn(depths, frame) ? depths[frame] : undefined;
  const sample: unknown = isObject(depth) && Object.hasOwn(depth, segment) ? depth[segment] : undefined;
  const where = `limb "${limb}" frame ${frame} segment "${segment}"`;
  if (!isObject(sample) || !Object.hasOwn(sample, 'source') || !Object.hasOwn(sample, 'ratio') || !Object.hasOwn(sample, 'sign')) {
    return refuse('DEPTH_SHADE_SOURCE', `${where} needs valid derived ratio/sign; found ${sampleText(sample)}`);
  }
  const { ratio, sign, source } = sample;
  if (source !== 'derived' || typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || (sign !== -1 && sign !== 0 && sign !== 1)) {
    return refuse('DEPTH_SHADE_SOURCE', `${where} needs valid derived ratio/sign; found ${sampleText(sample)}`);
  }
  if (ratio === 0) return refuse('DEPTH_SHADE_GEOMETRY', `${where}: legal ratio 0 leaves drawn/ratio rest length unread; no magnitude is inferred`);
  return { ratio, sign, source };
}

function hasPosition(joint: Joint | undefined): boolean {
  if (!joint || !Object.hasOwn(joint, 'state') || joint.state === 'missing' || !Object.hasOwn(joint, 'at')) return false;
  const at = joint.at;
  return Array.isArray(at) && at.length === 2
    && Object.hasOwn(at, 0) && Object.hasOwn(at, 1) && Number.isFinite(at[0]) && Number.isFinite(at[1]);
}

function readLimb(track: readonly Joints[], depths: ReadonlyArray<FrameDepth | undefined>, params: ShadeCleanParams, gait: DepthGait, limb: Limb, names: readonly string[]): ShadeLimb {
  const required = gait === 'run' && limb.endsWith('leg') ? [LIMBS[limb][0]] : [...LIMBS[limb]];
  const joints = [...new Set(required.flatMap(segment => DEPTH_SEGMENTS[segment]))];
  const window = joints.every(joint => LEGS.includes(joint)) ? params.legs : params.rest;
  const readings = required.map(segment => {
    const values = Array.from({ length: depths.length }, (_, frame) => readSegment(depths, limb, frame, segment));
    return { values, signs: heldShadeSigns(segment, values, params.loop) };
  });
  const segments = readings.map(reading => reading.signs);
  const unreadSpans: ShadeLimb['unreadSpans'] = [];
  const markUnread = (frame: number, reason: 'sign-unread' | 'geometry-unread', objects: string[]): null => {
    const last = unreadSpans.at(-1);
    if (last !== undefined && last.frames[1] === frame - 1 && last.reason === reason && last.objects.join(',') === objects.join(',')) last.frames[1] = frame;
    else unreadSpans.push({ frames: [frame, frame], reason, objects });
    return null;
  };
  const depth = Array.from({ length: track.length }, (_, frame): number | null => {
    // Missing geometry and undecided sign are separate unread observations.
    // A null centre stays null through SG.
    const points = Object.hasOwn(track, frame) ? track[frame] : undefined;
    if (!isObject(points)) return markUnread(frame, 'geometry-unread', joints);
    const missing = joints.filter(j => !Object.hasOwn(points, j) || !hasPosition(points[j]));
    if (missing.length > 0) return markUnread(frame, 'geometry-unread', missing);
    const undecided = segments.filter(s => s.signs[frame] === null).map(s => s.segment);
    if (undecided.length > 0) return markUnread(frame, 'sign-unread', undecided);
    const copy: FrameDepth = {};
    for (const { signs, values } of readings) copy[signs.segment] = { ...values[frame]!, sign: signs.signs[frame]! };
    const joint = limbJointDepths(points, copy, limb);
    const z = limb.endsWith('leg') ? gait === 'walk' ? walkAnkleDepth(points, copy, limb) : joint?.mid : joint?.end === null || joint?.end === undefined ? null : (joint.mid + joint.end) / 2;
    return z === null || z === undefined || !Number.isFinite(z) ? markUnread(frame, 'geometry-unread', joints) : z;
  });
  const smoothedDepth = savitzkyGolay(depth.map(z => z === null ? null : [z, 0]), window, params.loop).map((p, frame) => {
    if (p === null) return null;
    if (!Number.isFinite(p[0])) return refuse('DEPTH_SHADE_GEOMETRY', `limb "${limb}" frame ${frame}: ${window}-frame depth smoothing produced ${p[0]} px; expected a finite signed depth`);
    return p[0];
  });
  const farthest = smoothedDepth.reduce<number>((max, z) => z === null ? max : Math.max(max, -z), 0);
  const farness = smoothedDepth.map(z => z === null ? null : farthest === 0 ? 0 : Math.max(0, -z) / farthest);
  const unreadFrames = smoothedDepth.flatMap((z, i) => z === null ? [i] : []);
  const status = unreadFrames.length === track.length ? 'unread' : unreadFrames.length > 0 ? 'partly-unread' : farthest === 0 ? 'no-far' : 'read';
  return { limb, slots: [...names], joints, window, segments, depth, smoothedDepth, farthest, farness, unreadFrames, unreadSpans, status };
}

export function readDepthShade(track: readonly Joints[], depths: ReadonlyArray<FrameDepth | undefined>, params: ShadeCleanParams | undefined, k: number, slots: ReadonlyMap<Limb, readonly string[]>): ShadeLimb[] {
  shadeLimit(k);
  const gait = params?.depth?.gait;
  if (params === undefined || (gait !== 'walk' && gait !== 'run') || depths.length !== track.length || track.length === 0) return refuse('DEPTH_SHADE_SOURCE', 'requires the derived-depth provenance, gait and actual windows written by clean --depth walk|run');
  for (const name of ['legs', 'rest'] as const) {
    const why = windowProblem(`cleaned.params.${name}`, params[name]);
    if (why !== null || (params.loop && track.length < params[name])) refuse('DEPTH_SHADE_WINDOW', why ?? `cleaned.params.${name} window ${params[name]} exceeds loop length ${track.length}; a circular window must not read a sample twice`);
  }
  return [...slots].map(([limb, names]) => readLimb(track, depths, params, gait, limb, names));
}
