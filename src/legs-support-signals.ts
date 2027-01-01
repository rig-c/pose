import { JUMP_RISE, SIDES, STILL_FRAMES, STILL_SPEED, percentile, type Feet, type Pt, type Side, type SpeedSignal, type SupportSignal } from './legs-model.ts';
import { rollingFloor, runs } from './legs-floor.ts';
import { Problems } from './problems.ts';

/** Measure leg lengths and lift above the rolling floor before reading support. */
export function liftSignals(ankle: Record<Side, readonly Pt[]>, hip: Record<Side, readonly Pt[]>, times: readonly number[], n: number) {
  const legLength = {} as Record<Side, number>;
  const problems = new Problems();
  for (const s of SIDES) {
    if (ankle[s].length !== n || hip[s].length !== n) {
      problems.add('LEGS_MAP', `side "${s}" has ${ankle[s].length} ankle and ${hip[s].length} hip samples; support needs ${n} of each`);
      continue;
    }
    const lengths = ankle[s].map((a, i) => {
      const h = hip[s][i];
      return a === undefined || h === undefined ? NaN : Math.hypot(a[0] - h[0], a[1] - h[1]);
    });
    const invalid = lengths.findIndex((length) => !Number.isFinite(length));
    if (invalid >= 0) problems.add('LEGS_MAP', `side "${s}" has hip-to-ankle picture length ${lengths[invalid]}px on frame ${invalid}; support needs finite lengths`);
    legLength[s] = percentile(lengths, 0.5);
    if (invalid < 0 && !(legLength[s] > 0)) problems.add('LEGS_MAP', `side "${s}" has median hip-to-ankle picture length ${legLength[s]}px; support needs a positive length`);
  }
  problems.throwIfAny();
  const mean = (legLength.r + legLength.l) / 2;
  // A jump: both ankles and mid_hip above their rolling floors, for ≥ JUMP_FRAMES frames.
  // #101: at a hand-over the front foot has not landed yet while the back ankle lifts its heel; when
  // the front foot lands (the first frame after its lifted run) while the back ankle stays up, a back
  // ankle that holds its height in y (< STILL_SPEED a frame for STILL_FRAMES frames) is a raised heel.
  const midY = hip.r.map((h, i) => (h[1] + hip.l[i]![1]) / 2);
  const rises: Array<{ ys: number[]; unit: number }> = [
    { ys: ankle.r.map((a) => a[1]), unit: legLength.r },
    { ys: ankle.l.map((a) => a[1]), unit: legLength.l },
    { ys: midY, unit: mean },
  ];
  const up = rises.map(({ ys, unit }) => {
    const floor = rollingFloor(ys, times);
    return ys.map((y, i) => floor[i]! - y > JUMP_RISE * unit);
  });
  const ankleRuns = { r: runs(up[0]!), l: runs(up[1]!) };
  const stillY = (s: Side, from: number): boolean => {
    if (from + STILL_FRAMES > n) return false;
    for (let k = from; k < from + STILL_FRAMES; k++) {
      if (!up[s === 'r' ? 0 : 1]![k] || Math.abs(ankle[s][k]![1] - ankle[s][k - 1]![1]) / legLength[s] >= STILL_SPEED) return false;
    }
    return true;
  };
  const raisedHeel = (a: number, b: number): boolean => {
    const rSpan = ankleRuns.r.find(([s, e]) => s <= a && b <= e)!;
    const lSpan = ankleRuns.l.find(([s, e]) => s <= a && b <= e)!;
    if (rSpan[1] === lSpan[1]) return false;
    const [fSpan, back]: [[number, number], Side] = rSpan[1] < lSpan[1] ? [rSpan, 'l'] : [lSpan, 'r'];
    return stillY(back, fSpan[1] + 1);
  };
  const lifted = Array.from({ length: n }, (_, i) => up.every((u) => u[i]));
  return { legLength, mean, midY, up, raisedHeel, lifted };
}

/** Resolve each frontal support span from ankle contact, keeping height where speed cannot decide. */
export function frontalSupports(height: readonly (Side | null)[], sig: SpeedSignal) {
  const n = height.length;
  const other = (s: Side): Side => (s === 'r' ? 'l' : 'r');
  const support: Array<Side | null> = new Array<Side | null>(n).fill(null);
  const by: SupportSignal['by'] = new Array<'speed' | 'height' | null>(n).fill(null);
  const fromHeight = (i: number) => {
    support[i] = height[i]!;
    by[i] = height[i] === null ? null : 'height';
  };
  for (let i = 0; i < n; i++) {
    const c = sig.contact[i] ?? null;
    if (c === 'r' || c === 'l') {
      support[i] = c;
      by[i] = 'speed';
    } else if (c === 'both') {
      let b = i;
      while (b + 1 < n && sig.contact[b + 1] === 'both') b++;
      const before = i > 0 ? (support[i - 1] ?? null) : null;
      const after = b + 1 < n ? (sig.contact[b + 1] ?? null) : null;
      const landed: Side | null = before !== null ? other(before) : after === 'r' || after === 'l' ? after : null;
      for (let k = i; k <= b; k++) {
        if (landed === null) fromHeight(k);
        else {
          support[k] = landed;
          by[k] = 'speed';
        }
      }
      i = b;
    } else fromHeight(i);
  }
  const supports: Feet['supports'] = [];
  const changes: Feet['changes'] = [];
  for (let i = 0; i < n; i++) {
    const s = support[i];
    if (s === null || s === undefined) continue;
    const prev = i > 0 ? (support[i - 1] ?? null) : null;
    if (prev !== s) changes.push({ frame: i, from: prev, to: s });
    const last = supports[supports.length - 1];
    if (last !== undefined && last.side === s && last.frames[1] === i - 1) last.frames[1] = i;
    else supports.push({ side: s, frames: [i, i] });
  }
  return { support, supports, changes, by };
}
