/** #408: supplied, calibrated bilateral shoulder elevation. Pure; no IO or held substitutes. */
import type { CompiledDocument, RawBone } from '@rig-c/core/core';
import { partBone, pointAt, pointParts, type JointMap, type Rest } from './map.ts';
import type { Joint, PoseSequence } from './pose.ts';
import { Problems, type Problem } from './problems.ts';
import { checkShoulderConfig, fail, finite, pt, SHOULDER_JOINTS, type Points, type Pt, type Sampling, type ShoulderConfig, type States } from './shoulderlift-config.ts';
import { shoulderTrack } from './shoulderlift-input.ts';

export { readShoulderConfig, SHOULDER_JOINTS, SHOULDER_LIFT_SPEC, type ShoulderConfig } from './shoulderlift-config.ts';

export interface ShoulderSample { frame: number; sourceTime: number; t: number; states: States; sequencePx: number; paintingPx: number; worldUnits: number; sourceBoundUnits: number; toleranceUnits: number }
export interface ShoulderReading {
  status: 'read'; method: 'bilateral-hip-ear-rest'; axis: 'world-up'; evidence: 'SUPPLIED'; target: ShoulderConfig['target'];
  camera: ShoulderConfig['camera']; calibration: ShoulderConfig['calibration']; sampling: Sampling;
  rest: { sampleIndices: number[]; q0: number; states: States[] };
  frames: ShoulderSample[];
}
export type ShoulderResult = ShoulderReading | { status: 'unknown'; problems: readonly Problem[] };
const mid = (a: Pt, b: Pt): Pt => [a[0] / 2 + b[0] / 2, a[1] / 2 + b[1] / 2];
const vector = (v: Points): Pt => { const h = mid(v.r_hip, v.l_hip), e = mid(v.r_ear, v.l_ear); return [e[0] - h[0], e[1] - h[1]]; };
const spanOf = (v: Points) => (v.r_hip[1] / 2 + v.l_hip[1] / 2) - (v.r_ear[1] / 2 + v.l_ear[1] / 2);
const elevOf = (v: Points) => (v.r_hip[1] / 2 + v.l_hip[1] / 2) - (v.r_shoulder[1] / 2 + v.l_shoulder[1] / 2);
const qOf = (v: Points) => { const span = spanOf(v); return span <= 0 ? Number.NaN : elevOf(v) / span; };
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1]! : s[s.length / 2 - 1]! / 2 + s[s.length / 2]! / 2; };
const errorOf = (s: Sampling, residual: number) => s.resolutionPx / 2 + s.pointErrorPx + residual;
/** Reject unrepresentable intermediates before comparisons: Infinity > Infinity is false. */
function calibrationFinite(p: Problems, at: string, values: Record<string, number>): boolean {
  let good = true;
  for (const [name, value] of Object.entries(values)) if (!finite(value)) {
    p.add('SHOULDER_LIFT_CALIBRATION', `unknown — ${at}: nonfinite ${name}=${value}; supplied calibration must be representable`); good = false;
  }
  return good;
}

/** The new reading inspects actual supplied input, before retarget can hold a missing point. */
export function readShoulderSignal(c: ShoulderConfig, seq: PoseSequence, rest: PoseSequence, minScore: number): ShoulderResult {
  const p = new Problems();
  checkShoulderConfig(c, 'configuration', p);
  if (p.any) return { status: 'unknown', problems: p.list };
  if (!finite(minScore) || minScore < 0) p.add('SHOULDER_LIFT_INPUT', `unknown — minScore must be finite and nonnegative, found ${minScore}`);
  if (seq.width !== rest.width || seq.height !== rest.height) p.add('SHOULDER_LIFT_CALIBRATION', `unknown — rest dimensions ${rest.width}x${rest.height} differ from active ${seq.width}x${seq.height}; require a common declared camera domain`);
  const active = shoulderTrack(seq, c.person, 'active', c.camera.mode, p);
  const resting = shoulderTrack(rest, c.rest.person, 'rest', c.camera.mode, p);
  const sample = (j: Partial<Record<string, Joint>>, i: number, t: number, domain: string): { points: Points; states: States } => {
    const points = {} as Points, states = {} as States;
    for (const n of SHOULDER_JOINTS) {
      const v = j[n];
      if (!Object.hasOwn(j, n) || !v || !Object.hasOwn(v, 'state') || !Object.hasOwn(v, 'at') ||
          (v.state !== 'observed' && v.state !== 'inferred') || !pt(v.at) ||
          (v.score !== undefined && (!finite(v.score) || v.score < minScore))) {
        const state = Object.hasOwn(j, n) ? v?.state : undefined;
        p.add('SHOULDER_LIFT_JOINT', `unknown — ${domain} joint "${n}" frame ${i} (t=${t}s): found ${state ?? 'absent'}${v?.score === undefined ? '' : ` score ${v.score}`}; require observed or inferred finite position with no supplied score below ${minScore}, no retarget hold`);
      } else { points[n] = v.at; states[n] = v.state; }
    }
    return { points, states };
  };
  const a = active.map((j, i) => sample(j, i, seq.frames[i]!.t, 'active'));
  const r = c.rest.frames.flatMap(i => { if (i >= resting.length) { p.add('SHOULDER_LIFT_INPUT', `unknown — rest sampleIndex ${i} outside ${resting.length} supplied frames`); return []; } return [sample(resting[i]!, i, rest.frames[i]!.t, 'rest')]; });
  if (p.any) return { status: 'unknown', problems: p.list };
  const first = seq.frames[0]!.t;
  const times = seq.frames.map(f => Math.round((f.t - first) * 1e6) / 1e6);
  for (let i = 1; i < times.length; i++) if (times[i]! <= times[i - 1]!) p.add('POSE_TIME', `shoulder frames ${i - 1}/${i} collide after microsecond rounding`);
  const restSpan = r.map(s => spanOf(s.points)), activeSpan = a.map(s => spanOf(s.points));
  const restQ = r.map(s => qOf(s.points)), activeQ = a.map(s => qOf(s.points));
  restQ.forEach((q, i) => calibrationFinite(p, `rest sampleIndex ${c.rest.frames[i]}`, { span: restSpan[i]!, q }));
  activeQ.forEach((q, i) => calibrationFinite(p, `active frame ${i}`, { span: activeSpan[i]!, q }));
  times.forEach((t, i) => { if (!finite(t)) p.add('POSE_TIME', `shoulder frame ${i}: nonrepresentable source-relative microsecond time`); });
  if (p.any) return { status: 'unknown', problems: p.list };
  const q0 = median(restQ), span0 = median(restSpan);
  const { value: ca, absoluteError: da } = c.calibration.cameraToPainting, { value: cb, absoluteError: db } = c.calibration.paintingToRig;
  const gain = ca * cb, dg = cb * da + ca * db + da * db;
  const eR = errorOf(c.rest, c.camera.residualPx), eF = errorOf(c.sampling, c.camera.residualPx), ep = errorOf(c.painting, 0);
  const pv = vector(c.painting.points), pvNorm = Math.hypot(...pv);
  const maxA = ca + da, maxGain = gain + dg, twoER = 2 * eR, twoEF = 2 * eF, maxSpan0 = span0 + twoER;
  calibrationFinite(p, 'calibration products', { q0, span0, gain, errorProductBA: cb * da, errorProductAB: ca * db, errorProductDADB: da * db, dg, maxA, maxGain, eR, eF, ep, twoER, twoEF, maxSpan0, paintingX: pv[0], paintingY: pv[1], paintingNorm: pvNorm });
  for (const [name, sample] of [['rest', c.rest], ['sampling', c.sampling], ['painting', c.painting]] as const) {
    if (sample.resolutionPx / 2 === 0) p.add('SHOULDER_LIFT_CALIBRATION', `unknown — ${name} resolutionPx ${sample.resolutionPx} has no representable positive half-cell error`);
  }
  if (gain <= 0) p.add('SHOULDER_LIFT_CALIBRATION', 'unknown — nonrepresentable positive calibration gain');
  if (p.any) return { status: 'unknown', problems: p.list };
  let dq0Max = 0;
  for (const [index, s] of r.entries()) {
    const rv = vector(s.points), rvNorm = Math.hypot(...rv), scaledX = ca * rv[0], scaledY = ca * rv[1];
    const residualX = pv[0] - scaledX, residualY = pv[1] - scaledY, residual = Math.hypot(residualX, residualY);
    const scaledError = maxA * eR, coordinateError = ep + scaledError, coordinateBound = 2 * Math.SQRT2 * coordinateError, scaleBound = da * rvNorm;
    const bound = coordinateBound + scaleBound;
    const span = restSpan[index]!, q = restQ[index]!, minSpan = span - twoER, coeff = 1 + Math.abs(1 - q) + Math.abs(q);
    if (!calibrationFinite(p, `rest sampleIndex ${c.rest.frames[index]}`, { restX: rv[0], restY: rv[1], restNorm: rvNorm, scaledX, scaledY, residualX, residualY, residual, scaledError, coordinateError, coordinateBound, scaleBound, bound, minSpan, coeff })) continue;
    if (rvNorm === 0 || pvNorm === 0 || residual > bound) p.add('SHOULDER_LIFT_CALIBRATION', `unknown — rest sampleIndex ${c.rest.frames[index]} hip→ear calibration residual ${residual}px exceeds supplied bound ${bound}px`);
    if (minSpan <= 0) p.add('SHOULDER_LIFT_CALIBRATION', `unknown — rest sampleIndex ${c.rest.frames[index]} hip→ear span ${span}px does not exceed denominator uncertainty ${twoER}px`);
    else {
      const dq = (coeff * eR) / minSpan;
      if (calibrationFinite(p, `rest sampleIndex ${c.rest.frames[index]}`, { dq }) && dq > dq0Max) dq0Max = dq;
    }
  }
  activeSpan.forEach((span, frame) => {
    const minSpan = span - twoEF;
    if (calibrationFinite(p, `active frame ${frame}`, { minSpan }) && minSpan <= 0) p.add('SHOULDER_LIFT_CALIBRATION', `unknown — active frame ${frame} hip→ear span ${span}px does not exceed denominator uncertainty ${twoEF}px`);
  });
  if (p.any) return { status: 'unknown', problems: p.list };
  const frames = a.map((s, frame): ShoulderSample => {
    const span = activeSpan[frame]!, minSpan = span - twoEF, f = activeQ[frame]!, df = f - q0, d = (elevOf(s.points) - q0 * span) * (span0 / span);
    const coeff = 1 + Math.abs(1 - f) + Math.abs(f), dfMax = (coeff * eF) / minSpan, span0Error = Math.abs(df) * twoER;
    const dErrorPx = maxSpan0 * (dfMax + dq0Max) + span0Error, coordinateBound = maxGain * dErrorPx, scaleBound = Math.abs(d) * dg;
    const bound = coordinateBound + scaleBound, worldUnits = gain * d, paintingPx = ca * d, toleranceUnits = bound + 0.01;
    calibrationFinite(p, `frame ${frame}`, { df, d, coeff, dfMax, span0Error, dErrorPx, coordinateBound, scaleBound, bound, worldUnits, paintingPx, toleranceUnits });
    return { frame, sourceTime: seq.frames[frame]!.t, t: times[frame]!, states: s.states, sequencePx: d, paintingPx, worldUnits, sourceBoundUnits: bound, toleranceUnits };
  });
  if (p.any) return { status: 'unknown', problems: p.list };
  if (seq.cleaned?.params.loop && frames.length > 1 && Math.abs(frames[0]!.worldUnits - frames.at(-1)!.worldUnits) > 0.01) p.add('SHOULDER_LIFT_LOOP', 'unknown — supplied shoulder endpoints disagree by more than 0.01 units; no inferred loop seam');
  if (p.any) return { status: 'unknown', problems: p.list };
  return { status: 'read', method: 'bilateral-hip-ear-rest', axis: 'world-up', evidence: 'SUPPLIED', target: c.target, camera: c.camera, calibration: c.calibration, sampling: c.sampling, rest: { sampleIndices: c.rest.frames, q0, states: r.map(s => s.states) }, frames };
}

export function shoulderRigGuard(c: ShoulderConfig, rest: Rest, map: JointMap, doc: CompiledDocument): void {
  const p = new Problems(), lengths = new Map([...rest].map(([n, v]) => [n, v.length]));
  const below = (bone: string, ancestor: string): boolean => { for (let b: string | null = bone; b !== null; b = rest.get(b)?.parent ?? null) if (b === ancestor) return true; return false; };
  if (!rest.has(c.target.bone)) p.add('SHOULDER_LIFT_RIG', `unknown — target bone "${c.target.bone}" is absent`);
  const rp = {} as Points;
  for (const [kind, r, l] of [['shoulders', 'r_shoulder', 'l_shoulder'], ['hips', 'r_hip', 'l_hip'], ['ears', 'r_ear', 'l_ear']] as const) for (const [side, joint] of [['r', r], ['l', l]] as const) {
    const name = c.target[kind][side], found = pointAt(rest, lengths, name);
    if (!found) p.add('SHOULDER_LIFT_RIG', `unknown — ${kind}.${side} rig point "${name}" is absent`);
    else if (!pt(found)) p.add('SHOULDER_LIFT_RIG', `unknown — ${kind}.${side} rig point "${name}" is [${found}]; require finite coordinates`);
    else rp[joint] = found;
    for (const part of pointParts(name)) {
      const bone = partBone(part);
      if (kind === 'shoulders' && !below(bone, c.target.bone)) p.add('SHOULDER_LIFT_RIG', `unknown — shoulder "${bone}" is not carried by target "${c.target.bone}"`);
      if (kind === 'hips' && below(bone, c.target.bone)) p.add('SHOULDER_LIFT_RIG', `unknown — target "${c.target.bone}" would move hip point "${bone}"`);
    }
  }
  // Translation moves the entire subtree, but only these ancestor paths carry
  // the target/shoulder world points. A separate hair branch cannot move them.
  const protectedBones = new Set<string>();
  const protect = (bone: string) => { for (let b: string | null = bone; b !== null; b = rest.get(b)?.parent ?? null) protectedBones.add(b); };
  protect(c.target.bone);
  for (const point of Object.values(c.target.shoulders)) for (const part of pointParts(point)) protect(partBone(part));
  const moved = new Set([...rest.keys()].filter(b => below(b, c.target.bone)));
  const affected = new Set([...protectedBones, ...moved]); // positional-solver conflicts remain conservative
  for (const bone of protectedBones) { const inherit = rest.get(bone)?.inherit; if (inherit !== undefined && inherit !== 'normal') p.add('SHOULDER_LIFT_RIG', `unknown — bone "${bone}" inherit ${inherit}; require normal on the protected shoulder path`); }
  for (const ct of doc.constraints) {
    const r = ct.record;
    // Exact 2.61.0 records distinguish reads from writes. Path geometry and
    // slider-driven physics are conservatively unresolved in this feature.
    const writes = !r || r.kind === 'path' || (r.kind === 'slider' && r.physics.length > 0) ? null : r.kind === 'physics' ? [r.bone] : r.kind === 'ik' || r.kind === 'transform' ? r.bones : r.timelines.bones.map(b => b.name);
    const reads = !r || r.kind === 'path' ? [] : r.kind === 'physics' ? [r.bone] : r.kind === 'ik' ? [...r.bones, r.target] : r.kind === 'transform' ? [...r.bones, r.source] : [r.bone, ...r.timelines.bones.map(b => b.name)].filter((b): b is string => b !== null);
    if (writes === null || reads.some(b => !rest.has(b)) || writes.some(b => !rest.has(b) || protectedBones.has(b))) p.add('SHOULDER_LIFT_RIG', `unknown — constraint "${ct.name}" (${ct.kind}) writes a protected shoulder path or its dependency is unresolved`);
  }
  if (map.translate && below(map.translate.bone, c.target.bone)) p.add('SHOULDER_LIFT_COMPOSITION', `unknown — target "${c.target.bone}" moves translated hip "${map.translate.bone}"`);
  for (const chain of map.chains) {
    if (chain.joints.some(j => /_(knee|ankle)$/.test(j)) && chain.bones.some(b => below(b, c.target.bone))) p.add('SHOULDER_LIFT_COMPOSITION', `unknown — target moves leg chain "${chain.name}"`);
    if (chain.reach && chain.bones.some(b => affected.has(b))) p.add('SHOULDER_LIFT_COMPOSITION', `unknown — reach chain "${chain.name}" depends on target "${c.target.bone}"`);
  }
  for (const set of map.alternates) if ((set.place || set.anchor || set.symmetric || set.support || Object.keys(set.offsets).some(b => affected.has(b))) && set.chains.some(n => map.chains.find(ch => ch.name === n)?.bones.some(b => affected.has(b)))) p.add('SHOULDER_LIFT_COMPOSITION', `unknown — positional/offset set "${set.name}" depends on target "${c.target.bone}"`);
  p.throwIfAny();
  const pv = vector(c.painting.points), rv = vector(rp), { value: b, absoluteError: db } = c.calibration.paintingToRig;
  const maxB = b + db, ep = errorOf(c.painting, 0), pvNorm = Math.hypot(...pv), rvNorm = Math.hypot(...rv);
  const scaledX = b * pv[0], scaledY = b * pv[1], residualX = rv[0] - scaledX, residualY = rv[1] + scaledY;
  const coordinateGain = 2 * Math.SQRT2 * maxB, coordinateBound = coordinateGain * ep, scaleBound = db * pvNorm;
  const bound = coordinateBound + scaleBound + 0.01, residual = Math.hypot(residualX, residualY);
  calibrationFinite(p, 'rig hip→ear calibration', { paintingX: pv[0], paintingY: pv[1], paintingNorm: pvNorm, rigX: rv[0], rigY: rv[1], rigNorm: rvNorm, maxB, ep, scaledX, scaledY, residualX, residualY, coordinateGain, coordinateBound, scaleBound, bound, residual });
  p.throwIfAny();
  if (residual > bound || rvNorm === 0 || pvNorm === 0) fail('CALIBRATION', `rig hip→ear residual ${residual} units exceeds supplied bound ${bound}`);
}
/** The same declared 8192 component bound applies after composing world lift. */
export function shoulderOrigin(point: string, at: readonly [number, number], frame: number): void {
  if (!pt(at) || Math.max(Math.abs(at[0]), Math.abs(at[1])) > 8192) fail('RIG', `point "${point}" frame ${frame}: final world origin [${at.join(', ')}] must have finite component magnitudes <= 8192 units`);
}
/** Guard actual matrices, never infer world-up from a local axis. */
export function shoulderMatrix(b: RawBone, frame: number): void {
  const x = Math.hypot(b.a, b.c), y = Math.hypot(b.b, b.d);
  if (![b.a, b.b, b.c, b.d, b.worldX, b.worldY].every(finite) || Math.max(Math.abs(b.worldX), Math.abs(b.worldY)) > 8192 || x < 1 / 16 || x > 16 || y < 1 / 16 || y > 16 || b.a * b.d - b.b * b.c <= 0 || Math.abs(x - y) > 1e-6 * Math.max(x, y) || Math.abs(b.a * b.b + b.c * b.d) > 1e-6 * x * y) fail('RIG', `bone "${b.name}" frame ${frame}: matrix must be finite, positive uniform scale [1/16,16], no shear/reflection, origins within 8192 units`);
}
export function shoulderLocal(parent: RawBone | null, base: Pt, neutral: Pt, lift: number, frame: number): Pt {
  if (parent) shoulderMatrix(parent, frame);
  const dx = base[0] - neutral[0], dy = base[1] + lift - neutral[1];
  const det = parent ? parent.a * parent.d - parent.b * parent.c : 1;
  const x = parent ? (parent.d * dx - parent.b * dy) / det : dx;
  const y = parent ? (-parent.c * dx + parent.a * dy) / det : dy;
  if (![x, y].every(finite) || Math.max(Math.abs(x), Math.abs(y)) > 8192) fail('RIG', `target local translation frame ${frame}: nonfinite or outside 8192 units`);
  const round = (v: number) => { const n = Math.round(v * 1e6) / 1e6; return Object.is(n, -0) ? 0 : n; };
  return [round(x), round(y)];
}
