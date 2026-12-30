/**
 * Mean |second difference| of a series of angles, degrees: |wrap(v[i+1] − v[i])
 * − wrap(v[i] − v[i−1])| over every i whose three frames `ok` admits (every
 * frame when it is omitted), and how many triples that was. null on none.
 */
export function meanSecondDiff(series: ReadonlyArray<readonly number[]>, ok?: (i: number) => boolean): { value: number | null; triples: number } {
  let sum = 0;
  let triples = 0;
  for (const v of series) {
    for (let i = 1; i + 1 < v.length; i++) {
      if (ok !== undefined && !(ok(i - 1) && ok(i) && ok(i + 1))) continue;
      sum += Math.abs(wrap(v[i + 1]! - v[i]!) - wrap(v[i]! - v[i - 1]!));
      triples++;
    }
  }
  return { value: triples === 0 ? null : sum / triples, triples };
}

export function wrap(deg: number): number {
  let d = deg % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export const r3 = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

/** Frames before the first with a direction take its value; none at all is a problem. */
export function fillLeading(angles: number[], none: () => void): void {
  const firstReal = angles.findIndex((a) => !Number.isNaN(a));
  if (firstReal < 0) {
    none();
    return;
  }
  for (let i = 0; i < firstReal; i++) angles[i] = angles[firstReal]!;
}
