import { expect, test } from 'bun:test';
import { readMap, type Rest } from '../src/map.ts';
import type { Joint } from '../src/pose.ts';
import { selectAlternates, validateAlternates } from '../src/retarget-alternates.ts';
import { prepareInput } from '../src/retarget-input.ts';
import { measureLegs } from '../src/retarget-legs.ts';
import { directTargets } from '../src/retarget-targets.ts';
import { poseWorld } from '../src/retarget-world.ts';
import { switchLine } from '../src/switch.ts';

function selectArm(name: string, middleLength: number) {
  const rest: Rest = new Map([[name, {
    name, parent: null, active: true, a: 1, b: 0, c: 0, d: 1, worldX: 0, worldY: 0,
    rotationX: 0, rotationY: 90, scaleX: 1, scaleY: 1, length: 10,
  }]]);
  const map = readMap(JSON.stringify({
    spec: 'rig-pose-map/1',
    chains: [{ name: 'arm', bones: [name], joints: ['r_shoulder', 'r_elbow'] }],
    alternates: [{
      name: 'up', slots: { sleeve: 'raised' }, chains: ['arm'],
      pose: { r_shoulder: [0, 10], r_elbow: [0, 0] }, drawn: { [name]: 80 },
    }],
  }), 'arm map');
  const slots = new Map([['sleeve', { setup: null, bone: name, attachments: new Set(['raised']) }]]);
  const point = (y: number): Joint => ({ state: 'observed', at: [0, y] });
  const frames = [10, middleLength, 10].map(length => ({ r_shoulder: point(10), r_elbow: point(10 - length) }));
  const input = prepareInput(rest, map, frames, [0, 0.1, 0.2], {
    minScore: 0.3, flip: 'off', short: 0.5, bends: 'refuse', bendTolerance: 0,
    switchTolerance: 25, switchMin: 0.1, switchAt: 'first',
  }, slots, new Map());
  const direct = directTargets(input);
  const legs = measureLegs(input);
  const { sw } = selectAlternates(input, direct, poseWorld(input, direct), legs, validateAlternates(input, legs));
  expect(sw.switches).toHaveLength(1);
  const span = sw.switches[0]!;
  expect(span.frames).toEqual([0, 2]);
  return { span, angles: direct.targets.get(name), line: switchLine(span, input.keyTimes) };
}

for (const name of ['__proto__', 'constructor', 'upper_arm']) {
  test(`end-on hold records an own key for bone "${name}"`, () => {
    const { span, angles, line } = selectArm(name, 4);
    expect(angles).toEqual([90, 80, 90]);
    const held = span.endOnHeld!;
    expect(Object.hasOwn(held, name)).toBe(true);
    expect(held[name]).toEqual([[1, 1]]);
    expect(JSON.stringify(held)).toBe(JSON.stringify({ [name]: [[1, 1]] }));
    expect(line).toContain(`end-on, held at drawn: "${name}" frame 1`);
    if (name === '__proto__') expect(Object.getPrototypeOf(held)).toBeNull();
  });

  test(`bone "${name}" at the short cutoff keeps its angle and reports no hold`, () => {
    const { span, angles, line } = selectArm(name, 5);
    expect(angles).toEqual([90, 90, 90]);
    expect(Object.hasOwn(span, 'endOnHeld')).toBe(false);
    expect(line).not.toContain('end-on, held at drawn');
  });
}
