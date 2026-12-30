import { afterEach, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { diffReferenceTracks } from './gate-claims.ts';
import { checkContinuity } from './gate-continuity.ts';
import { made, runReference, setupRunRef, SLOW, tempDir } from './gate-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

test('the run gate includes the rotation ceiling and refuses an unclaimed missing track', () => {
  const out = runReference(setupRunRef(tempDir()));
  const head = out.tracks.find((t) => t.bone === 'head' && t.property === 'rotate')!;
  expect(diffReferenceTracks(out, out, []).failures).toEqual([]);
  const missing = { ...out, tracks: out.tracks.filter((t) => t !== head) };
  expect(diffReferenceTracks(out, missing, []).failures).toEqual([
    'GATE_UNCLAIMED_TRACK: run track "head.rotate" was removed without a Claim-Track declaration',
  ]);

  for (const degrees of [44.999, 45, 45.001]) {
    const step = { ...head, keys: head.keys.map((key, i) => ({ ...key, v: [i === 0 ? 0 : degrees] })) };
    const candidate = { ...out, tracks: out.tracks.map((t) => t === head ? step : t) };
    const verdict = checkContinuity(candidate);
    expect(verdict.maxDelta).toBeCloseTo(degrees, 6);
    if (degrees <= 45) expect(verdict.failures).toEqual([]);
    else expect(verdict.failures).toEqual([expect.stringContaining('GATE_DELTA_CEILING: run track "head.rotate" frame 1 ')]);
  }
}, SLOW);
