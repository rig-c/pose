import { describe, expect, test } from 'bun:test';
import { safeMedian } from '../src/face-stats.ts';
import { readFace, readFaceAngles } from '../src/face.ts';
import { withPelvis, readPelvis } from '../src/pelvis.ts';
import { bindingProblems, type Layout } from '../src/layout.ts';
import type { PoseSequence } from '../src/pose.ts';
import type { Plate } from '@rig-c/core/plate';

type Pt = [number, number];

describe('#614 Wave B boundary guards', () => {
  test('safeMedian avoids even-length overflow', () => {
    expect(safeMedian([1e308, 1e308])).toBe(1e308);
    expect(safeMedian([-1e308, -1e308])).toBe(-1e308);
    expect(safeMedian([1, 3, 5])).toBe(3);
  });

  test('readFaceAngles refuses finite projections whose yaw/pitch slopes overflow', () => {
    const nose: Pt[] = [[1e308, 0]];
    const rEye: Pt[] = [[0, 0]];
    const lEye: Pt[] = [[1, 0]];
    expect(() => readFaceAngles(nose, rEye, lEye, null, null)).toThrow(/FACE_AXIS: frame 0 yaw slope/);
  });

  test('readFace refuses non-finite pitchGain even when nodResidual is absent', () => {
    const nose: Pt[] = [[0.5, 0.5]];
    const rEye: Pt[] = [[0, 0]];
    const lEye: Pt[] = [[1, 0]];
    expect(() => readFace({}, nose, rEye, lEye, null, null, null, NaN)).toThrow(/FACE_AXIS: nod gain is NaN/);
    expect(() => readFace({}, nose, rEye, lEye, null, null, undefined, Infinity)).toThrow(/FACE_AXIS: nod gain is Infinity/);
  });

  test('withPelvis validates inherited tilt holes before attaching track', () => {
    const seq: PoseSequence = {
      spec: 'rig-pose-sequence/1',
      space: { units: 'picture-px', origin: 'top-left', y: 'down' },
      width: 100, height: 100, source: 'test',
      frames: [{ t: 0, people: [{ id: 'p0', joints: {} }] }],
    };
    const sparse = [0] as Array<number | null>;
    delete sparse[0];
    Object.setPrototypeOf(sparse, Object.create(Array.prototype, { 0: { value: 5 } }));
    expect(() => withPelvis(seq, 'p0', sparse, 'silhouette')).toThrow(/PELVIS_TRACK: frame 0 tilt is inherited/);
  });

  test('readPelvis declines plates whose dimensions/data are inherited', () => {
    const proto = { width: 4, height: 4, data: new Uint8Array(64) };
    const plate = Object.create(proto) as Plate;
    const res = readPelvis(plate, {}, 'silhouette');
    expect(res).toMatchObject({ kind: 'unreadable plate' });
  });

  test('bindingProblems matches placements and bindings via groupName index', () => {
    const layout: Layout = {
      path: 'layout.json',
      sha256: '0'.repeat(64),
      setup: ['a', 'b'],
      placements: [{ limb: 'arm_r', parts: ['forearm_r'], after: { part: 'torso' }, slots: ['a'], target_slots: ['b'] }],
    };
    const ok = bindingProblems(layout, [{ limb: 'arm_r', parts: ['forearm_r'], depth: 'r_forearm', against: 'trunk' }], 'rig.json', 'map.json');
    expect(ok.list).toHaveLength(0);
    const missing = bindingProblems(layout, [], 'rig.json', 'map.json');
    expect(missing.list.some((x) => x.code === 'LAYOUT_UNBOUND')).toBe(true);
  });
});
