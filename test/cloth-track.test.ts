import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { discoverSkirtPhysics, measureRigCloth, runCloth, SKIRT_PHYSICS_GRID, type SkirtPhysicsGridEntry } from '../src/cloth.ts';
import { parseWindows } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
import { readBuild } from '../src/rigc.ts';
import { runRetarget } from '../src/run.ts';
import { auditReport, releasing } from './surface.ts';
import { FPS, made, tempDir } from './cloth-fixture.ts';
import { makeThreeLinkSkirtRig, FIT_WINDOWS, makeSwayPoseFile } from './cloth-track-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('retarget --cloth-track (#34): known-answer control, fold plants, and refusals', () => {
  test(
    'Known-answer control: recovers exact SKIRT_PHYSICS_GRID parameters (score 0, 6/6 in-band, 0 folds), emits t=0 physics tracks on every animation in motion.json, and passes RELEASING.md surface audit',
    () => {
    // Assert that the known parameter set is an entry of SKIRT_PHYSICS_GRID so this test cannot pass by accident if the grid changes.
    const knownEntry = SKIRT_PHYSICS_GRID.find(
      (g) => g.family === 'cone' && g.root.inertia === 0.75 && g.root.strength === 100 && g.root.damping === 0.98 && g.root.mix === 0.6,
    );
    expect(knownEntry).toBeDefined();
    expect(SKIRT_PHYSICS_GRID).toContain(knownEntry!);

    const dir = tempDir();
    const posePath = makeSwayPoseFile(dir);

    // 1. Build the reference rig with `knownEntry` and retarget the sway pose onto it (without --cloth-track) to generate the ground-truth cloth track:
    const refRig = makeThreeLinkSkirtRig(join(dir, 'ref'), knownEntry!);
    const refMotionOut = join(dir, 'ref', 'motion.out.json');
    const refBuild = join(dir, 'ref', 'build');
    runRetarget(
      {
        rig: refRig.rigDir,
        map: refRig.mapPath,
        pose: posePath,
        out: refMotionOut,
        name: 'dance',
        coco: false,
        minScore: 0.3,
        flip: 'off',
        short: 'off',
        bends: 'refuse',
        bendTolerance: 0,
        switchTolerance: 25,
        switchMin: 0.25,
        switchAt: 'first',
        profile: 'spine',
        build: refBuild,
      },
      () => {},
    );
    const refClothPath = join(dir, 'ref.cloth.json');
    const wins = parseWindows(FIT_WINDOWS);
    if (typeof wins === 'string') throw new Error(wins);
    runCloth(
      {
        kind: 'rig',
        rig: refBuild,
        map: refRig.mapPath,
        skirtSlots: ['bottomwear'],
        animation: 'dance',
        fps: FPS,
        windows: wins,
        out: refClothPath,
      },
      () => {},
    );

    // 2. Now build a candidate rig starting with untuned setup physics (not matching `knownEntry`) and a hair physics chain
    // under `hip -> chest -> neck -> head -> hair_0 -> hair_1` (while row 0 of `bottomwear` is weighted to `hip`),
    // and run `retarget --cloth-track`:
    const untuned: SkirtPhysicsGridEntry = {
      family: 'uniform',
      root: { inertia: 0.25, strength: 220, damping: 0.9, mass: 1, mix: 0.3 },
      lower: { inertia: 0.25, strength: 220, damping: 0.9, mass: 1, mix: 0.3 },
    };
    const candRig = makeThreeLinkSkirtRig(join(dir, 'cand'), untuned, { withHairPhysics: true });
    const candInitialMotion = JSON.parse(readFileSync(join(candRig.rigDir, 'motion.json'), 'utf8')) as {
      animations: { idle: { tracks: Array<Record<string, unknown>> } };
    };
    const expectedIdleHairTracks = candInitialMotion.animations.idle.tracks.filter(
      (tr) => typeof tr.physics === 'string' && tr.physics.startsWith('hair_'),
    );
    expect(expectedIdleHairTracks.length).toBe(2);
    const outMotion = join(dir, 'cand', 'fitted.motion.json');
    const outReport = join(dir, 'cand', 'fitted.report.json');
    const outBuild = join(dir, 'cand', 'build');
    const fitLines: string[] = [];
    const res = runRetarget(
      {
        rig: candRig.rigDir,
        map: candRig.mapPath,
        pose: posePath,
        out: outMotion,
        report: outReport,
        build: outBuild,
        name: 'dance',
        coco: false,
        minScore: 0.3,
        flip: 'off',
        short: 'off',
        bends: 'refuse',
        bendTolerance: 0,
        switchTolerance: 25,
        switchMin: 0.25,
        switchAt: 'first',
        profile: 'spine',
        clothTrackFile: refClothPath,
      },
      (l) => fitLines.push(l),
    );
    expect(res.written).toBe(true);
    const clothStdout = fitLines.filter((l) => l.startsWith('  CLOTH  '));
    console.log(clothStdout.join('\n'));
    expect(clothStdout.length).toBe(3);
    expect(clothStdout[0]).toContain('picked #32 (cone: root inertia=0.75, strength=100, damping=0.98, mass=1, mix=0.6');
    expect(clothStdout[0]).toContain('score 0.000 (6/6 in band), max link turn');
    expect(clothStdout[0]).toContain('0 fold frame(s)');

    const report = JSON.parse(readFileSync(outReport, 'utf8')) as Record<string, unknown> & {
      clothFit: {
        slots: string[];
        family: string;
        score: number;
        passes: number;
        checks: number;
        folds: { frames: number; worstTriangles: number };
        constraints: Record<string, { link: number; inertia: number; strength: number; damping: number; mass: number; mix: number }>;
      };
    };
    expect(report.clothFit.slots).toEqual(['bottomwear']);
    expect(report.clothFit.family).toBe('cone');
    expect(report.clothFit.score).toBe(0);
    expect(report.clothFit.passes).toBe(6);
    expect(report.clothFit.checks).toBe(6);
    expect(report.clothFit.folds).toEqual({ frames: 0, worstTriangles: 0 });
    for (const c of Object.values(report.clothFit.constraints)) {
      const expected = c.link === 0 ? knownEntry!.root : knownEntry!.lower;
      expect(c.inertia).toBe(expected.inertia);
      expect(c.strength).toBe(expected.strength);
      expect(c.damping).toBe(expected.damping);
      expect(c.mass).toBe(expected.mass);
      expect(c.mix).toBe(expected.mix);
    }

    // Verify RELEASING.md surface classification for every field in the emitted report (including clothFit and options.clothTrack):
    expect(auditReport(report, releasing())).toEqual([]);

    // Verify that EVERY animation in `motion.json` (`idle` AND `dance`) carries the 45 t=0 skirt physics timeline tracks (9 constraints * 5 properties),
    // and leaves the hair physics tracks on `idle` byte-identical (writing no hair physics tracks onto `dance`):
    const writtenMotion = JSON.parse(readFileSync(outMotion, 'utf8')) as {
      animations: Record<string, { tracks: Array<{ physics?: string; property: string; keys: Array<{ t: number; v: number[] }> }> }>;
    };
    expect(Object.keys(writtenMotion.animations).sort()).toEqual(['dance', 'idle']);
    for (const animName of ['idle', 'dance']) {
      const skirtPhysTracks = writtenMotion.animations[animName]!.tracks.filter(
        (tr) => typeof tr.physics === 'string' && tr.physics.startsWith('skirt_'),
      );
      expect(skirtPhysTracks.length).toBe(9 * 5);
      for (const tr of skirtPhysTracks) {
        expect(tr.keys.length).toBe(1);
        expect(tr.keys[0]!.t).toBe(0);
        expect(Array.isArray(tr.keys[0]!.v)).toBe(true);
        expect(tr.keys[0]!.v.length).toBe(1);
      }
    }
    const writtenIdleHairTracks = writtenMotion.animations.idle!.tracks.filter(
      (tr) => typeof tr.physics === 'string' && tr.physics.startsWith('hair_'),
    );
    expect(JSON.stringify(writtenIdleHairTracks)).toBe(JSON.stringify(expectedIdleHairTracks));
    const writtenDanceHairTracks = writtenMotion.animations.dance!.tracks.filter(
      (tr) => typeof tr.physics === 'string' && tr.physics.startsWith('hair_'),
    );
    expect(writtenDanceHairTracks).toEqual([]);

    // 3. Search/emitter parity with a `wind` track present on the roots (Defect 1), plus a merged hair physics track on `dance`:
    // Rebuild the emitted `motion.json` (`outWindBuild`) and re-measure lag, swingRatio, and overshoot;
    // they must equal `windReport.clothFit.windows[w].fitted` exactly, and discovery + emission must leave hair tracks byte-identical.
    // Give the wind keys an oscillating wave so omitting them during search changes lag and swingRatio by > 0.02:
    const expectedDanceHairTrack = {
      physics: 'hair_0_phys',
      property: 'damping',
      keys: [
        { t: 0, v: [0.96] },
        { t: 3.5, v: [0.94] },
      ],
    };
    const windTracksPath = join(dir, 'wind.tracks.json');
    writeFileSync(
      windTracksPath,
      JSON.stringify({
        spec: 'rig-pose-tracks/1',
        tracks: [
          ...['skirt_r0_phys', 'skirt_c0_phys', 'skirt_l0_phys'].map((physics) => ({
            physics,
            property: 'wind',
            keys: Array.from({ length: 15 }, (_, k) => ({
              t: Number((k * 0.5).toFixed(5)),
              v: [k % 2 === 0 ? 400 : -400],
            })),
          })),
          expectedDanceHairTrack,
        ],
      }),
    );
    const outWindMotion = join(dir, 'cand', 'wind.motion.json');
    const outWindReport = join(dir, 'cand', 'wind.report.json');
    const outWindBuild = join(dir, 'cand', 'wind-build');
    runRetarget(
      {
        rig: candRig.rigDir,
        map: candRig.mapPath,
        pose: posePath,
        out: outWindMotion,
        report: outWindReport,
        build: outWindBuild,
        name: 'dance',
        coco: false,
        minScore: 0.3,
        flip: 'off',
        short: 'off',
        bends: 'refuse',
        bendTolerance: 0,
        switchTolerance: 25,
        switchMin: 0.25,
        switchAt: 'first',
        profile: 'spine',
        merge: windTracksPath,
        clothTrackFile: refClothPath,
      },
      () => {},
    );
    const windReport = JSON.parse(readFileSync(outWindReport, 'utf8')) as {
      clothFit: {
        windows: Record<string, { fitted: { lag: number; swingRatio: number; overshoot: number } }>;
      };
    };
    const rebuiltDoc = readBuild(outWindBuild);
    const rebuiltMap = readMap(readFileSync(candRig.mapPath, 'utf8'), candRig.mapPath);
    const discovered = discoverSkirtPhysics(rebuiltDoc, rebuiltMap, undefined, outWindBuild);
    expect(discovered.constraints.map((c) => c.record.name)).toEqual([
      'skirt_r0_phys',
      'skirt_r1_phys',
      'skirt_r2_phys',
      'skirt_c0_phys',
      'skirt_c1_phys',
      'skirt_c2_phys',
      'skirt_l0_phys',
      'skirt_l1_phys',
      'skirt_l2_phys',
    ]);
    const writtenWindMotion = JSON.parse(readFileSync(outWindMotion, 'utf8')) as {
      animations: Record<string, { tracks: Array<Record<string, unknown>> }>;
    };
    expect(
      JSON.stringify(
        writtenWindMotion.animations.idle!.tracks.filter((tr) => typeof tr.physics === 'string' && tr.physics.startsWith('hair_')),
      ),
    ).toBe(JSON.stringify(expectedIdleHairTracks));
    expect(
      JSON.stringify(
        writtenWindMotion.animations.dance!.tracks.filter((tr) => typeof tr.physics === 'string' && tr.physics.startsWith('hair_')),
      ),
    ).toBe(JSON.stringify([expectedDanceHairTrack]));
    const rebuiltMeas = measureRigCloth(rebuiltDoc, rebuiltMap, candRig.mapPath, {
      rigWhere: outWindBuild,
      animation: 'dance',
      skirtSlots: ['bottomwear'],
      fps: FPS,
      windows: wins,
    });
    for (const rw of rebuiltMeas.windows) {
      const repWin = windReport.clothFit.windows[rw.name]!;
      expect(Number(rw.lag.toFixed(5))).toBe(repWin.fitted.lag);
      expect(Number(rw.swingRatio!.toFixed(5))).toBe(repWin.fitted.swingRatio);
      expect(Number(rw.overshoot!.toFixed(5))).toBe(repWin.fitted.overshoot);
    }
  },
  60_000,
);
});
