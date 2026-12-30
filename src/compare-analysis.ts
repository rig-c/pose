import {
  type CompareInput,
  type Comparison,
  type Worst,
  type Finding,
  FINDING_GAP,
  FINDING_SECONDS,
  type FixClass,
  type UnitResult,
  type MeasureResult,
  BARS,
  type Side,
  TIME_TOLERANCE,
} from './compare-model.ts';
import { Problems } from './problems.ts';
import { limbOf, positionOf, medianLength, dist, wristScore, median } from './compare-points.ts';
import { runsOf } from './switch.ts';
import { pictureAngle, wrap } from './retarget.ts';
import { type Body18 } from './joints.ts';
import { HAND_POINTS } from './compare-readers.ts';
import { compareCloth } from './compare-cloth.ts';

// --- the comparison --------------------------------------------------------
interface Series {
  /** The figure on each frame, NaN where it is not measured. */
  figure: number[];
  over: boolean[];
  reference: number[];
  render: number[];
}

/** Compare the render with the reference. Refuses (by name) inputs that are not one time base or lack a mapped segment's joints. */
export function compare(input: CompareInput): Comparison {
  const { reference: A, render: B, map } = input;
  const p = new Problems();
  const n = A.frames.length;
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

  const times = [...A.times];
  const endOf = (i: number): number => (i + 1 < n ? times[i + 1]! : n > 1 ? 2 * times[i]! - times[i - 1]! : times[i]!);
  const secondsOf = (run: [number, number]) => Math.round((endOf(run[1]) - times[run[0]]!) * 1e6) / 1e6;
  const duration = secondsOf([0, n - 1]);
  const hipWidth = { reference: medianLength(A.frames, 'r_hip', 'l_hip'), render: medianLength(B.frames, 'r_hip', 'l_hip') };
  const torso = { reference: medianLength(A.frames, 'mid_hip', 'mid_shoulder'), render: medianLength(B.frames, 'mid_hip', 'mid_shoulder') };

  /** Runs over the bar lasting ≥ FINDING_SECONDS, each with its worst frame. */
  const findingsOf = (s: Series, make: (run: [number, number], over: number, worst: Worst) => Finding): Finding[] => {
    const out: Finding[] = [];
    for (const run of runsOf(s.over, FINDING_GAP)) {
      if (secondsOf(run) < FINDING_SECONDS - 1e-9) continue;
      let w = -1;
      let over = 0;
      for (let i = run[0]; i <= run[1]; i++) {
        if (!s.over[i]) continue;
        over++;
        if (w < 0 || s.figure[i]! > s.figure[w]!) w = i;
      }
      out.push(make(run, over, { frame: w, t: times[w]!, figure: s.figure[w]!, reference: s.reference[w]!, render: s.render[w]! }));
    }
    return out;
  };
  const byWorst = (a: Finding, b: Finding) => b.worst.figure - a.worst.figure || a.frames[0] - b.frames[0] || (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0);
  const count = (xs: readonly boolean[]) => xs.reduce((k, x) => k + (x ? 1 : 0), 0);

  const angleSeries = (from: string, to: string, bar: number): Series => {
    const s: Series = { figure: [], over: [], reference: [], render: [] };
    for (let i = 0; i < n; i++) {
      const a0 = positionOf(A.frames[i]!, from);
      const a1 = positionOf(A.frames[i]!, to);
      const b0 = positionOf(B.frames[i]!, from);
      const b1 = positionOf(B.frames[i]!, to);
      if (a0 === null || a1 === null || b0 === null || b1 === null || dist(a0, a1) < 1e-9 || dist(b0, b1) < 1e-9) {
        s.figure.push(NaN);
        s.over.push(false);
        s.reference.push(NaN);
        s.render.push(NaN);
        continue;
      }
      const ra = pictureAngle(a0, a1);
      const rb = pictureAngle(b0, b1);
      const d = Math.abs(wrap(rb - ra));
      s.figure.push(d);
      s.over.push(d > bar);
      s.reference.push(ra);
      s.render.push(rb);
    }
    return s;
  };

  // Fix class of a limb direction finding: inside a span of a set depicting its chain → paint; outside every one → rig.
  const directionFix = (chain: string, frame: number): [FixClass | null, string] => {
    if (input.spans === null) {
      const depicting = map.alternates.filter((a) => a.chains.includes(chain)).map((a) => a.name);
      if (depicting.length === 0) return ['rig', `no set of the map depicts chain "${chain}": the art does not show the bone's direction`];
      return [null, `sets ${depicting.map((x) => `"${x}"`).join(', ')} depict chain "${chain}" and no --retarget-report says where they show`];
    }
    const inside = input.spans.find((s) => s.chains.includes(chain) && s.frames[0] <= frame && frame <= s.frames[1]);
    if (inside !== undefined) return ['paint', `frame ${frame} is inside set "${inside.set}"'s span (frames ${inside.frames[0]}–${inside.frames[1]}): its drawing is not this pose`];
    return ['rig', `frame ${frame} is outside every span of a set depicting chain "${chain}": the art does not show the bone's direction`];
  };

  const units: UnitResult[] = [];

  // Head: the eye line's tilt.
  {
    const m: MeasureResult = { measure: 'tilt', label: 'eye-line tilt', subjects: ['eye line'], overBar: 0, findings: [], notMeasured: null, bar: `> ${BARS.headTilt}°`, source: null };
    const s = angleSeries('r_eye', 'l_eye', BARS.headTilt);
    if (s.figure.every((v) => Number.isNaN(v))) m.notMeasured = 'r_eye and l_eye are on no frame of both sides together';
    else {
      m.overBar = count(s.over);
      m.findings = findingsOf(s, (frames, over, worst) => ({
        unit: 'head', measure: 'tilt', subject: 'eye line', points: ['r_eye', 'l_eye'], chain: null, frames, seconds: secondsOf(frames), over, worst,
        figureUnit: 'deg', bar: `> ${BARS.headTilt}°`, fix: null, fixWhy: 'a head tilt names no fix class in #38',
      })).sort(byWorst);
    }
    units.push({ unit: 'head', measures: [m], notMeasured: null });
  }

  // Arms and legs: every mapped segment's direction.
  const directions = (unit: 'arms' | 'legs'): MeasureResult => {
    const bar = unit === 'arms' ? BARS.armDirection : BARS.legDirection;
    const segs = segments.filter((s) => s.unit === unit);
    const m: MeasureResult = { measure: 'direction', label: `direction (${segs.length} segment${segs.length === 1 ? '' : 's'})`, subjects: segs.map((s) => `${s.chain}/${s.bone}`), overBar: 0, findings: [], notMeasured: null, bar: `> ${bar}°`, source: null };
    if (segs.length === 0) m.notMeasured = `the map has no ${unit === 'arms' ? 'arm' : 'leg'} segment (two of one side's ${unit === 'arms' ? 'shoulder, elbow, wrist' : 'hip, knee, ankle'})`;
    for (const sg of segs) {
      const s = angleSeries(sg.joints[0], sg.joints[1], bar);
      m.overBar += count(s.over);
      m.findings.push(...findingsOf(s, (frames, over, worst) => {
        const [fix, fixWhy] = directionFix(sg.chain, worst.frame);
        return { unit, measure: 'direction', subject: `${sg.chain}/${sg.bone}`, points: [...sg.joints], chain: sg.chain, frames, seconds: secondsOf(frames), over, worst, figureUnit: 'deg', bar: `> ${bar}°`, fix, fixWhy };
      }));
    }
    m.findings.sort(byWorst);
    return m;
  };

  // Arms: hand visibility.
  const visibility = (): MeasureResult => {
    const fromHands = input.hands !== null;
    const m: MeasureResult = {
      measure: 'visibility', label: 'hand visibility', subjects: ['hand_r', 'hand_l'], overBar: 0, findings: [], notMeasured: null, bar: `reference ≥ ${BARS.handSeen} while render < ${BARS.handHidden}`,
      source: fromHands ? 'hand points (COCO-WholeBody 91–132)' : 'wrist scores (no --reference-hands/--render-hands; the hand points were not read)',
    };
    for (const side of ['r', 'l'] as const) {
      const wrist: Body18 = side === 'r' ? 'r_wrist' : 'l_wrist';
      const scoreA = (i: number) => (fromHands ? input.hands!.reference[side][i]! : wristScore(A.frames[i]!, wrist));
      const scoreB = (i: number) => (fromHands ? input.hands!.render[side][i]! : wristScore(B.frames[i]!, wrist));
      const s: Series = { figure: [], over: [], reference: [], render: [] };
      for (let i = 0; i < n; i++) {
        const a = scoreA(i);
        const b = scoreB(i);
        if (a === null || b === null) {
          s.figure.push(NaN);
          s.over.push(false);
          s.reference.push(NaN);
          s.render.push(NaN);
          continue;
        }
        s.figure.push(a - b);
        s.over.push(a >= BARS.handSeen && b < BARS.handHidden);
        s.reference.push(a);
        s.render.push(b);
      }
      m.overBar += count(s.over);
      m.findings.push(...findingsOf(s, (frames, over, worst) => ({
        unit: 'arms', measure: 'visibility', subject: `hand_${side}`,
        points: fromHands ? [`wholebody ${HAND_POINTS[side][0]}–${HAND_POINTS[side][1]}`] : [wrist], chain: null, frames, seconds: secondsOf(frames), over, worst,
        figureUnit: 'score gap', bar: `reference ≥ ${BARS.handSeen} while render < ${BARS.handHidden}`, fix: 'depth', fixWhy: 'a hand seen in the video and not in the render is drawn behind something (#33)',
      })));
    }
    m.findings.sort(byWorst);
    return m;
  };
  units.push({ unit: 'arms', measures: [directions('arms'), visibility()], notMeasured: null });

  // Body: torso length and hip height, each over the whole run.
  {
    const ranged = (measure: 'torsoLength' | 'hipTravel', label: string, subject: string, points: string[], valueOf: (side: Side, i: number) => number | null, why: string | null): MeasureResult => {
      const m: MeasureResult = { measure, label, subjects: [subject], overBar: 0, findings: [], notMeasured: why, bar: `render range < ${BARS.bounce} × reference range`, source: null };
      if (why !== null) return m;
      const va = Array.from({ length: n }, (_, i) => valueOf(A, i));
      const vb = Array.from({ length: n }, (_, i) => valueOf(B, i));
      const ga = va.filter((v): v is number => v !== null);
      const gb = vb.filter((v): v is number => v !== null);
      if (ga.length === 0 || gb.length === 0) {
        m.notMeasured = `${points.join(' and ')} on no frame of ${ga.length === 0 ? 'the reference' : 'the render'}`;
        return m;
      }
      const ra = Math.max(...ga) - Math.min(...ga);
      const rb = Math.max(...gb) - Math.min(...gb);
      m.ranges = { [subject]: { reference: ra, render: rb } };
      if (rb < BARS.bounce * ra) {
        const med = median(ga);
        let w = -1;
        for (let i = 0; i < n; i++) if (va[i] !== null && (w < 0 || Math.abs(va[i]! - med) > Math.abs(va[w]! - med))) w = i;
        m.overBar = 1;
        m.findings.push({
          unit: 'body', measure, subject, points, chain: null, frames: [0, n - 1], seconds: duration, over: n,
          worst: { frame: w, t: times[w]!, figure: rb / ra, reference: ra, render: rb },
          figureUnit: 'range ratio', bar: `render range < ${BARS.bounce} × reference range`, fix: 'motion', fixWhy: 'the render does not carry the reference\'s bounce: the motion lacks it',
        });
      }
      return m;
    };
    const torsoOf = (side: Side, i: number) => {
      const med = side === A ? torso.reference : torso.render;
      const a = positionOf(side.frames[i]!, 'mid_hip');
      const b = positionOf(side.frames[i]!, 'mid_shoulder');
      return med === null || a === null || b === null ? null : dist(a, b) / med;
    };
    const hipOf = (side: Side, i: number) => {
      const hw = side === A ? hipWidth.reference : hipWidth.render;
      const a = positionOf(side.frames[i]!, 'mid_hip');
      return hw === null || a === null ? null : a[1] / hw;
    };
    const torsoWhy = torso.reference === null || torso.render === null ? `mid_hip → mid_shoulder has no length on any frame of ${torso.reference === null ? 'the reference' : 'the render'}` : null;
    const hipWhy = hipWidth.reference === null || hipWidth.render === null ? `r_hip → l_hip has no length on any frame of ${hipWidth.reference === null ? 'the reference' : 'the render'}, so there is no hip width to normalise by` : null;
    units.push({
      unit: 'body',
      measures: [
        ranged('torsoLength', 'torso length', 'torso', ['mid_hip', 'mid_shoulder'], torsoOf, torsoWhy),
        ranged('hipTravel', 'hip vertical travel', 'hip', ['mid_hip'], hipOf, hipWhy),
      ],
      notMeasured: null,
    });
  }

  // Legs: directions, and the foot plant.
  const footPlant = (): MeasureResult => {
    const m: MeasureResult = { measure: 'footPlant', label: 'foot plant', subjects: ['foot_r', 'foot_l'], overBar: 0, findings: [], notMeasured: null, bar: `render > ${BARS.footMoving} while reference < ${BARS.footStill} hip widths/frame`, source: null };
    if (hipWidth.reference === null || hipWidth.render === null) {
      m.notMeasured = `r_hip → l_hip has no length on any frame of ${hipWidth.reference === null ? 'the reference' : 'the render'}, so there is no hip width to measure speed in`;
      return m;
    }
    for (const side of ['r', 'l'] as const) {
      const ankle = side === 'r' ? 'r_ankle' : 'l_ankle';
      const speed = (s: Side, hw: number, i: number): number | null => {
        if (i === 0) return null;
        const a = positionOf(s.frames[i - 1]!, ankle);
        const b = positionOf(s.frames[i]!, ankle);
        return a === null || b === null ? null : dist(a, b) / hw;
      };
      const s: Series = { figure: [], over: [], reference: [], render: [] };
      for (let i = 0; i < n; i++) {
        const a = speed(A, hipWidth.reference, i);
        const b = speed(B, hipWidth.render, i);
        if (a === null || b === null) {
          s.figure.push(NaN);
          s.over.push(false);
          s.reference.push(NaN);
          s.render.push(NaN);
          continue;
        }
        s.figure.push(b);
        s.over.push(b > BARS.footMoving && a < BARS.footStill);
        s.reference.push(a);
        s.render.push(b);
      }
      m.overBar += count(s.over);
      m.findings.push(...findingsOf(s, (frames, over, worst) => ({
        unit: 'legs', measure: 'footPlant', subject: `foot_${side}`, points: [ankle], chain: null, frames, seconds: secondsOf(frames), over, worst,
        figureUnit: 'hip widths per frame', bar: `render > ${BARS.footMoving} while reference < ${BARS.footStill} hip widths per frame`, fix: 'motion', fixWhy: 'the foot is still in the video and slides in the render: the motion moves it',
      })));
    }
    m.findings.sort(byWorst);
    return m;
  };
  units.push({ unit: 'legs', measures: [directions('legs'), footPlant()], notMeasured: null });

  // Cloth.
  let cloth: Comparison['cloth'] = null;
  if (input.cloth === null) {
    units.push({ unit: 'cloth', measures: [], notMeasured: 'no cloth tracks (--cloth-reference and --cloth-render)' });
  } else {
    const { measures, result, why } = compareCloth(input.cloth, input.retargetScale, times, torso, secondsOf);
    cloth = result;
    units.push({ unit: 'cloth', measures, notMeasured: why });
  }

  const findings = units.flatMap((u) => u.measures.flatMap((m) => m.findings));
  return { frames: n, duration, times, hipWidth, torso, units, findings, cloth };
}

function sameTimes(p: Problems, code: string, aw: string, a: readonly number[], bw: string, b: readonly number[]): void {
  const off: string[] = [];
  let k = 0;
  for (let i = 0; i < a.length; i++) {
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
