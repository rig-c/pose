import type { Pt, Side, Feet, Step } from './legs-model.ts';
import { SIDES, JUMP_FRAMES, PLANT_SWITCH, PLANT_SWITCH_SECONDS } from './legs-model.ts';
import { runs } from './legs-floor.ts';
import { Refusal } from './problems.ts';
import { liftSignals } from './legs-support-signals.ts';
import { stepSpeeds } from './legs-ankle-speed.ts';
import { loweredRuns, sideRuns } from './legs-support-runs.ts';

const lowerSide = (ankle: Record<Side, readonly Pt[]>, rOk: boolean, lOk: boolean, i: number): Side => {
  if (rOk && lOk) return ankle.l[i]![1] > ankle.r[i]![1] ? 'l' : 'r';
  return rOk ? 'r' : 'l';
};

/** The support read from ankle height alone: the rules in `legs.ts`, #113's included (the whole reading before rig-c/pose#280). */
export function heightSupportsOf(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, times: readonly number[], secondsOf: (run: [number, number]) => number, inPlace: boolean, lowerAnkle: boolean): Feet {
  if (inPlace || !lowerAnkle) return readSupports(ankle, hip, times, secondsOf, inPlace, false).feet;
  const { feet, released } = readSupports(ankle, hip, times, secondsOf, false, true);
  // #113 changes support eligibility only. Reuse the same measured legs and
  // flights for the comparison, including the rolling floors and push-offs.
  const before = chooseSupports(ankle, feet.legLength, feet.jumps, secondsOf, false, false).feet.support;
  const lowered = loweredRuns(feet, before, released);
  return { ...feet, lowered };
}

/** The reader; `released` (#113): the frames a supporting foot was released because the lower foot could not take support. */
function readSupports(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, times: readonly number[], secondsOf: (run: [number, number]) => number, inPlace: boolean, lowerAnkle: boolean): { feet: Feet; released: number[] } {
  const n = ankle.r.length;
  const { legLength, mean, midY, up, raisedHeel, lifted } = liftSignals(ankle, hip, times, n);
  if (!Number.isFinite(mean)) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `mean leg length ${mean}px from right ${legLength.r}px and left ${legLength.l}px; support needs a finite mean` }]);
  }
  const bad = midY.findIndex((y) => !Number.isFinite(y));
  if (bad >= 0) throw new Refusal([{ code: 'LEGS_MAP', text: `mid-hip y is ${midY[bad]}px on frame ${bad}; support needs finite heights` }]);
  // #142: a run's push-off lifts the ankles off the floor while mid_hip is already rising from its
  // crouch bottom; a jump starts at the first immediately preceding frame where both ankles are above
  // their rolling floors and mid_hip is rising, so the support span ends at its ankle's push-off.
  const jumps = runs(lifted).filter(([a, b]) => b - a + 1 >= JUMP_FRAMES && !raisedHeel(a, b));
  for (const j of jumps) while (j[0] > 1 && up[0]![j[0] - 1] && up[1]![j[0] - 1] && midY[j[0] - 1]! < midY[j[0] - 2]!) j[0]--;
  return chooseSupports(ankle, legLength, jumps, secondsOf, inPlace, lowerAnkle);
}

function chooseSupports(ankle: Record<Side, readonly Pt[]>, legLength: Feet['legLength'], jumps: Feet['jumps'], secondsOf: (run: [number, number]) => number, inPlace: boolean, lowerAnkle: boolean): { feet: Feet; released: number[] } {
  const n = ankle.r.length;
  const mean = (legLength.r + legLength.l) / 2;
  const switchGap = PLANT_SWITCH * mean;
  const jump = new Array<boolean>(n).fill(false);
  for (const [a, b] of jumps) for (let i = a; i <= b; i++) jump[i] = true;
  const { moving, still } = stepSpeeds(ankle, legLength, inPlace);
  const support: Array<Side | null> = new Array<Side | null>(n).fill(null);
  const trkAt: Array<Side | null> = new Array<Side | null>(n).fill(null);
  const changes: Feet['changes'] = [];
  const steps: Step[] = [];
  const open: Partial<Record<Side, Step>> = {};
  let cur: Side | null = null;
  let lowerFrom = -1;
  let freeFrom = -1;
  const released: number[] = [];
  const rAnkle = ankle.r;
  const lAnkle = ankle.l;
  for (let i = 0; i < n; i++) {
    // A released ankle re-plants once it has been still for STILL_FRAMES frames.
    for (const s of SIDES) {
      const st = open[s];
      if (st !== undefined && still(s, i)) {
        st.replant = i;
        st.frames[1] = i - 1;
        delete open[s];
      }
    }
    if (jump[i]) {
      cur = null;
      lowerFrom = -1;
      freeFrom = -1;
      continue;
    }
    const ry = rAnkle[i]![1];
    const ly = lAnkle[i]![1];
    const gapLR = ly - ry;
    const freeR = open.r === undefined && !moving('r', i);
    const freeL = open.l === undefined && !moving('l', i);
    // #113: a foot higher than the other by PLANT_SWITCH leg lengths or more does not take support.
    const higherR = gapLR >= switchGap;
    const higherL = -gapLR >= switchGap;
    const mayR = freeR && !(lowerAnkle && higherR);
    const mayL = freeL && !(lowerAnkle && higherL);
    if (cur !== null && moving(cur, i)) {
      const other: Side = cur === 'r' ? 'l' : 'r';
      const to: Side | null = (other === 'r' ? mayR : mayL) ? other : null;
      const st: Step = { side: cur, frames: [i, n - 1], replant: null, to };
      steps.push(st);
      open[cur] = st;
      if (to !== null) changes.push({ frame: i, from: cur, to });
      cur = to;
      lowerFrom = -1;
      freeFrom = -1;
    } else if (cur === null) {
      if (mayR || mayL) {
        cur = lowerSide(ankle, mayR, mayL, i);
        changes.push({ frame: i, from: null, to: cur });
        lowerFrom = -1;
        freeFrom = -1;
      }
    } else {
      const other: Side = cur === 'r' ? 'l' : 'r';
      const otherFree = other === 'r' ? freeR : freeL;
      const curHigher = cur === 'r' ? higherR : higherL;
      if ((otherFree || lowerAnkle) && curHigher) {
        if (lowerFrom < 0) lowerFrom = i;
        if (otherFree) {
          if (freeFrom < 0) freeFrom = i;
          // #102: once confirmed over PLANT_SWITCH_SECONDS, the incoming foot takes support from the landing frame it crossed the margin on.
          if (secondsOf([freeFrom, i]) >= PLANT_SWITCH_SECONDS - 1e-9) {
            for (let k = freeFrom; k < i; k++) support[k] = other;
            changes.push({ frame: freeFrom, from: cur, to: other });
            cur = other;
            lowerFrom = -1;
            freeFrom = -1;
          }
        } else {
          freeFrom = -1;
          if (secondsOf([lowerFrom, i]) >= PLANT_SWITCH_SECONDS - 1e-9) {
            cur = null; // #113: the lower foot may not take support (released, or moving); neither foot supports
            released.push(i);
            lowerFrom = -1;
          }
        }
      } else {
        lowerFrom = -1;
        freeFrom = -1;
      }
    }
    if (lowerAnkle && cur === null && released[released.length - 1] !== i && ((freeR && higherR) || (freeL && higherL))) {
      trkAt[i] = ly > ry ? 'l' : 'r';
    }
    support[i] = cur;
  }
  const supports = sideRuns(support);
  const tracked = sideRuns(trkAt);
  return { feet: { legLength, support, supports, jumps, steps, changes, ...(tracked.length > 0 ? { tracked } : {}) }, released };
}
