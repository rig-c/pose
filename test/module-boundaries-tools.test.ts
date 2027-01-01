import { expect, test } from 'bun:test';
import { minScoreOf, pointsOf, windowsOf } from '../tools/measurement-inputs.ts';

test('both measurements accept nonnegative score thresholds and reject blank or non-finite input', () => {
  expect(minScoreOf('0')).toBe(0);
  expect(minScoreOf('0.3')).toBe(0.3);
  expect(minScoreOf('1.25')).toBe(1.25);
  for (const raw of ['', '  ', '-0.01', 'NaN', 'Infinity', '-Infinity', '1e400', '0.3px']) {
    expect(() => minScoreOf(raw)).toThrow('--min-score');
  }
});

test('pelvis windows include both endpoints and must fit the reference frame count', () => {
  expect(windowsOf('0-0', 1)).toEqual([[0, 0]]);
  expect(windowsOf('0-2,3-4', 5)).toEqual([[0, 2], [3, 4]]);
  expect(() => windowsOf('0-0', 0)).toThrow('--windows');
  for (const raw of [
    '', ' ', '0', '-1', '1-', '0-1-2', '0-1,', '0-1,,2-3', '0-1,3-2',
    '-1-3', '1--2', '0.5-2', '1-2.5', '0-5', '5-5', 'NaN-1', '0-Infinity', '0-1e400',
  ]) {
    expect(() => windowsOf(raw, 5)).toThrow('--windows');
  }
});

test('smoothing preserves named points in order and rejects missing list entries', () => {
  expect(pointsOf('constructor:tip,hip,__proto__')).toEqual(['constructor:tip', 'hip', '__proto__']);
  for (const raw of ['', ' ', ',hip', 'hip,', 'hip,,arm:tip', 'hip,  ,arm:tip']) {
    expect(() => pointsOf(raw)).toThrow('--points');
  }
});
