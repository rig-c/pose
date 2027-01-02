import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CompiledDocument } from '@rig-c/core/core';
import { readPoseSequence } from '../src/pose.ts';
import { poseFrames } from '../src/verify.ts';
import {
  ROOT,
  MUTANTS,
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
import { parseTrackClaims, diffReferenceTracks } from './gate-claims.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#208: two-reference regression gate and standing continuity assertions with mutants', () => {
  test('#375 controls: generator ground survives false jump labels, a common vertical shift fails, and run track changes still require claims', () => {
    const out = runReference(setupRunRef(tempDir()));
    const truth = checkRunSupport(out);
    // Plant a report that declares every frame airborne and invents a floor.
    const mislabeled = { ...out, report: { ...out.report, feet: { jumps: [[0, out.ref.n - 1]], supports: [], floor: { y: 999 } } } };
    expect(checkRunSupport(mislabeled)).toEqual(truth);
    expect(truth.failures).toEqual([]);
    const times = readPoseSequence(readFileSync(out.ref.posePath, 'utf8'), 'fixture').frames.map((f) => f.t);
    const shifted = poseFrames(out.buildDoc, 'dance', times).map((frame) => new Map(
      [...frame].map(([name, bone]) => [name, { ...bone, worldY: bone.worldY + 10 }]),
    ));
    const bad = checkRunSupport(mislabeled, shifted);
    expect(bad.grounded).toBe(80);
    expect(bad.failures).toHaveLength(80);
    expect(bad.failures[0]).toContain('GATE_SUPPORT_FOOT_HEIGHT: run bone "leg_r1:tip" frame 0');
    console.log(`GATE_SUPPORT_FOOT_HEIGHT control: all feet shifted +10 world units with false all-air report; ${bad.failures.length}/80 grounded frames refused, max ${bad.worst.toFixed(6)} L`);
    const candidate: RefRunOutput = { ...out, tracks: structuredClone(out.tracks) };
    const track = candidate.tracks.find((t) => t.bone === 'hip' && t.property === 'translate')!;
    (track.keys[3]!.v as number[])[1]! += 1;
    const noClaim = diffReferenceTracks(out, candidate, []);
    expect(noClaim.failures.some((f) => f.includes('GATE_UNCLAIMED_TRACK: run track "hip.translate"'))).toBe(true);
    const claim = parseTrackClaims('Claim-Track: run hip.translate 3 #375');
    expect(diffReferenceTracks(out, candidate, claim).failures).toEqual([]);
    expect(diffReferenceTracks(out, candidate, parseTrackClaims('Claim-Track: run hip.translate 4 #375')).failures).toHaveLength(1);
    const spike: RefRunOutput = { ...out, tracks: structuredClone(out.tracks) };
    const rotate = spike.tracks.find((t) => t.bone === 'head' && t.property === 'rotate')!;
    (rotate.keys[3]!.v as number[])[0]! += 90;
    expect(checkContinuity(spike).failures.some((f) => f.includes('GATE_DELTA_CEILING: run track "head.rotate"'))).toBe(true);
  }, SLOW);

  test('Bar 1 mutants: reapplying #205 is red by name on BOTH references; reapplying #206 is red by name; each continuity assertion has a mutant that makes it fire', () => {
    const baseWork = tempDir();
    const baseDancer = runReference(setupDancerRef(baseWork));
    const baseSecond = runReference(setupSecondRef(baseWork));

    mkdirSync(MUTANTS, { recursive: true });
    const d205 = mkdtempSync(join(MUTANTS, 'm208-205-'));
    const d206 = mkdtempSync(join(MUTANTS, 'm208-206-'));
    try {
      for (const d of [d205, d206]) {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      }

      // Mutant #205: reintroduce unbounded headNodReading.residual instead of clampedY.
      // Must go red by name on BOTH references (dancer and second).
      {
        const pRet = join(d205, 'src', 'retarget-gestures.ts');
        const src = readFileSync(pRet, 'utf8');
        const from1 = 'const nodY = headNodReading.clampedY[i] ?? 0;';
        const from2 =
          'const nodCoupled = headNodReading !== null && headNodReading.residual.some((r) => r !== 0) ? headNodReading.clampedY : null;';
        expect(src.split(from1)).toHaveLength(2);
        const pNod = join(d205, 'src', 'retarget-nod.ts');
        const nod = readFileSync(pNod, 'utf8');
        expect(nod.split(from2)).toHaveLength(2);
        writeFileSync(pRet, src.replace(from1, 'const nodY = headNodReading.residual[i] ?? 0;'));
        writeFileSync(pNod, nod.replace(from2, 'const nodCoupled = headNodReading !== null ? headNodReading.residual : null;'));

        const mWork = tempDir();
        const mDancer = runReference(setupDancerRef(mWork), join(d205, 'cli.ts'));
        const mSecond = runReference(setupSecondRef(mWork), join(d205, 'cli.ts'));

        const diffD = diffReferenceTracks(baseDancer, mDancer, []);
        const diffS = diffReferenceTracks(baseSecond, mSecond, []);

        expect(diffD.failures.some((f) => f.includes('GATE_UNCLAIMED_TRACK') && f.includes('head.rotate'))).toBe(true);
        expect(diffD.failures.some((f) => f.includes('GATE_UNCLAIMED_TRACK') && f.includes('pitch_dial.rotate'))).toBe(true);
        expect(diffS.failures.some((f) => f.includes('GATE_UNCLAIMED_TRACK') && f.includes('head.rotate'))).toBe(true);
        expect(diffS.failures.some((f) => f.includes('GATE_UNCLAIMED_TRACK') && f.includes('pitch_dial.rotate'))).toBe(true);
      }

      // Mutant #206: reintroduce world-space bridge interpolation in switch.ts / retarget.ts.
      // Must go red by name (`GATE_BRIDGE_ELBOW_INVERT` and `GATE_UNCLAIMED_TRACK`).
      {
        const pSw = join(d206, 'src', 'switch-bridge-gesture.ts');
        const swSrc = readFileSync(pSw, 'utf8');
        const swFrom = 'const parentTg = parentBone !== undefined ? targets.get(parentBone) : undefined;';
        expect(swSrc.split(swFrom)).toHaveLength(2);
        writeFileSync(pSw, swSrc.replace(swFrom, 'const parentTg = undefined;'));

        const pRet = join(d206, 'src', 'retarget-bridges.ts');
        const retSrc = readFileSync(pRet, 'utf8');
        const from1 = 'const parentTg = bIdx > 0 ? targets.get(ch.bones[bIdx - 1]!) : undefined;';
        const from2 =
          'targets.get(bR1)![i] = wrap(inR1 + 0.45 * wrap(aR0 - drawnR0));\n            targets.get(bL1)![i] = wrap(inL1 + 0.45 * wrap(aL0 - drawnL0));';
        const from3 = 'if (set.anchor === undefined && set.symmetric !== true && set.support === undefined && loShow < s.frames[0]) {';
        expect(retSrc.split(from1)).toHaveLength(2);
        expect(retSrc.split(from2)).toHaveLength(2);
        expect(retSrc.split(from3)).toHaveLength(2);
        writeFileSync(
          pRet,
          retSrc.replace(from1, 'const parentTg = undefined;').replace(from2, '').replace(from3, 'if (false) {'),
        );

        const mWork = tempDir();
        const mDancer = runReference(setupDancerRef(mWork), join(d206, 'cli.ts'));
        const contD = checkContinuity(mDancer);
        const diffD = diffReferenceTracks(baseDancer, mDancer, []);

        expect(contD.failures.some((f) => f.includes('GATE_BRIDGE_ELBOW_INVERT'))).toBe(true);
        expect(diffD.failures.some((f) => f.includes('GATE_UNCLAIMED_TRACK') && f.includes('sleeve_r1.rotate'))).toBe(true);
      }

      // Mutant for GATE_DELTA_CEILING: a single-frame spike > 55° on a rotate track is refused by name.
      {
        const mutDelta: RefRunOutput = {
          ...baseSecond,
          tracks: baseSecond.tracks.map((t) => {
            if (t.bone !== 'head' || t.property !== 'rotate') return t;
            const keys = t.keys.map((k, idx) => (idx === 15 ? { ...k, v: [wrap((k.v as number[])[0]! + 65)] } : k));
            return { ...t, keys };
          }),
        };
        const contDl = checkContinuity(mutDelta);
        expect(contDl.failures.some((f) => f.includes('GATE_DELTA_CEILING'))).toBe(true);
      }

      // Mutant for GATE_SWITCH_DELTA: a switch boundary step > 25° on a support arm bone is refused by name.
      {
        const mutSwitch: RefRunOutput = {
          ...baseDancer,
          tracks: baseDancer.tracks.map((t) => {
            if (t.bone !== 'sleeve_l1' || t.property !== 'rotate') return t;
            const keys = t.keys.map((k, idx) => (idx === 22 ? { ...k, v: [wrap((k.v as number[])[0]! + 65)] } : k));
            return { ...t, keys };
          }),
        };
        const contSw = checkContinuity(mutSwitch);
        expect(contSw.failures.some((f) => f.includes('GATE_SWITCH_DELTA'))).toBe(true);
      }

      // Mutant for GATE_CLAMP_SATURATION: a symmetric gesture-set frame hitting the ±20° turn clamp is refused by name.
      {
        const mWork = tempDir();
        const refSat = setupDancerRef(mWork);
        const mapSat = JSON.parse(readFileSync(refSat.mapPath, 'utf8')) as {
          alternates: Array<{ name: string; drawn: Record<string, number> }>;
        };
        // Shift drawn angle on K1_sym so the posed world rotation is >= 20° from drawn, triggering GATE_CLAMP_SATURATION.
        mapSat.alternates[0]!.drawn.sleeve_r0 = 90;
        writeFileSync(refSat.mapPath, JSON.stringify(mapSat, null, 2));
        const contSat = checkContinuity({ ...baseDancer, ref: refSat });
        expect(contSat.clampSaturations).toBeGreaterThan(0);
        expect(contSat.failures.some((f) => f.includes('GATE_CLAMP_SATURATION'))).toBe(true);
      }

      // Mutant for GATE_REFERENCE_FOLDS (#231): a frame that folds a skirt mesh triangle is refused by name,
      // while a reference with no mesh attachments reports SKIP (never PASS).
      {
        const contNoMesh = checkContinuity(baseSecond);
        expect(contNoMesh.foldsStatus).toBe('SKIP');
        expect(contNoMesh.foldedFrames).toBeNull();

        const foldDoc: CompiledDocument = structuredClone(baseDancer.buildDoc);
        const anim = foldDoc.animations.find((a) => a.name === 'dance')!;
        const r0 = anim.timelines.bones.find((b) => b.name === 'leg_r0')!.timelines.find((t) => t.kind === 'rotate')!;
        const l0 = anim.timelines.bones.find((b) => b.name === 'leg_l0')!.timelines.find((t) => t.kind === 'rotate')!;
        r0.keys[15]!.values[0] = 60;
        r0.keys[15]!.stated.values[0] = 60;
        l0.keys[15]!.values[0] = -60;
        l0.keys[15]!.stated.values[0] = -60;
        const contFold = checkContinuity({ ...baseDancer, buildDoc: foldDoc });
        expect(contFold.foldsStatus).toBe('FAIL');
        expect(contFold.foldedFrames).toBe(1);
        expect(contFold.failures.some((f) => f.includes('GATE_REFERENCE_FOLDS') && f.includes('slot "skirt"') && f.includes('[15]'))).toBe(true);
      }
    } finally {
      rmSync(d205, { recursive: true, force: true });
      rmSync(d206, { recursive: true, force: true });
    }
  }, SLOW);

});
