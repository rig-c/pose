import type { Pt, Side, Feet, SpeedSignal, Contact, SupportSignal } from './legs-model.ts';
import { SIDES, STILL_SPEED, PLANT_SWITCH } from './legs-model.ts';
import { rangeOf, hipStepOf } from './legs-floor.ts';
import { Refusal } from './problems.ts';
import { frontalSupports } from './legs-support-signals.ts';
import { groundSpeeds } from './legs-ankle-speed.ts';

function checkSpeedSignalInputs(ankle: Record<Side, readonly Pt[]>, feet: Pick<Feet, 'legLength' | 'jumps'>): void {
  const n = ankle.r.length;
  if (ankle.l.length !== n) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `ankle lengths differ (right ${n}, left ${ankle.l.length}); speed signal needs one sample per frame on both sides` }]);
  }
  for (const s of SIDES) {
    const len = feet.legLength[s];
    if (!Number.isFinite(len) || len <= 0) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `side "${s}" has leg length ${len}px; speed signal needs a positive finite leg length` }]);
    }
    const row = ankle[s];
    for (let i = 0; i < n; i++) {
      const pt = Object.hasOwn(row, i) ? row[i] : undefined;
      if (pt === undefined || pt.length !== 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
        throw new Refusal([{ code: 'LEGS_MAP', text: `side "${s}" has invalid ankle ${pt} on frame ${i}; speed signal needs finite [x, y] samples` }]);
      }
    }
  }
  const mean = (feet.legLength.r + feet.legLength.l) / 2;
  if (!Number.isFinite(mean) || mean <= 0) {
    throw new Refusal([{ code: 'LEGS_MAP', text: `mean leg length ${mean}px from right ${feet.legLength.r}px and left ${feet.legLength.l}px; speed signal needs a positive finite mean` }]);
  }
  for (const [a, b] of feet.jumps) {
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a || b >= n) {
      throw new Refusal([{ code: 'LEGS_MAP', text: `jump span [${a}, ${b}] outside [0, ${n - 1}]; speed signal needs valid jump frame bounds` }]);
    }
  }
}

/**
 * The ankle's vertical speed as a support signal (rig-c/pose#280). A planted
 * foot moves with the ground: still under a fixed camera, or sliding at the
 * ground's speed in a gait drawn in place. Each side's ground speed is the
 * median of its ankle's vertical step over the frames outside every jump, and
 * a foot moves with it on a step that departs from it by less than
 * `STILL_SPEED` of that side's leg length. `contradict` lists the frames where
 * this and ankle height disagree in the way a frontal view's depth makes them.
 */
export function speedSignalOf(ankle: Record<Side, readonly Pt[]>, feet: Pick<Feet, 'legLength' | 'jumps'>): SpeedSignal {
  checkSpeedSignalInputs(ankle, feet);
  const n = ankle.r.length;
  const { jump, ground, withGround, mean, aloft } = groundSpeeds(ankle, feet, n);
  const down = (s: Side, i: number) => (withGround(s, i) || withGround(s, i + 1)) && !aloft(s, i);
  const contact: Contact[] = [];
  const contradict: number[] = [];
  let read = 0;
  for (let i = 0; i < n; i++) {
    if (jump[i]) {
      contact.push(null);
      continue;
    }
    read++;
    const r = down('r', i);
    const l = down('l', i);
    contact.push(r && l ? 'both' : r ? 'r' : l ? 'l' : null);
    const gap = ankle.l[i]![1] - ankle.r[i]![1];
    const lower: Side | null = Math.abs(gap) < PLANT_SWITCH * mean ? null : gap > 0 ? 'l' : 'r';
    if (lower !== null && (lower === 'r' ? !r && l : !l && r)) contradict.push(i);
  }
  return { ground, contact, contradict, read };
}

/**
 * A clip whose two support signals contradict on more than this share of the
 * frames both read is read as a frontal view (rig-c/pose#280), when its stride
 * also shows in depth (`strideInDepth`).
 */
export const FRONTAL_DISAGREE = 0.05;

/**
 * rig-c/pose#280 / #379: the support from the ankle's vertical speed, on a
 * frontal view whose ground motion is resolved (`STILL_SPEED` of leg length).
 * Otherwise the feet are ankle height's, unchanged.
 */
export function frontalOf(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, feet: Feet): Feet {
  const sig = speedSignalOf(ankle, feet);
  const range = rangeOf(ankle, hip);
  const strideInDepth = SIDES.every((s) => range[s].y > range[s].x);
  const mean = (feet.legLength.r + feet.legLength.l) / 2;
  const hipStep = hipStepOf(hip, feet.jumps);
  const feetResolved = SIDES.every((s) => !(Math.abs(sig.ground[s]) < STILL_SPEED * feet.legLength[s]));
  const hipResolved = !(Math.abs(hipStep) < STILL_SPEED * mean);
  const groundResolved = feetResolved || hipResolved;
  const frontal = strideInDepth && sig.read > 0 && sig.contradict.length > FRONTAL_DISAGREE * sig.read;
  // rig-c/pose#379: the speed decides only where the ground's motion is resolved.
  const decides = frontal && groundResolved;
  const height = feet.support.map((s) => s ?? null);
  const signal = (by: SupportSignal['by']): SupportSignal => ({ contradict: sig.contradict, read: sig.read, range, frontal: decides, ground: sig.ground, hipStep, groundResolved, contact: sig.contact, height, by });
  if (!decides) return { ...feet, signal: signal(height.map((s) => (s === null ? null : 'height'))) };
  const { support, supports, changes, by } = frontalSupports(height, sig);
  return { legLength: feet.legLength, support, supports, jumps: feet.jumps, steps: [], changes, signal: signal(by) };
}
