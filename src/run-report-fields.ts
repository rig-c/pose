import { createHash } from 'node:crypto';
import { groupsReport } from './layout.ts';
import { provenanceText } from './provenance.ts';
import type { Retarget } from './retarget.ts';
import type { RunInputs } from './run-inputs.ts';
import type { measureBuild } from './run-measure.ts';
import type { resolveDrawOrder } from './run-order.ts';
import type { ComposedTracks } from './run-tracks.ts';
import type { resolvedOptions } from './run-output.ts';

/** Project the measured readings without exposing dense solver state. */
export function bodyReport(body: Retarget['body']) {
  if (body === null) return null;
  const { standing, read, over45, framesOver45, yaw, sets } = body;
  return {
    standing, read: { yaw: read.yaw, opening: read.opening }, over45, framesOver45,
    ...(yaw === undefined ? {} : { yaw: {
      bone: yaw.bone, limits: yaw.limits, knee: yaw.knee, read: yaw.read,
      mapped: yaw.mapped, scale: yaw.scale, corr: yaw.corr,
    } }),
    ...(sets === undefined ? {} : { sets }),
  };
}

export function orderReport({ a, layout }: RunInputs, r: Retarget, order: ReturnType<typeof resolveDrawOrder>) {
  const { drawOrder, authoredOrder, layoutGroups } = order;
  if (drawOrder === null) return undefined;
  const { swings } = authoredOrder;
  return {
    source: swings.length === 0 ? 'depth' : a.drawOrder === 'depth' ? 'depth+authored' : 'authored',
    ...(swings.length === 0 ? {} : { authored: swings }),
    pairs: drawOrder.pairs,
    keys: drawOrder.keys.map((k) => ({ ...k, t: r.times[k.frame]! })),
    spans: drawOrder.spans,
    gaps: drawOrder.gaps ?? [],
    ...(layoutGroups !== null ? groupsReport(layout, layoutGroups) : {}),
  };
}

export function contactReport({ a, contactKeysSnapshot }: RunInputs, r: Retarget) {
  if (r.feet?.contactKeys === undefined || contactKeysSnapshot === null) return undefined;
  const { keys, from, changed, kept, unreached } = r.feet.contactKeys;
  return {
    path: a.contactKeysFile, sha256: createHash('sha256').update(contactKeysSnapshot).digest('hex'),
    keys: keys.length, from, changed, kept, unreached,
  };
}

export function stanceReport({ stance }: Retarget) {
  if (stance === null) return null;
  const { tolerance, release, minSeconds, bounds, range, runs, over } = stance;
  return { tolerance, release, minSeconds, bounds, ...(range === undefined ? {} : { range }), runs, over };
}

export function feetReport(r: Retarget, feetReading: ReturnType<typeof measureBuild>['feetReading']) {
  const { feet, blendHold } = r;
  if (feet === null) return null;
  return {
    planted: r.planted, legLength: feet.legLength, straight: r.legStraight, rigLeg: r.rigLeg, segments: r.segments,
    supports: feet.supports, jumps: feet.jumps, steps: feet.steps, changes: feet.changes,
    ...(feet.lowered === undefined ? {} : { lowered: feet.lowered }),
    ...(feet.tracked === undefined ? {} : { tracked: feet.tracked }),
    floor: r.floor?.y ?? null, shifts: r.floor?.shifts ?? [],
    blend: blendHold === null ? null : {
      bounds: blendHold.bounds, ...(blendHold.range === undefined ? {} : { range: blendHold.range }),
      runs: blendHold.runs, over: blendHold.over,
    },
    reading: feetReading, closure: r.closure,
  };
}

export function buildRecord(inputs: RunInputs, version: string, options: ReturnType<typeof resolvedOptions>, reconstruction: ComposedTracks['reconstruction']) {
  const { a, seq, rigSnapshot, mapSnapshot, poseSnapshot, shoulder } = inputs;
  return provenanceText({
    rigc: version,
    rig: { path: a.rig, sha256: rigSnapshot.identity.sha256 },
    map: { path: a.map, sha256: mapSnapshot.identity.sha256 },
    sequence: { path: a.pose, sha256: poseSnapshot.identity.sha256, source: seq.source },
    name: a.name,
    options,
    ...(reconstruction === null ? {} : { depthShade: reconstruction }),
    ...(shoulder === null ? {} : { shoulderLift: shoulder.inputs }),
    ...(a.reference === undefined ? {} : { reference: a.reference }),
  });
}
