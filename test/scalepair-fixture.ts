import { expect } from 'bun:test';

export function noRecommendation(line: string | null): void {
  expect(line).not.toBeNull();
  expect(line).toContain('see docs/REFERENCE.md "The map: rig-pose-map/1", translate.scale rule');
  expect(line).not.toContain('steadier mapped pair:');
  expect(line).not.toContain('no steadier viable pair');
}
