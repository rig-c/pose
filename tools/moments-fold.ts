/**
 * Match a finite fold time to the first nearest frame. Pose times increase,
 * but rounding to microseconds can leave several frames at one time.
 */
export function nearestFoldFrame(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (times[mid]! < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return 0;
  const distance = Math.abs(times[lo - 1]! - t);
  if (lo < times.length && Math.abs(times[lo]! - t) < distance) return lo;

  // The left neighbour wins ties. Even distinct earlier times can subtract
  // to the same floating-point distance, so find the start of that plateau.
  hi = lo - 1;
  lo = 0;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (Math.abs(times[mid]! - t) > distance) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
