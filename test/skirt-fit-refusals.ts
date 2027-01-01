import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  discoverSkirtPhysics, fitSkirtPhysics, measureRigCloth, runCloth,
  SKIRT_PHYSICS_GRID, type SkirtPhysicsGridEntry,
} from '../src/cloth.ts';
import { parseWindows } from '../src/compare.ts';
import { readMap } from '../src/map.ts';
import { Refusal } from '../src/problems.ts';
import { folds, readBuild } from '../src/rigc.ts';
import { runRetarget } from '../src/run.ts';
import { CLI, FPS, tempDir } from './cloth-fixture.ts';
import { makeThreeLinkSkirtRig, FIT_WINDOWS, makeSwayPoseFile } from './cloth-track-fixture.ts';

export function registerSkirtFitRefusals(): void {
  describe('retarget --cloth-track (#34): known-answer control, fold plants, and refusals', () => {
    test(
      'Planted failures: (1) ignoreFolds selects a folding candidate rejected by the control and matches rigc render --folds; (2) idle folding under winning dance physics is rejected; (3) setup-hidden skirt mesh reads rest from setup pose; (4) all-fold candidate set is refused as CLOTH_FIT_FOLDS; (5) discovery and input refusals',
      () => {
        const dir = tempDir();
        const posePath = makeSwayPoseFile(dir);

        // Build a pinched-row rig where intra-chain shear between link 0 and link 1 flips a mesh triangle when link 1 lags link 0 strongly,
        // whereas a cone candidate (stiff lower links) stays 0-fold.
        const foldingEntry: SkirtPhysicsGridEntry = {
          family: 'uniform',
          root: { inertia: 0.1, strength: 400, damping: 0.95, mass: 1, mix: 0.1 },
          lower: { inertia: 3.0, strength: 15, damping: 0.99, mass: 1, mix: 1.0 },
        };
        const safeConeEntry: SkirtPhysicsGridEntry = SKIRT_PHYSICS_GRID[0]!;
        const pinchRig = makeThreeLinkSkirtRig(join(dir, 'pinch'), foldingEntry, { pinchMiddleRow: true });
        const pinchMotionOut = join(dir, 'pinch', 'motion.json');
        const pinchBuild = join(dir, 'pinch', 'build');
        runRetarget(
          {
            rig: pinchRig.rigDir, map: pinchRig.mapPath, pose: posePath, out: pinchMotionOut,
            name: 'dance', coco: false, minScore: 0.3,
            flip: 'off', short: 'off', bends: 'refuse', bendTolerance: 0,
            switchTolerance: 25, switchMin: 0.25, switchAt: 'first',
            profile: 'spine', build: pinchBuild,
          },
          () => {},
        );
        const wins = parseWindows(FIT_WINDOWS);
        if (typeof wins === 'string') throw new Error(wins);
        const foldingRefPath = join(dir, 'folding-ref.cloth.json');
        runCloth(
          {
            kind: 'rig', rig: pinchBuild, map: pinchRig.mapPath,
            skirtSlots: ['bottomwear'], animation: 'dance', fps: FPS,
            windows: wins, out: foldingRefPath,
          },
          () => {},
        );

        const doc = readBuild(pinchBuild);
        const map = readMap(readFileSync(pinchRig.mapPath, 'utf8'), pinchRig.mapPath);
        const refText = readFileSync(foldingRefPath, 'utf8');

        // Control: with `[foldingEntry, safeConeEntry]`, `foldingEntry` (and Candidate 0, which also has `foldingEntry`) folds,
        // so the fold-free filter rejects it and picks `safeConeEntry` with 0 fold frames.
        const controlFit = fitSkirtPhysics(doc, map, pinchRig.mapPath, refText, foldingRefPath, {
          rigWhere: pinchRig.rigDir, animation: 'dance', grid: [foldingEntry, safeConeEntry],
        });
        expect(controlFit.report.folds.frames).toBe(0);
        expect(controlFit.report.family).toBe('cone');

        // Plant 1 (`ignoreFolds: true`): without the fold-free filter, Candidate 0 (`foldingEntry`, exact match `score === 0`) wins despite folding!
        const plantedFit = fitSkirtPhysics(doc, map, pinchRig.mapPath, refText, foldingRefPath, {
          rigWhere: pinchRig.rigDir, animation: 'dance', grid: [foldingEntry, safeConeEntry],
          plant: { ignoreFolds: true },
        });
        expect(plantedFit.report.folds.frames).toBeGreaterThan(0);
        expect(plantedFit.report.score).toBeLessThan(1e-4);
        expect(plantedFit.report.score).toBeLessThan(controlFit.report.score);

        // Item 6: the fitter's fold count on the `ignoreFolds` plant (Candidate 0 on `pinchBuild`, where `idle` has 0 folds)
        // equals `rigc render --folds` on the same build!
        const foldsRender = folds(pinchBuild, 'dance', join(dir, 'folds-render'), FPS);
        expect(foldsRender.run.status, foldsRender.run.out).toBe(0);
        const foldsJson = JSON.parse(readFileSync(join(foldsRender.frames, 'folds.json'), 'utf8')) as {
          meshes: Array<{ slot: string; attachment: string; frames: Array<{ time: number; triangles: number[] }>; worst: { triangles: number[] } | null }>;
        };
        const rigcMeshFolds = foldsJson.meshes.find((m) => m.slot === 'bottomwear' && m.attachment === 'bottomwear')!;
        expect(plantedFit.report.folds.frames).toBe(rigcMeshFolds.frames.length);
        expect(plantedFit.report.folds.worstTriangles).toBe(rigcMeshFolds.worst?.triangles.length ?? 0);

        // Defect 2: an `idle` that folds under the winning `dance` physics must be rejected!
        // `danceWinner` (`lower.inertia = 0.1, lower.strength = 100, lower.mix = 0.25`) has 0 folds on `dance` (and scores 0.000 against `dance` measured with it).
        // When `idle` carries a strong `wind` timeline on `skirt_c1_phys` (`wind = -8000`), `danceWinner` folds on `idle` (`strength = 100, mix = 0.25`),
        // whereas `idleSafeEntry` (`lower.strength = 2000, lower.mix = 0.05`) stays 0-fold on both `idle` and `dance`:
        const danceAnim = doc.animations.find((a) => a.name === 'dance')!;
        const calmIdleAnim = doc.animations.find((a) => a.name === 'idle')!;
        const danceWinner: SkirtPhysicsGridEntry = {
          family: 'uniform',
          root: { inertia: 0.5, strength: 100, damping: 0.97, mass: 1, mix: 0.45 },
          lower: { inertia: 0.1, strength: 100, damping: 0.95, mass: 1, mix: 0.25 },
        };
        const idleSafeEntry: SkirtPhysicsGridEntry = {
          family: 'cone',
          root: { inertia: 0.5, strength: 80, damping: 0.97, mass: 1, mix: 0.45 },
          lower: { inertia: 0.1, strength: 2000, damping: 0.95, mass: 1, mix: 0.05 },
        };
        const docDanceWinnerWithCalmIdle = {
          ...doc,
          constraints: doc.constraints.map((c) =>
            c.record?.kind === 'physics'
              ? {
                  ...c,
                  record: {
                    ...c.record,
                    ...(c.record.name.endsWith('0_phys') ? danceWinner.root : danceWinner.lower),
                    massInverse: 1,
                  },
                }
              : c,
          ),
          animations: [calmIdleAnim, danceAnim],
        };
        const danceSafeRefMeas = measureRigCloth(docDanceWinnerWithCalmIdle, map, pinchRig.mapPath, {
          rigWhere: pinchRig.rigDir, animation: 'dance', skirtSlots: ['bottomwear'], fps: FPS, windows: wins,
        });
        const danceSafeRefText = JSON.stringify(danceSafeRefMeas.doc);
        // When `idle` is calm (`calmIdleAnim`), `danceWinner` has 0 folds on both `idle` and `dance`, and wins with `score === 0`:
        const fitWithoutFoldingIdle = fitSkirtPhysics(docDanceWinnerWithCalmIdle, map, pinchRig.mapPath, danceSafeRefText, 'dance-safe-ref.cloth.json', {
          rigWhere: pinchRig.rigDir, animation: 'dance', grid: [danceWinner, idleSafeEntry],
        });
        expect(fitWithoutFoldingIdle.report.folds.frames).toBe(0);
        expect(fitWithoutFoldingIdle.report.family).toBe('rig');
        expect(fitWithoutFoldingIdle.report.score).toBe(0);
        // When `idle` keys `wind = -8000` on `skirt_c1_phys`, `danceWinner` folds on `idle` (even though it has 0 folds and `score === 0` on `dance`!)
        // and is rejected in favour of `idleSafeEntry`:
        const windyIdleAnim = {
          ...calmIdleAnim,
          constraints: {
            ...calmIdleAnim.constraints,
            physics: 1,
            physicsKeyed: [
              {
                name: 'skirt_c1_phys',
                kind: 'wind' as const,
                keys: [{ time: 0, values: [Math.fround(-8000)], stated: { time: 0, values: [-8000] }, curve: 'stepped' as const }],
              },
            ],
          },
        };
        const docWithFoldingIdle = {
          ...docDanceWinnerWithCalmIdle,
          animations: [windyIdleAnim, danceAnim],
        };
        const fitWithFoldingIdle = fitSkirtPhysics(docWithFoldingIdle, map, pinchRig.mapPath, danceSafeRefText, 'dance-safe-ref.cloth.json', {
          rigWhere: pinchRig.rigDir, animation: 'dance', grid: [danceWinner, idleSafeEntry],
        });
        expect(fitWithFoldingIdle.report.folds.frames).toBe(0);
        expect(fitWithFoldingIdle.report.family).toBe('cone');

        // Defect 5: a skirt attachment not drawn at setup (`slot.setup === null`) must read its rest orientation from the setup rest pose,
        // not from its first animated frame (where a bone rotation at `t = 0` has already flipped a triangle).
        const docHiddenAtSetup = {
          ...docDanceWinnerWithCalmIdle,
          slots: docDanceWinnerWithCalmIdle.slots.map((s) => (s.name === 'bottomwear' ? { ...s, setup: null } : s)),
          animations: [
            {
              ...danceAnim,
              timelines: {
                ...danceAnim.timelines,
                slots: [
                  ...danceAnim.timelines.slots.filter((s) => s.name !== 'bottomwear'),
                  {
                    name: 'bottomwear',
                    timelines: [
                      {
                        kind: 'attachment' as const,
                        keys: [{ time: 0, name: 'bottomwear', values: [], stated: { time: 0, values: [], name: 'bottomwear' }, curve: 'stepped' as const }],
                      },
                    ],
                  },
                ],
                bones: [
                  ...danceAnim.timelines.bones.filter((b) => b.name !== 'skirt_c1'),
                  {
                    name: 'skirt_c1',
                    timelines: [
                      {
                        kind: 'rotate' as const,
                        keys: [{ time: 0, values: [Math.fround(-45)], stated: { time: 0, values: [-45] }, curve: 'stepped' as const }],
                      },
                    ],
                  },
                ],
              },
            },
          ],
        };
        expect(() =>
          fitSkirtPhysics(docHiddenAtSetup, map, pinchRig.mapPath, danceSafeRefText, 'dance-safe-ref.cloth.json', {
            rigWhere: pinchRig.rigDir,
            animation: 'dance',
            grid: [safeConeEntry],
          }),
        ).toThrow(/CLOTH_FIT_FOLDS/);

        // Plant 2 (all-fold refusal `CLOTH_FIT_FOLDS`): when every candidate in the grid folds, `fitSkirtPhysics` refuses with `CLOTH_FIT_FOLDS`.
        expect(() =>
          fitSkirtPhysics(doc, map, pinchRig.mapPath, refText, foldingRefPath, {
            rigWhere: pinchRig.rigDir,
            animation: 'dance',
            grid: [foldingEntry],
          }),
        ).toThrow(Refusal);
        try {
          fitSkirtPhysics(doc, map, pinchRig.mapPath, refText, foldingRefPath, {
            rigWhere: pinchRig.rigDir,
            animation: 'dance',
            grid: [foldingEntry],
          });
        } catch (e) {
          expect(e).toBeInstanceOf(Refusal);
          expect((e as Refusal).problems.map((p) => p.code)).toContain('CLOTH_FIT_FOLDS');
        }

        // Defect 4a: a rig with hair physics (`slot: "hair"`, no skirt slot matching `SKIRT_SLOT_PATTERN`) must refuse with `CLOTH_FIT_SLOTS`, not fit the hair:
        const docHairOnly = {
          ...doc,
          slots: doc.slots.map((s) => (s.name === 'bottomwear' ? { ...s, name: 'hair', setup: 'hair' } : s)),
          skins: doc.skins.map((sk) => ({
            ...sk,
            attachments: Object.fromEntries(
              Object.entries(sk.attachments).map(([sName, atts]) => (sName === 'bottomwear' ? ['hair', { hair: atts.bottomwear! }] : [sName, atts])),
            ),
          })),
        };
        expect(() => discoverSkirtPhysics(docHairOnly, map, undefined, 'hair-rig')).toThrow(/CLOTH_FIT_SLOTS/);

        // Defect 4d: physics constraints with `rotate === 0` are ignored by discovery and refuse with `CLOTH_FIT_CONSTRAINTS`:
        const docZeroRotate = {
          ...doc,
          constraints: doc.constraints.map((c) =>
            c.record?.kind === 'physics' ? { ...c, record: { ...c.record, rotate: 0, x: 1 } } : c,
          ),
        };
        expect(() => discoverSkirtPhysics(docZeroRotate, map, ['bottomwear'], 'zero-rotate-rig')).toThrow(/CLOTH_FIT_CONSTRAINTS/);

        // Defect 4e: `--skirt-slots` naming a slot with no mesh attachment refuses by name (`CLOTH_FIT_SLOTS`):
        const docWithRegionSlot = {
          ...doc,
          slots: [...doc.slots, { ...doc.slots[0]!, name: 'ribbon', setup: null }],
        };
        expect(() => discoverSkirtPhysics(docWithRegionSlot, map, ['bottomwear', 'ribbon'], 'ribbon-rig')).toThrow(/CLOTH_FIT_SLOTS.*"ribbon"/);

        // Input refusals: CLOTH_FIT_SLOTS, CLOTH_FIT_CONSTRAINTS, CLOTH_FIT_WINDOWS, and CLI Usage (exit 2)
        expect(() =>
          fitSkirtPhysics(doc, map, pinchRig.mapPath, refText, foldingRefPath, {
            rigWhere: pinchRig.rigDir,
            animation: 'dance',
            skirtSlots: ['nonexistent_slot'],
          }),
        ).toThrow(/CLOTH_FIT_SLOTS/);

        const docNoPhys = { ...doc, constraints: [] };
        expect(() =>
          fitSkirtPhysics(docNoPhys, map, pinchRig.mapPath, refText, foldingRefPath, {
            rigWhere: pinchRig.rigDir,
            animation: 'dance',
            skirtSlots: ['bottomwear'],
          }),
        ).toThrow(/CLOTH_FIT_CONSTRAINTS/);

        const noWinClothPath = join(dir, 'nowin.cloth.json');
        runCloth(
          {
            kind: 'rig', rig: pinchBuild, map: pinchRig.mapPath,
            skirtSlots: ['bottomwear'], animation: 'dance', fps: FPS,
            out: noWinClothPath,
          },
          () => {},
        );
        expect(() =>
          fitSkirtPhysics(doc, map, pinchRig.mapPath, readFileSync(noWinClothPath, 'utf8'), noWinClothPath, {
            rigWhere: pinchRig.rigDir,
            animation: 'dance',
          }),
        ).toThrow(/CLOTH_FIT_WINDOWS/);

        const badCli = spawnSync(
          process.execPath,
          [CLI, 'retarget', '--rig', pinchRig.rigDir, '--map', pinchRig.mapPath, '--sequence', posePath, '--out', join(dir, 'bad.json'), '--cloth-windows', '0.5-3.5'],
          { encoding: 'utf8' },
        );
        expect(badCli.status).toBe(2);
        expect(badCli.stderr).toContain('--cloth-windows is given without --cloth-track');
      },
      60_000,
    );
  });
}
