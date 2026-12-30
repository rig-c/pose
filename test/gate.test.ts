/**
 * #208: Two-reference regression gate and standing continuity assertions.
 * #375 adds the generated grounded run shared with #369, with support-foot
 * height held to generator truth, never to the report's selected supports.
 *
 * Every PR retargets both synthetic public reference scans (`dancer` — multi-set
 * gesture switching, symmetric hands-behind-head diamond, hands-on-hips short runs,
 * support-arm raised-arm entry, and beat-nod head excursion; `second` —
 * single-sheet continuous dance with large 2D head-to-neck nod excursions and
 * face pitch dial) and checks:
 *
 * 1. Standing continuity assertions on both references:
 *    - `GATE_DELTA_CEILING`: per-frame `|Δ|` of every `rotate` track <= declared ceiling,
 *      printing the maximum and its bone + frame.
 *    - `GATE_BRIDGE_ELBOW_INVERT`: elbow local angle (`sleeve_r1.rotate`, `sleeve_l1.rotate`) never
 *      crosses `±180°` (or exceeds `146°` local bend) inside a gesture-set bridge.
 *    - `GATE_SWITCH_DELTA`: no attachment switch frame with `|Δ|` on its chain's rotate tracks
 *      above its `±3` window ceiling.
 *    - `GATE_CLAMP_SATURATION`: clamp saturations at `±20°` on symmetric gesture sets counted and
 *      printed (`0` required).
 *    - `GATE_REFERENCE_FOLDS` (#231): `folds = 0` across all mesh attachments on every posed frame;
 *      a reference with no mesh attachments reports `SKIP` (never counted as a pass).
 * 2. Two-reference regression diff against the base output:
 *    - Every track that moved must be claimed by a `Claim-Track: <ref> <track> <frames> #<issue>`
 *      line in the PR body (`GATE_PR_BODY`) or commit messages; any unclaimed track or frame is
 *      refused as `GATE_UNCLAIMED_TRACK`.
 *    - Unclaimed tracks must be byte-identical.
 * 3. Mutants for every assertion:
 *    - Reintroducing #205's unbounded nod residual (`headNodReading.residual`) goes red by name on
 *      BOTH references (`dancer` and `second`).
 *    - Reintroducing #206's world-space bridge interpolation goes red by name
 *      (`GATE_BRIDGE_ELBOW_INVERT` and `GATE_UNCLAIMED_TRACK`).
 *    - Planted mutants for `GATE_DELTA_CEILING`, `GATE_SWITCH_DELTA`, `GATE_CLAMP_SATURATION`, and
 *      `GATE_REFERENCE_FOLDS` each go red by name.
 *    - A PR change that claims its moved track is green; the same change with the claim removed
 *      is red (`GATE_UNCLAIMED_TRACK`).
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { assertReportSurfaces } from './surface.ts';
import {
  SLOW,
  wrap,
  made,
  tempDir,
  setupDancerRef,
  setupSecondRef,
  setupRunRef,
  type RefRunOutput,
  runReference,
} from './gate-fixture.ts';
import { checkRunSupport, checkContinuity } from './gate-continuity.ts';
import { parseTrackClaims, diffReferenceTracks, formatGateTable } from './gate-claims.ts';
import { withGateBase } from './gate-base.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#208: two-reference regression gate and standing continuity assertions with mutants', () => {
  test('Bar 1 & Bar 3 and #375: both references and the generated run are green; compare every track to an available PR base', () => {
    const work = tempDir();
    const outputs = [setupDancerRef(work), setupSecondRef(work), setupRunRef(work)].map((ref) => runReference(ref));
    assertReportSurfaces(outputs.map((out) => [out.ref.name, out.report] as const));
    const continuity = outputs.map((out) => checkContinuity(out));
    const support = checkRunSupport(outputs[2]!);
    console.log(`GATE_SUPPORT_FOOT_HEIGHT: run ${support.grounded} generator-grounded / ${support.airborne} airborne frames, floor 0; max ${support.worst.toFixed(8)} L at ${support.bone} frame ${support.frame} (bar ≤ 0.01 L)`);
    expect(support.grounded).toBe(80);
    expect(support.airborne).toBe(120);
    expect(support.failures).toEqual([]);

    withGateBase((baseCLI, claimSource) => {
      const claims = parseTrackClaims(claimSource);
      const baseWork = tempDir();
      const base = baseCLI === undefined ? undefined
        : [setupDancerRef(baseWork), setupSecondRef(baseWork), setupRunRef(baseWork)].map((ref) => runReference(ref, baseCLI));
      const rows = outputs.map((out, i) => ({
        cont: continuity[i]!, diff: base === undefined ? undefined : diffReferenceTracks(base[i]!, out, claims),
      }));
      console.log(`\n=== GATE (#208, #375): reference regression & continuity ===\n${formatGateTable(rows)}\n`);
      for (const row of rows) {
        expect(row.cont.failures).toEqual([]);
        if (row.diff !== undefined) expect(row.diff.failures).toEqual([]);
      }
    });
    expect(continuity[0]!.foldsStatus).toBe('PASS');
    expect(continuity[0]!.foldedFrames).toBe(0);
    expect(continuity[0]!.meshCount).toBe(1);
    for (const cont of continuity.slice(1)) {
      expect(cont.foldsStatus).toBe('SKIP');
      expect(cont.foldedFrames).toBeNull();
      expect(cont.meshCount).toBe(0);
    }
  }, SLOW);

  test('Bar 2: a PR that changes one track and claims it is green; the same PR with the claim removed is red by name', () => {
    const work = tempDir();
    const baseDancer = runReference(setupDancerRef(work));

    // Candidate moves sleeve_r1.rotate on frames 8..11 by +3.5°.
    const candDancer: RefRunOutput = {
      ...baseDancer,
      tracks: baseDancer.tracks.map((t) => {
        if (t.bone !== 'sleeve_r1' || t.property !== 'rotate') return t;
        const keys = t.keys.map((k, idx) =>
          idx >= 8 && idx <= 11 ? { ...k, v: [+(wrap((k.v as number[])[0]! + 3.5)).toFixed(4)] } : k,
        );
        return { ...t, keys };
      }),
    };

    const claims = parseTrackClaims('Summary\nClaim-Track: dancer sleeve_r1.rotate 8..11 #206\n');
    const withClaim = diffReferenceTracks(baseDancer, candDancer, claims);
    expect(withClaim.movedTracks).toEqual(['sleeve_r1.rotate']);
    expect(withClaim.claimedTracks).toEqual(['sleeve_r1.rotate']);
    expect(withClaim.unclaimedTracks).toEqual([]);
    expect(withClaim.failures).toEqual([]);

    const withoutClaim = diffReferenceTracks(baseDancer, candDancer, []);
    expect(withoutClaim.movedTracks).toEqual(['sleeve_r1.rotate']);
    expect(withoutClaim.claimedTracks).toEqual([]);
    expect(withoutClaim.unclaimedTracks).toEqual(['sleeve_r1.rotate']);
    expect(withoutClaim.failures).toHaveLength(1);
    expect(withoutClaim.failures[0]).toContain('GATE_UNCLAIMED_TRACK: dancer track "sleeve_r1.rotate" moved on unclaimed frame(s) 8..11');
  }, SLOW);
});
