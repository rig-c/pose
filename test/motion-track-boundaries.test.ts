import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fitSkirtPhysics, SKIRT_PHYSICS_GRID } from '../src/cloth.ts';
import { parseWindows, readCloth } from '../src/compare.ts';
import { readContactKeys } from '../src/contacts.ts';
import { stanceOf } from '../src/legs.ts';
import type { Pt } from '../src/legs-model.ts';
import { readMap } from '../src/map.ts';
import { readPelvisKeys } from '../src/pelvis.ts';
import { buildInto, readBuild } from '../src/rigc.ts';
import { makeThreeLinkSkirtRig } from './cloth-track-fixture.ts';
import { tmpdir } from 'node:os';

const pelvis = (keys: string) =>
  readPelvisKeys(`{"spec":"rig-pose-pelvis-keys/1","keys":[${keys}]}`, 'tilt', 1);
const contact = (side: string) =>
  readContactKeys(JSON.stringify({ spec: 'rig-pose-contact-keys/1', keys: [{ frame: 0, side }] }), 'feet', 1);
const track = (frames: unknown[]) =>
  JSON.stringify({ spec: 'rig-c-cloth-track/0', hipWidth: { median: 1, unit: 'picture px' }, frames });
const frame = { t: 0, hip_x: 0, hem_mid: 0 };

for (const name of ['constructor', '__proto__', 'toString']) {
  test(`pelvis key, contact side and cloth frame refuse ${name} by name`, () => {
    expect(() => pelvis(`{"frame":0,"deg":0,"${name}":1}`)).toThrow(`PELVIS_KEYS: tilt keys[0] has a key this reader does not know: "${name}"`);
    expect(() => contact(name)).toThrow(`CONTACT_KEYS: feet keys[0] "side" is the string "${name}"`);
    expect(() => readCloth(track([{ ...frame, [name]: 1 }]), 'cloth')).toThrow(`COMPARE_CLOTH: cloth frames[0] has a key this reader does not know: "${name}"`);
  });
}

test('one frame accepts +180 and a real contact but rejects duplicate or missing indices and invalid angles', () => {
  expect(contact('l').keys).toEqual([{ frame: 0, side: 'l' }]);
  expect(pelvis('{"frame":0,"deg":180}')).toEqual([180]);
  expect(() => pelvis('{"frame":0,"deg":1},{"frame":0,"deg":2}')).toThrow('frames strictly increase');
  expect(() => pelvis('{"deg":0}')).toThrow('keys[0] "frame"');
  expect(() => pelvis('{"frame":1e400,"deg":0}')).toThrow('frame index in [0, 0]');
  for (const deg of ['-180', '1e400']) {
    expect(() => pelvis(`{"frame":0,"deg":${deg}}`)).toThrow('Spine degrees in (-180, 180]');
  }
});

function stance(heights: number[], seconds: number) {
  return stanceOf(
    { support: heights.map(() => 'r'), legLength: { r: 1, l: 1 }, changes: [], supports: [], jumps: [], steps: [] },
    { r: heights.map((): Pt => [0, 0]), l: heights.map((h): Pt => [0, -h]) },
    0.125,
    () => ({ root: { r: [0, 1], l: [0, 1] }, ankle: { r: [0, 0], l: [0, 0] } }),
    () => seconds,
  ).runs;
}

test('stance includes tolerance and release equality and absorbs only short interior crossings', () => {
  expect(stance([], 0)).toEqual([]);
  expect(stance([0.125], 0)[0]?.state).toBe('both');
  expect(stance([0.2, 0.101, 0.1], 0).map(r => [r.state, r.frames])).toEqual([
    ['lifted', [0, 1]], ['both', [2, 2]],
  ]);
  expect(stance([0, 0.2, 0], 0.099).filter(r => r.absorbed).map(r => r.frames)).toEqual([[1, 1]]);
  expect(stance([0, 0.2, 0], 0.1).map(r => r.state)).toEqual(['both', 'lifted', 'both']);
});

test('cloth distinguishes a readable sample from a usable fit window', () => {
  expect(readCloth(track([frame]), 'cloth').times).toEqual([0]);
  expect(() => readCloth(track([]), 'cloth')).toThrow('non-empty array');
  expect(() => readCloth(track([frame]).replace('"t":0', '"t":1e400'), 'cloth')).toThrow('finite number');
  expect(parseWindows('')).toBe('"" is not t0-t1 in seconds');
  expect(parseWindows('0-0')).toBe('"0-0" does not end after it starts');

  const dir = mkdtempSync(join(tmpdir(), 'cloth-windows-'));
  try {
    const rig = makeThreeLinkSkirtRig(dir, SKIRT_PHYSICS_GRID[0]!);
    const built = buildInto(rig.rigPath, join(rig.rigDir, 'motion.json'), join(dir, 'build'), 'spine');
    expect(built.green).toBe(true);
    const doc = readBuild(built.build);
    const map = readMap(readFileSync(rig.mapPath, 'utf8'), rig.mapPath);
    const fit = (frames: unknown[], from: number) => fitSkirtPhysics(doc, map, rig.mapPath, track(frames), 'cloth', {
      rigWhere: rig.rigDir, animation: 'idle', windows: [{ name: 'A', from, to: 1 }],
    });
    expect(() => fit([frame, frame], 0)).toThrow(/CLOTH_FIT_WINDOWS: .*positive finite interval/);
    expect(() => fit([frame], 0)).toThrow(/CLOTH_FIT_WINDOWS: .*1 frame\(s\)/);
    expect(() => fit([frame], 0.5)).toThrow(/CLOTH_FIT_WINDOWS: .*0 frame\(s\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
