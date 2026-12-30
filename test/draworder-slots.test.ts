import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES } from '../examples/walk/make-depth.ts';
import { layersOf } from '../src/depth.ts';
import { drawOrderFromDepth, drawOrderLines } from '../src/draworder.ts';
import { readMap, type JointMap, type Rest } from '../src/map.ts';
import { personTrack, readPoseSequence } from '../src/pose.ts';
import {
  WAVE,
  MAP,
  SLOW,
  made,
  tempDir,
  cli,
  linesOf,
  writeRig,
  cleaned,
  retargeted,
} from './draworder-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('refusals, the pair rule and the sets', () => {
  test('--draw-order depth on a sequence without depth is refused by name (exit 1); any value but depth is a usage error (exit 2)', () => {
    const dir = tempDir();
    const plain = cleaned(FIXTURES.run(), null, dir, 'plain');
    const r = retargeted('run', true, { dir, sequence: plain });
    expect(r.ran.status).toBe(1);
    expect(r.ran.stderr).toContain(`DRAWORDER_NO_DEPTH: --draw-order depth keys the draw order from the sequence's depth, and ${plain} carries none (rig-pose-sequence/1 or 1.1, no "depth" on any frame); clean it with --depth walk|run, or retarget without --draw-order`);
    expect(existsSync(join(dir, 'run.motion.json'))).toBe(false);
    const u = cli(['retarget', '--rig', writeRig(join(dir, 'u')), '--map', MAP, '--sequence', plain, '--out', join(dir, 'u.json'), '--draw-order', 'z']);
    expect(u.status).toBe(2);
    expect(u.stderr).toContain('--draw-order is "z"; it must be depth');
  }, SLOW);

  test('a slot of anything else drawn between the legs: the pair is not keyed, the line names the slot, no drawOrder is written', () => {
    const r = retargeted('run', true, { order: ['leg_l0', 'leg_l1', 'torso', 'leg_r0', 'leg_r1'] });
    expect(r.ran.status).toBe(0);
    expect(linesOf(r.ran, 'DRAWORDER')).toEqual([
      'DRAWORDER from depth, 0 key(s) over 0 span(s) (no pair keyed)',
      'DRAWORDER leg_r / leg_l not keyed: 1 slot: "torso" is drawn between them, and a swap would re-layer it (the setup order is not changed here)',
    ]);
    expect('drawOrder' in r.motion.animations.run!).toBe(false);
  }, SLOW);

  test('interleaved setup (thighs, then shins): both orders are keyed swaps', () => {
    const r = retargeted('run', true, { order: ['torso', 'leg_l0', 'leg_r0', 'leg_l1', 'leg_r1'] });
    expect(r.ran.status).toBe(0);
    const keys = r.motion.animations.run!.drawOrder!;
    expect(keys.every((k) => k.offsets !== undefined)).toBe(true);
    expect(r.report.drawOrder!.spans.every((s) => s.keyed)).toBe(true);
  }, SLOW);

  test('a set\'s slot on no leg bone goes with the leg its set depicts (pure): it moves with the right leg', () => {
    const seq = readPoseSequence(readFileSync(cleaned(FIXTURES.run(), 'run', tempDir(), 'run'), 'utf8'), 'run');
    const track = personTrack(seq, undefined, 'run');
    const layers = track.map((j, i) => layersOf(j, seq.frames[i]!.depth!));
    const base = readMap(readFileSync(MAP, 'utf8'), MAP);
    const map = { ...base, alternates: [{ name: 'kick', slots: { kick_r: 'kick' }, hides: [], chains: ['leg_r'], pose: {}, drawn: {}, offsets: {}, turn: {}, frames: null }] } as JointMap;
    const wave = JSON.parse(readFileSync(WAVE, 'utf8')) as { bones: Array<{ name: string; parent?: string }> };
    const rest = new Map(wave.bones.map((b) => [b.name, { parent: b.parent ?? null }])) as unknown as Rest;
    const order = [
      { name: 'torso', bone: 'chest' },
      { name: 'leg_l0', bone: 'leg_l0' },
      { name: 'leg_l1', bone: 'leg_l1' },
      { name: 'leg_r0', bone: 'leg_r0' },
      { name: 'leg_r1', bone: 'leg_r1' },
      { name: 'kick_r', bone: 'hip' },
    ];
    // Read by the run's joint, the knee (#336), as `retarget` reads this sequence: #343's run keeps its limb means within the limb tie.
    const d = drawOrderFromDepth(layers, track, seq.frames.map((f) => f.depth), seq.frames.map((f) => f.t), map, rest, order, undefined, true, 'run');
    expect(d.pairs[0]!.slots).toEqual({ a: ['leg_r0', 'leg_r1', 'kick_r'], b: ['leg_l0', 'leg_l1'] });
    const swap = d.keys.find((k) => k.offsets !== undefined)!;
    expect(swap.offsets).toEqual([
      { slot: 'leg_l0', offset: 3 },
      { slot: 'leg_l1', offset: 3 },
      { slot: 'leg_r0', offset: -2 },
      { slot: 'leg_r1', offset: -2 },
      { slot: 'kick_r', offset: -2 },
    ]);
    // A set depicting both legs is neither's: its slot stays out, and between the legs it stops the pair.
    const both = { ...map, alternates: [{ ...map.alternates[0]!, chains: ['leg_r', 'leg_l'] }] } as JointMap;
    const between = [order[0]!, order[1]!, order[2]!, order[5]!, order[3]!, order[4]!];
    const d2 = drawOrderFromDepth(layers, track, seq.frames.map((f) => f.depth), seq.frames.map((f) => f.t), both, rest, between, undefined, true, 'run');
    expect(d2.pairs[0]!.keyed).toBe(false);
    expect(d2.keys).toEqual([]);
    expect(drawOrderLines(d2)[1]).toContain('"kick_r" is drawn between them');
  });

  test('the line is cut to 260 characters, the rest counted', () => {
    const spans = Array.from({ length: 40 }, (_, i) => ({ behind: 'leg_r', front: 'leg_l', frames: [i * 10, i * 10 + 4] as [number, number], keyed: true }));
    const lines = drawOrderLines({ pairs: [{ a: 'leg_r', b: 'leg_l', limbs: ['r_leg', 'l_leg'], slots: { a: ['x'], b: ['y'] }, keyed: true, tie: 1 }], keys: [], spans });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.length).toBeLessThanOrEqual(260);
    expect(lines[0]).toMatch(/ … \+\d+ more in the report's drawOrder\)$/);
  });
});
