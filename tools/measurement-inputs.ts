import { isObject, typeName } from '../src/problems.ts';

/** Validate the measurement tools' arguments before posing or running a candidate. */
export function minScoreOf(raw: string): number {
  const score = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(score) || score < 0) {
    throw new Error(`--min-score is ${JSON.stringify(raw)}; expected a finite number ≥ 0`);
  }
  return score;
}

export function pointsOf(raw: string): string[] {
  const points = raw.split(',');
  if (points.some((point) => point.trim() === '')) {
    throw new Error(`--points is ${JSON.stringify(raw)}; expected a comma-separated list of non-empty rig points`);
  }
  return points;
}

export function measuredPoint(point: [number, number] | null, name: string, frame: number): [number, number] {
  if (point === null || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
    throw new Error(`--points ${JSON.stringify(name)} at frame ${frame} is ${point === null ? 'absent' : `(${point})`}; expected a rig point with finite coordinates`);
  }
  return point;
}

export function shoulderUnit(scale: number, pixels: number): number {
  const width = scale * pixels;
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(1 / width)) {
    throw new Error(`median shoulder width ${pixels}px × rig scale ${scale} is ${width}; expected a positive finite width with a finite reciprocal`);
  }
  return width;
}

function frameRange(value: unknown, n: number): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && Number.isInteger(value[0]) && Number.isInteger(value[1])
    && value[0] >= 0 && value[0] <= value[1] && value[1] < n;
}

export function windowsOf(raw: string, n: number): [number, number][] {
  return raw.split(',').map((part) => {
    const fields = part.split('-');
    const range = fields.map(Number);
    if (fields.some((v) => v.trim() === '') || !frameRange(range, n)) {
      throw new Error(`--windows entry ${JSON.stringify(part)} must be first-last with integer frames 0 ≤ first ≤ last < ${n}`);
    }
    return range;
  });
}

/** The pelvis tool expands these spans frame by frame, including both endpoints. */
export function checkFeetSpans(feet: unknown, n: number): void {
  if (feet == null) return;
  if (!isObject(feet)) throw new Error(`--report feet is ${typeName(feet)}; expected an object or null`);
  for (const key of ['jumps', 'supports', 'tracked'] as const) {
    const rows = feet[key];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw new Error(`--report feet.${key} is ${typeName(rows)}; expected an array`);
    for (const [i, row] of (rows as unknown[]).entries()) {
      const where = `--report feet.${key}[${i}]`;
      let frames = row;
      if (key !== 'jumps') {
        if (!isObject(row)) throw new Error(`${where} is ${typeName(row)}; expected a side and frames`);
        if (row.side !== 'r' && row.side !== 'l') throw new Error(`${where}.side is ${typeName(row.side)}; expected "r" or "l"`);
        frames = row.frames;
      }
      if (!frameRange(frames, n)) {
        const found = Array.isArray(frames) ? `[${Array.from(frames, typeName).join(', ')}]` : typeName(frames);
        throw new Error(`${where} has frames ${found}; expected integers 0 ≤ first ≤ last < ${n}`);
      }
    }
  }
}

export function readMeasurementInput<T>(tool: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    process.stderr.write(`${tool}: ${(error as Error).message}\n`);
    process.exit(2);
  }
}
