import { type CompareInput, TIME_TOLERANCE } from './compare-model.ts';
import { limbOf, positionOf } from './compare-points.ts';
import { Problems } from './problems.ts';

/** Validate time bases and resolve the segments before measuring any unit. */
export function comparisonSegments(input: CompareInput) {
  const { reference: A, render: B, map } = input;
  const p = new Problems();
  const n = A.frames.length;
  if (n === 0) p.add('COMPARE_FRAMES', `the reference ${A.where} has 0 frames; compare needs at least one frame`);
  for (const side of [A, B]) {
    if (side.times.length !== side.frames.length) {
      p.add('COMPARE_TIMES', `${side.where} has ${side.times.length} times for ${side.frames.length} frames; each frame needs one time`);
    }
  }
  A.times.forEach((t, i) => {
    if (!Number.isFinite(t) || (i > 0 && t <= A.times[i - 1]!)) {
      p.add('COMPARE_TIMES', `${A.where} frame ${i} time is ${t}s; expected finite, strictly increasing times`);
    }
  });
  if (B.frames.length !== n) {
    p.add('COMPARE_FRAMES', `the reference ${A.where} has ${n} frame(s) and the render ${B.where} ${B.frames.length}; compare reads one time base — render the motion at the reference's rate, frame for frame`);
  } else {
    sameTimes(p, 'COMPARE_TIMES', A.where, A.times, B.where, B.times);
  }
  if (input.hands !== null) {
    for (const h of [input.hands.reference, input.hands.render]) {
      if (h.times.length !== n) p.add('COMPARE_HANDS_FRAMES', `${h.where} has ${h.times.length} frame(s) and the reference ${A.where} ${n}; a hands file is read frame for frame against its sequence`);
      else sameTimes(p, 'COMPARE_HANDS_TIMES', A.where, A.times, h.where, h.times);
    }
  }
  if (input.cloth !== null) {
    for (const c of [input.cloth.reference, input.cloth.render]) {
      if (c.times.length !== n) p.add('COMPARE_CLOTH_FRAMES', `${c.where} has ${c.times.length} frame(s) and the reference ${A.where} ${n}; a cloth track is read frame for frame against its sequence`);
      else sameTimes(p, 'COMPARE_CLOTH_TIMES', A.where, A.times, c.where, c.times);
    }
  }
  if (input.spans !== null) {
    for (const s of input.spans) {
      if (s.frames[1] >= n) p.add('COMPARE_REPORT', `set "${s.set}"'s span, frames ${s.frames[0]}–${s.frames[1]}, runs past the ${n} frames compared; the retarget report is of another run`);
    }
  }
  // Every mapped arm and leg segment, and its points on both sides.
  const segments: Array<{ unit: 'arms' | 'legs'; chain: string; bone: string; joints: [string, string] }> = [];
  for (const c of map.chains) {
    c.bones.forEach((bone, k) => {
      const joints: [string, string] = [c.joints[k]!, c.joints[k + 1]!];
      const unit = limbOf(joints[0], joints[1]);
      if (unit !== null) segments.push({ unit, chain: c.name, bone, joints });
    });
  }
  const told = new Set<string>();
  for (const s of segments) {
    for (const side of [A, B]) {
      for (const j of s.joints) {
        if (told.has(`${side.where}\u0000${j}`)) continue;
        if (side.frames.some((f) => positionOf(f, j) !== null)) continue;
        told.add(`${side.where}\u0000${j}`);
        p.add('COMPARE_JOINT_MISSING', `chain "${s.chain}" bone "${s.bone}" (${s.joints[0]} → ${s.joints[1]}): "${j}" has a position on no frame of ${side === A ? 'the reference' : 'the render'} ${side.where}; the map's segment cannot be compared`);
      }
    }
  }
  p.throwIfAny();
  return segments;
}

function sameTimes(p: Problems, code: string, aw: string, a: readonly number[], bw: string, b: readonly number[]): void {
  const off: string[] = [];
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(b[i])) {
      p.add(code, `${bw} frame ${i} time is ${b[i]}s; expected a finite time`);
      continue;
    }
    // A sample can be within tolerance yet repeat its neighbour. Check here
    // so cloth fitting retains its own CLOTH_FIT_WINDOWS interval diagnostic.
    if (i > 0 && b[i]! <= b[i - 1]!) p.add(code, `${bw} frame ${i} time ${b[i]}s must be after frame ${i - 1} at ${b[i - 1]}s`);
    const d = Math.abs(a[i]! - b[i]!);
    if (d > TIME_TOLERANCE + 1e-12) {
      k++;
      if (off.length < 5) off.push(`frame ${i}: ${a[i]}s against ${b[i]}s (${(d * 1000).toFixed(2)} ms)`);
    }
  }
  if (k > 0) p.add(code, `${bw} is not on the time base of ${aw}: ${k} frame(s) differ by more than ${TIME_TOLERANCE * 1000} ms — ${off.join('; ')}${k > off.length ? '; …' : ''}`);
}
