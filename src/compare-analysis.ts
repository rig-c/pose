import {
  type CompareInput,
  type Comparison,
  type FixClass,
  type UnitResult,
  type MeasureResult,
  BARS,
  type Side,
} from './compare-model.ts';
import { comparisonSegments } from './compare-validation.ts';
import { positionOf, dist, wristScore } from './compare-points.ts';
import { checkCloth, checkSamples, finite, scaleOf } from './compare-analysis-boundaries.ts';
import { comparisonSeries, type Series } from './compare-analysis-series.ts';
import { bodyUnit } from './compare-analysis-body.ts';
import { type Body18 } from './joints.ts';
import { HAND_POINTS } from './compare-readers.ts';
import { compareCloth } from './compare-cloth.ts';

/** Compare the render with the reference. Refuses (by name) inputs that are not one time base or lack a mapped segment's joints. */
export function compare(input: CompareInput): Comparison {
  const { reference: A, render: B, map } = input;
  const n = A.frames.length;
  checkSamples(input);
  const segments = comparisonSegments(input);

  const { times, secondsOf, duration, findingsOf, byWorst, count, angleSeries } = comparisonSeries(input);
  const hipWidth = { reference: scaleOf(A, 'r_hip', 'l_hip'), render: scaleOf(B, 'r_hip', 'l_hip') };
  const torso = { reference: scaleOf(A, 'mid_hip', 'mid_shoulder'), render: scaleOf(B, 'mid_hip', 'mid_shoulder') };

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
    const unread: string[] = [];
    for (const sg of segs) {
      const s = angleSeries(sg.joints[0], sg.joints[1], bar);
      if (!s.figure.some(Number.isFinite)) unread.push(`${sg.chain}/${sg.bone}`);
      m.overBar += count(s.over);
      m.findings.push(...findingsOf(s, (frames, over, worst) => {
        const [fix, fixWhy] = directionFix(sg.chain, worst.frame);
        return { unit, measure: 'direction', subject: `${sg.chain}/${sg.bone}`, points: [...sg.joints], chain: sg.chain, frames, seconds: secondsOf(frames), over, worst, figureUnit: 'deg', bar: `> ${bar}°`, fix, fixWhy };
      }));
    }
    if (unread.length) m.notMeasured = `${unread.join(', ')}: no frame with a measurable direction on both sides`;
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
    let measured = false;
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
        measured = true;
        s.figure.push(finite(a - b, `hand_${side} frame ${i} score gap`, 'COMPARE_HANDS'));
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
    if (!measured) m.notMeasured = 'no frame has comparable hand scores';
    m.findings.sort(byWorst);
    return m;
  };
  units.push({ unit: 'arms', measures: [directions('arms'), visibility()], notMeasured: null });

  units.push(bodyUnit(input, hipWidth, torso, duration));

  // Legs: directions, and the foot plant.
  const footPlant = (): MeasureResult => {
    const m: MeasureResult = { measure: 'footPlant', label: 'foot plant', subjects: ['foot_r', 'foot_l'], overBar: 0, findings: [], notMeasured: null, bar: `render > ${BARS.footMoving} while reference < ${BARS.footStill} hip widths/frame`, source: null };
    if (hipWidth.reference === null || hipWidth.render === null) {
      m.notMeasured = `r_hip → l_hip has no length on any frame of ${hipWidth.reference === null ? 'the reference' : 'the render'}, so there is no hip width to measure speed in`;
      return m;
    }
    let measured = false;
    for (const side of ['r', 'l'] as const) {
      const ankle = side === 'r' ? 'r_ankle' : 'l_ankle';
      const speed = (s: Side, hw: number, i: number): number | null => {
        if (i === 0) return null;
        const a = positionOf(s.frames[i - 1]!, ankle);
        const b = positionOf(s.frames[i]!, ankle);
        return a === null || b === null ? null : finite(dist(a, b) / hw, `${s.where} frame ${i} ${ankle} speed`);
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
        measured = true;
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
    if (!measured) m.notMeasured = 'no ankle has consecutive positions on the same frames of both sides';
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
    checkCloth(result);
    cloth = result;
    units.push({ unit: 'cloth', measures, notMeasured: why });
  }

  const findings = units.flatMap((u) => u.measures.flatMap((m) => m.findings));
  return { frames: n, duration, times, hipWidth, torso, units, findings, cloth };
}
