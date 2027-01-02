import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readModel, type CompiledDocument } from '@rig-c/core/core';
import { clothStepCount } from '../src/cloth-clock.ts';
import { fitSkirtPhysics } from '../src/cloth-fit.ts';
import { fitSetup } from '../src/cloth-fit-setup.ts';
import { readClothForFit } from '../src/cloth-fit-windows.ts';
import { countFoldedTriangles, meshSetupSigns } from '../src/cloth-folds.ts';
import { measureSkirtTriangles } from '../src/cloth-geometry.ts';
import type { SkirtPhysicsGridEntry } from '../src/cloth-types.ts';
import { projectBody, projectFace } from '../src/face-projections.ts';
import { checkMappedAxis } from '../src/face-report-readings.ts';
import { mapFaceAxis, selectYawSets } from '../src/face.ts';
import { readMap } from '../src/map.ts';

function findImportCycles(srcDir: string): string[][] {
  const files = readdirSync(srcDir)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => join(srcDir, f));
  const fileSet = new Set(files);
  const graph = new Map<string, string[]>();
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const deps = new Set<string>();
    for (const m of text.matchAll(re)) {
      const target = resolve(dirname(file), m[1]!);
      if (fileSet.has(target)) deps.add(target);
    }
    graph.set(file, [...deps].sort());
  }
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  let next = 0;

  const visit = (v: string) => {
    index.set(v, next);
    low.set(v, next);
    next++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const scc: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      if (scc.length > 1 || (graph.get(v) ?? []).includes(v)) cycles.push(scc.sort());
    }
  };
  for (const file of [...files].sort()) if (!index.has(file)) visit(file);
  return cycles;
}

function skirtDoc(): CompiledDocument {
  const panel = {
    kind: 'mesh',
    vertices: { weighted: false, xy: [-2, 0, 2, 0, 0, 4] },
    triangles: [0, 1, 2],
    uvs: [0, 0, 1, 0, 0.5, 1],
  };
  const model = readModel(JSON.stringify({
    spec: 'rigc-compiled/1',
    spine: { sha256: '0'.repeat(64) },
    referenceScale: 1,
    images: [],
    pageGrids: [],
    droppedStates: [],
    absentParts: [],
    meshBones: [],
    meshes: [],
    physics: [],
    deformTransforms: [],
    trackDerivations: [],
    rig: {},
    animations: [],
    events: [],
    bones: [
      { name: 'root' },
      { name: 'hip_r', parent: 'root', x: -2 },
      { name: 'hip_l', parent: 'root', x: 2 },
      { name: 'skirt', parent: 'root', length: 4 },
    ],
    constraints: [{ name: 'sway', kind: 'physics', declaredIn: 'rig', bone: 'skirt', rotate: 1, fps: 60, damping: 0.85, strength: 100 }],
    slots: [{ name: 'skirt', bone: 'skirt', setup: 'panel' }],
    skins: [{ name: 'default', bones: [], constraints: {}, attachments: { skirt: { panel } } }],
  }), 'skirt');
  return {
    ...model,
    animations: [{
      name: 'still',
      slots: [],
      deforms: [],
      constraints: { ik: [], transform: [], path: [], physics: 0, slider: [] },
      timelines: {
        declared: 2,
        duration: 1,
        slots: [],
        later: [],
        attachments: [],
        drawOrder: [],
        events: [],
        bones: [{
          name: 'root',
          timelines: [{
            kind: 'rotate',
            keys: [
              { time: 0, values: [0], stated: { time: 0, values: [0] }, curve: 'linear' },
              { time: 1, values: [0], stated: { time: 1, values: [0] }, curve: 'linear' },
            ],
          }],
        }],
      },
    }],
  };
}

describe('round2 wave B: face and cloth-fit degenerate input hardening', () => {
  test('projectFace refuses non-finite ear chord scale instead of collapsing offsets to zero', () => {
    expect(() => projectFace([[0, 1]], [[-1, 0]], [[1, 0]], [[-1e308, 0]], [[1e308, 0]]))
      .toThrow(/FACE_AXIS.*ear chord projection scale.*Infinity/);
  });

  test('projectBody refuses non-positive and non-finite camera scale instead of defaulting to 1', () => {
    for (const bad of [0, -1, 1e-9, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => projectBody([[-1, 0]], [[1, 0]], null, null, null, [bad], null))
        .toThrow(/FACE_AXIS.*body scale frame 0/);
    }
  });

  test('mapFaceAxis enforces min <= 0 <= max range order', () => {
    for (const range of [[5, 10], [-10, -5], [10, -10]] as const) {
      expect(() => mapFaceAxis([0], { bone: 'head', range: [range[0], range[1]] }))
        .toThrow(/FACE_AXIS.*head.*range/);
    }
  });

  test('checkMappedAxis refuses non-finite knee, scale, and corr fields', () => {
    const base = mapFaceAxis([-5, 5], { bone: 'head', range: [-15, 15] });
    expect(() => checkMappedAxis({ ...base, knee: [Number.NEGATIVE_INFINITY, 12] }))
      .toThrow(/FACE_AXIS.*knee lower/);
    expect(() => checkMappedAxis({ ...base, scale: [1, Number.NaN] }))
      .toThrow(/FACE_AXIS.*scale positive/);
    expect(() => checkMappedAxis({ ...base, corr: Number.POSITIVE_INFINITY }))
      .toThrow(/FACE_AXIS.*correlation/);
  });

  test('selectYawSets refuses duplicate set names', () => {
    expect(() => selectYawSets([0, 20], [{ set: 'turn', above: 10 }, { set: 'turn', above: 15 }], [0, 1], 0))
      .toThrow(/MAP_SET_NAME.*declared twice/);
  });

  test('measureSkirtTriangles refuses non-finite horizontal edge span in clipTriBand', () => {
    const a: [number, number] = [-1e308, 0];
    const b: [number, number] = [1e308, 2];
    const c: [number, number] = [0, 2];
    expect(() => measureSkirtTriangles([[a, b, c]], [a, b, c], 'lower', 'skirt'))
      .toThrow(/CLOTH_GEOMETRY.*width difference.*Infinity/);
  });

  test('cloth-folds treats non-finite coordinates as degenerate (0) instead of flipping sign', () => {
    const bad = [0, 0, 1, 0, 0, Number.NaN];
    const signs = meshSetupSigns(bad, [0, 1, 2], [0, 0, 1, 0, 0, 1]);
    expect(signs[0]).toBe(0);
    const valid = new Int8Array([1]);
    expect(countFoldedTriangles(bad, [0, 1, 2], valid)).toBe(0);
    expect(countFoldedTriangles([0, 0, 1, 0, 0, Number.POSITIVE_INFINITY], [0, 1, 2], valid)).toBe(0);
  });

  test('fitSetup refuses non-finite setup relative bone angle differences', () => {
    const doc = skirtDoc();
    const extremeDoc: CompiledDocument = {
      ...doc,
      bones: [...doc.bones, { ...doc.bones[0]!, name: 'extra', parent: 'root', rotation: Number.NaN }],
    };
    const fakeRecord = { bone: 'extra' };
    expect(() => fitSetup(extremeDoc, new Set(['skirt']), [{ record: fakeRecord } as never]))
      .toThrow(/CLOTH_GEOMETRY.*setup bone "extra".*non-finite relative rotation/);
  });

  test('readClothForFit refuses invalid explicit fps instead of falling back', () => {
    const makeTrack = (fps: unknown) => JSON.stringify({
      spec: 'rig-c-cloth-track/0',
      fps,
      hipWidth: { median: 4, unit: 'picture px' },
      frames: [{ i: 0, t: 0, hip_x: 0, hem_mid: 0 }, { i: 1, t: 1 / 24, hip_x: 0.1, hem_mid: 0.1 }],
    });
    for (const bad of [0, -24, '24', null]) {
      expect(() => readClothForFit(makeTrack(bad), 'reference'))
        .toThrow(/CLOTH_FIT_WINDOWS.*declared "fps"/);
    }
  });

  test('fitSkirtPhysics refuses blank window names and unknown candidate families', () => {
    const doc = skirtDoc();
    const map = readMap(JSON.stringify({
      spec: 'rig-pose-map/1',
      chains: [
        { name: 'right', bones: ['hip_r'], joints: ['r_hip', 'r_knee'], bend: 'free' },
        { name: 'left', bones: ['hip_l'], joints: ['l_hip', 'l_knee'], bend: 'free' },
      ],
    }), 'skirt map');
    const refText = JSON.stringify({
      spec: 'rig-c-cloth-track/0',
      fps: 24,
      hipWidth: { median: 4, unit: 'picture px' },
      frames: Array.from({ length: 25 }, (_, i) => {
        const x = Math.sin((i * Math.PI) / 6);
        return { i, t: i / 24, hip_x: x, hem_mid: x };
      }),
      skirtSwing: { w: { t: [0, 1] } },
    });
    for (const name of ['', '   ']) {
      expect(() => fitSkirtPhysics(doc, map, 'skirt map', refText, 'reference', {
        rigWhere: 'skirt',
        animation: 'still',
        grid: [],
        windows: [{ name, from: 0, to: 1 }],
      })).toThrow(/CLOTH_FIT_WINDOWS.*blank name/);
    }
    const params = { inertia: 0.5, strength: 100, damping: 0.9, mass: 1, mix: 1 };
    const badEntry = { family: 'bogus', root: params, lower: params } as unknown as SkirtPhysicsGridEntry;
    expect(() => fitSkirtPhysics(doc, map, 'skirt map', refText, 'reference', {
      rigWhere: 'skirt',
      animation: 'still',
      grid: [badEntry],
    })).toThrow(/CLOTH_FIT_CONSTRAINTS.*family "bogus"/);
  });

  test('clothStepCount refuses negative and non-finite durations', () => {
    for (const bad of [-0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => clothStepCount(bad, 24, 'still', 'rig'))
        .toThrow(/CLOTH_STEP.*duration/);
    }
  });

  test('src/ remains a strict 0-cycle DAG (runtime + import type)', () => {
    const cycles = findImportCycles(resolve(import.meta.dir, '../src'));
    expect(cycles).toEqual([]);
  });
});
