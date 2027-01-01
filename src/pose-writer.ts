import { type Body18, BODY18 } from './joints.ts';
import {
  type Joint,
  type PoseSequence,
  DEPTH_SEGMENT_NAMES,
  copyHipsInferred,
  holdParamsOf,
  POSE_SPEC_DEPTH,
  POSE_SPEC_PELVIS,
} from './pose-model.ts';

/** Joints in body-18 order, so a written file's key order is fixed. */
export function sortedJoints(j: Partial<Record<Body18, Joint>>): Partial<Record<Body18, Joint>> {
  const out: Partial<Record<Body18, Joint>> = {};
  for (const n of BODY18) {
    const v = j[n];
    if (v !== undefined) out[n] = v;
  }
  return out;
}

/** A pose sequence as JSON text, in a fixed key order. */
export function writePoseSequence(seq: PoseSequence): string {
  const round = (v: number, d: number) => Number(v.toFixed(d));
  const roundTilt = (v: number) => {
    const degrees = round(v, 3);
    // Only rounding a valid tilt can move it onto the excluded end of (-180, 180].
    return degrees === -180 && v > -180 ? 180 : degrees;
  };
  const frames = seq.frames.map((f) => ({
    t: f.t,
    ...(f.pelvisTilt !== undefined ? { pelvisTilt: f.pelvisTilt === null ? null : roundTilt(f.pelvisTilt) } : {}),
    // rig-c/pose#281: the segments in DEPTH_SEGMENTS' order, each { ratio, sign, source }.
    ...(f.depth !== undefined ? { depth: Object.fromEntries(DEPTH_SEGMENT_NAMES.filter((k) => f.depth![k] !== undefined).map((k) => [k, { ratio: round(f.depth![k]!.ratio, 3), sign: f.depth![k]!.sign, source: f.depth![k]!.source }])) } : {}),
    people: f.people.map((q) => ({
      id: q.id,
      joints: Object.fromEntries(
        Object.entries(sortedJoints(q.joints)).map(([n, j]) => [
          n,
          {
            state: j.state,
            ...(j.at !== undefined ? { at: [round(j.at[0], 2), round(j.at[1], 2)] } : {}),
            ...(j.score !== undefined ? { score: round(j.score, 4) } : {}),
          },
        ]),
      ),
    })),
  }));
  const camera = seq.camera?.map((c) => ({ s: round(c.s, 6), tx: round(c.tx, 3), ty: round(c.ty, 3), inliers: c.inliers }));
  const c = seq.cleaned;
  const jit = (v: number | null) => (v === null ? null : round(v, 4));
  const cleaned = c === undefined ? undefined : {
    spec: c.spec,
    params: { loop: c.params.loop, legs: c.params.legs, rest: c.params.rest, ...(c.params.hipsInferred !== undefined ? { hipsInferred: copyHipsInferred(c.params.hipsInferred) } : {}), ...(c.params.hold !== undefined ? { hold: holdParamsOf(c.params.hold) } : {}), ...(c.params.pelvis !== undefined ? { pelvis: { window: c.params.pelvis.window } } : {}), ...(c.params.depth !== undefined ? { depth: { gait: c.params.depth.gait } } : {}) },
    spikes: { found: c.spikes.found.map((s) => ({ frame: s.frame, joint: s.joint })), untested: [...c.spikes.untested] },
    jitter: { before: jit(c.jitter.before), after: jit(c.jitter.after) },
    ...(c.holds !== undefined ? { holds: c.holds.map((h) => ({ joint: h.joint, frames: [h.frames[0], h.frames[1]], ...(h.excursion !== undefined ? { excursion: [h.excursion[0], h.excursion[1]] } : {}), jitter: { before: jit(h.jitter.before), after: jit(h.jitter.after) } })) } : {}),
    ...(c.seams !== undefined ? { seams: c.seams.map((x) => ({ joint: x.joint, frame: x.frame, step: round(x.step, 4), gap: x.gap })) } : {}),
    ...(c.unheld !== undefined ? { unheld: c.unheld.map((u) => ({ joint: u.joint, frames: [u.frames[0], u.frames[1]], test: u.test, value: u.value === null ? null : round(u.value, 4) })) } : {}),
  };
  // rig-c/pose#288, #281: the minor the content needs — /1.2 with depth (it includes 1.1's keys), /1.1 with a pelvis track, /1 otherwise.
  const spec = seq.frames.some((f) => f.depth !== undefined) ? POSE_SPEC_DEPTH : seq.pelvisSource !== undefined ? POSE_SPEC_PELVIS : seq.spec;
  return `${JSON.stringify({ spec, space: seq.space, width: seq.width, height: seq.height, source: seq.source, ...(seq.cameraSource !== undefined ? { cameraSource: seq.cameraSource } : {}), ...(camera !== undefined ? { camera } : {}), ...(cleaned !== undefined ? { cleaned } : {}), ...(seq.travel !== undefined ? { travel: seq.travel } : {}), ...(seq.pelvisSource !== undefined ? { pelvisSource: seq.pelvisSource } : {}), frames }, null, 2)}\n`;
}
