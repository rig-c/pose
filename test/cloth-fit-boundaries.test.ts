import { expect, test } from 'bun:test';
import { readModel, type CompiledDocument } from '@rig-c/core/core';
import { fitSkirtPhysics } from '../src/cloth.ts';
import { readMap } from '../src/map.ts';

const hips = [
  { name: 'right', bones: ['hip_r'], joints: ['r_hip', 'r_knee'], bend: 'free' },
  { name: 'left', bones: ['hip_l'], joints: ['l_hip', 'l_knee'], bend: 'free' },
];

// A single triangle and a stationary root keep this on the in-memory fit path.
function skirtModel(): CompiledDocument {
  const panel = {
    kind: 'mesh', vertices: { weighted: false, xy: [-2, 0, 2, 0, 0, 4] },
    triangles: [0, 1, 2], uvs: [0, 0, 1, 0, 0.5, 1],
  };
  const model = readModel(JSON.stringify({
    spec: 'rigc-compiled/1', spine: { sha256: '0'.repeat(64) }, referenceScale: 1,
    images: [], pageGrids: [], droppedStates: [], absentParts: [], meshBones: [], meshes: [],
    physics: [], deformTransforms: [], trackDerivations: [], rig: {}, animations: [], events: [],
    bones: [
      { name: 'root' }, { name: 'hip_r', parent: 'root', x: -2 }, { name: 'hip_l', parent: 'root', x: 2 },
      { name: 'skirt', parent: 'root', length: 4 },
    ],
    constraints: [{ name: 'sway', kind: 'physics', declaredIn: 'rig', bone: 'skirt', rotate: 1, fps: 60, damping: 0.85, strength: 100 }],
    slots: [{ name: 'skirt', bone: 'skirt', setup: 'panel' }],
    skins: [{ name: 'default', bones: [], constraints: {}, attachments: { skirt: { panel } } }],
  }), 'skirt');
  return { ...model, animations: [{
    name: 'still', slots: [], deforms: [],
    constraints: { ik: [], transform: [], path: [], physics: 0, slider: [] },
    timelines: {
      declared: 2, duration: 1, slots: [], later: [], attachments: [], drawOrder: [], events: [],
      bones: [{ name: 'root', timelines: [{ kind: 'rotate', keys: [
        { time: 0, values: [0], stated: { time: 0, values: [0] }, curve: 'linear' },
        { time: 1, values: [0], stated: { time: 1, values: [0] }, curve: 'linear' },
      ] }] }],
    },
  }] };
}

test('cloth fit scores only declared windows and animations, including own prototype-like keys', () => {
  const model = skirtModel();
  const map = readMap(JSON.stringify({ spec: 'rig-pose-map/1', chains: hips }), 'skirt map');
  const frames = Array.from({ length: 25 }, (_, i) => {
    const x = Math.sin(i * Math.PI / 6);
    return { i, t: i / 24, hip_x: x, hem_mid: x };
  });
  const windows = { ['__proto__']: { t: [0, 1] }, constructor: { t: [0, 1] } };
  const fit = (skirtSwing: object, animation = 'still', width = 4) => fitSkirtPhysics(model, map, 'skirt map', JSON.stringify({
    spec: 'rig-c-cloth-track/0', fps: 24, hipWidth: { median: width, unit: 'picture px' }, frames, skirtSwing,
  }), 'reference', { rigWhere: 'skirt', animation, grid: [], retargetScale: 40 });
  const { report } = fit(windows);
  expect(report.evaluated).toBe(1);
  expect(report.checks).toBe(6);
  expect(Number.isFinite(report.score)).toBe(true);
  for (const name of Object.keys(windows)) {
    expect(Object.hasOwn(report.windows, name)).toBe(true);
    expect(report.windows[name]?.frames).toEqual([0, 23]);
    expect(() => fit(windows, name)).toThrow('CLOTH_ANIMATION');
  }
  for (const t of [[], [-1, 1], [1, 0], [0, null]]) {
    expect(() => fit({ ['__proto__']: { t } })).toThrow('CLOTH_FIT_WINDOWS');
  }
  expect(() => fit({})).toThrow('CLOTH_FIT_WINDOWS');
  expect(() => fit(windows, 'still', 0)).toThrow('COMPARE_CLOTH');
  // The width passes the reader. The converted stroke threshold overflows.
  expect(() => fit(windows, 'still', Number.MAX_VALUE)).toThrow(/CLOTH_.*stroke/i);
});
