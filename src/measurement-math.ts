/** Median of sorted, finite, nonempty readings. Keep the usual rounding unless the sum overflows. */
export function sortedMedian(values: readonly number[]): number {
  const mid = values.length >> 1;
  if (values.length % 2 === 1) return values[mid]!;
  const a = values[mid - 1]!;
  const b = values[mid]!;
  const sum = a + b;
  return Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2;
}

/** A finite value too large to scale for rounding already has no fractional digits. */
export function roundMeasurement(value: number, digits: number): number {
  const scale = 10 ** digits;
  const scaled = value * scale;
  return Number.isFinite(scaled) ? Math.round(scaled) / scale : value;
}
