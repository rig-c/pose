import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES } from '../examples/walk/make-depth.ts';
import { layersOf, limbJointDepths } from '../src/depth.ts';
import { drawOrderFromDepth, drawOrderLines } from '../src/draworder.ts';
import { readMap, type Rest } from '../src/map.ts';
import { personTrack, readPoseSequence } from '../src/pose.ts';
import {
  WAVE,
  MAP,
  SLOW,
  made,
  tempDir,
  linesOf,
  cleaned,
  applyKey,
  behindPerFrame,
  type Retargeted,
  retargeted,
  SETUP,
  liftedOrder,
} from './draworder-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('rig-c/pose#324: why nothing keyed — the slot count first, and the leg depth gap against the tie', () => {
  type Gap = { a: string; b: string; median: number | null; max: number | null; medianLegs: number | null; maxLegs: number | null; tie: number | null; tieLegs: number | null; passed: number; frames: number };
  const gapsOf = (r: Retargeted): Gap[] => (r.report.drawOrder as unknown as { gaps: Gap[] }).gaps;
  const gapLine = (g: Gap, by: string): string =>
    `DRAWGAP ${g.a} / ${g.b}: leg depth gap at the ${by} median ${g.median} px (${g.medianLegs} leg), max ${g.max} px (${g.maxLegs} leg), against the tie of ${g.tie} px (${g.tieLegs} leg); ${g.passed} of ${g.frames} frame(s) passed it`;

  test('bar 1: slots between the pair — the count is in stdout, and the not-keyed pair still gets its gap line', () => {
    const r = retargeted('run', true, { order: ['leg_l0', 'leg_l1', 'torso', 'leg_r0', 'leg_r1'] });
    expect(r.ran.status).toBe(0);
    expect(r.ran.stdout).toContain('not keyed: 1 slot: "torso" is drawn between them');
    expect(r.report.drawOrder!.pairs[0]!.why).toBe('1 slot: "torso" is drawn between them, and a swap would re-layer it (the setup order is not changed here)');
    const gaps = gapsOf(r);
    expect(gaps).toHaveLength(1);
    expect(linesOf(r.ran, 'DRAWGAP')).toEqual([gapLine(gaps[0]!, 'knee')]);
  }, SLOW);

  test('bar 2: the keyed run — the gap line\'s figures match the report, and the report\'s match the knee depths the rule reads (#336)', () => {
    const r = retargeted('run', true);
    expect(r.ran.status).toBe(0);
    const [g] = gapsOf(r);
    const line = linesOf(r.ran, 'DRAWGAP');
    console.log(`  #324 bar 2 — ${line[0]}`);
    expect(line).toEqual([gapLine(g!, 'knee')]);
    expect(line[0]!.length).toBeLessThanOrEqual(260);
    // The report against the depths it reads, a run's at the knee (#336): |r − l| per frame, its median and max, the frames at or past the tie.
    const track = personTrack(r.seq, undefined, 'run');
    const knee = (i: number, s: 'r' | 'l') => Math.round(limbJointDepths(track[i]!, r.seq.frames[i]!.depth!, `${s}_leg`)!.mid * 100) / 100;
    const d = r.seq.frames.map((_, i) => Math.abs(knee(i, 'r') - knee(i, 'l'))).sort((x, y) => x - y);
    const m = d.length >> 1;
    const median = d.length % 2 === 1 ? d[m]! : (d[m - 1]! + d[m]!) / 2;
    expect(g!.frames).toBe(d.length);
    // The report rounds once, to 0.01 px (a median of two may sit on the half).
    expect(Math.abs(g!.median! - median)).toBeLessThanOrEqual(0.005 + 1e-9);
    expect(Math.abs(g!.max! - d[d.length - 1]!)).toBeLessThanOrEqual(0.005 + 1e-9);
    expect(g!.tie).toBe(r.report.drawOrder!.pairs[0]!.tie);
    expect(g!.passed).toBe(d.filter((x) => x > 0 && x >= g!.tie!).length);
    expect(g!.passed).toBeGreaterThan(0);
    expect(g!.medianLegs! / g!.median!).toBeCloseTo(g!.tieLegs! / g!.tie!, 3);
  }, SLOW);

  test('many slots between the pair: the count survives the 260 cut, the list is cut with "+N more"', () => {
    const between = Array.from({ length: 19 }, (_, i) => `between_slot_${String(i).padStart(2, '0')}`);
    const reading = { pairs: [{ a: 'leg_r', b: 'leg_l', limbs: ['r_leg', 'l_leg'] as ['r_leg', 'l_leg'], slots: { a: ['x'], b: ['y'] }, keyed: false, tie: 1, why: 'full', between }], keys: [], spans: [] };
    const line = drawOrderLines(reading)[1]!;
    console.log(`  #324 many — ${line}`);
    expect(line.length).toBeLessThanOrEqual(260);
    expect(line).toStartWith('DRAWORDER leg_r / leg_l not keyed: 19 slots are drawn between them ("between_slot_00", ');
    expect(line).toMatch(/, … \+\d+ more\), and a swap would re-layer them \(the setup order is not changed here\)$/);
    const shown = (line.match(/"between_slot_\d+"/g) ?? []).length;
    expect(line).toContain(`… +${19 - shown} more`);
  });

  test('without the flag: no DRAWGAP line', () => {
    const off = retargeted('run', false);
    expect(off.ran.status).toBe(0);
    expect(linesOf(off.ran, 'DRAWGAP')).toEqual([]);
  }, SLOW);
});

describe('rig-c/pose#424: contiguous leg runs separated by non-leg slots, and a walk leg foreshortened across thigh and shin', () => {
  test('two contiguous leg runs with a non-leg slot between them: each run swaps in place, and the non-leg slot is never moved', () => {
    const seq = readPoseSequence(readFileSync(cleaned(FIXTURES.walk(), 'walk', tempDir(), 'walk'), 'utf8'), 'walk');
    const track = personTrack(seq, undefined, 'run');
    const layers = track.map((j, i) => layersOf(j, seq.frames[i]!.depth!));
    const base = readMap(readFileSync(MAP, 'utf8'), MAP);
    const wave = JSON.parse(readFileSync(WAVE, 'utf8')) as { bones: Array<{ name: string; parent?: string }> };
    const rest = new Map(wave.bones.map((b) => [b.name, { parent: b.parent ?? null }])) as unknown as Rest;
    // Run 1 (indices 0..3): leg_r0, leg_r1, leg_l0, leg_l1. Index 4: non-leg torso. Run 2 (indices 5..6): shoe_top_r, shoe_top_l on the shin bones.
    const order = [
      { name: 'leg_r0', bone: 'leg_r0' },
      { name: 'leg_r1', bone: 'leg_r1' },
      { name: 'leg_l0', bone: 'leg_l0' },
      { name: 'leg_l1', bone: 'leg_l1' },
      { name: 'torso', bone: 'chest' },
      { name: 'shoe_top_r', bone: 'leg_r1' },
      { name: 'shoe_top_l', bone: 'leg_l1' },
    ];
    const setup = order.map((s) => s.name);
    const d = drawOrderFromDepth(layers, track, seq.frames.map((f) => f.depth), seq.frames.map((f) => f.t), base, rest, order, undefined, true, 'walk');
    expect(d.pairs[0]!.keyed).toBe(true);
    expect(d.pairs[0]!.slots).toEqual({ a: ['leg_r0', 'leg_r1', 'shoe_top_r'], b: ['leg_l0', 'leg_l1', 'shoe_top_l'] });
    expect(d.keys.length).toBeGreaterThan(0);
    for (const k of d.keys) {
      expect((k.offsets ?? []).some((o) => o.slot === 'torso')).toBe(false);
      const applied = applyKey(setup, k);
      // The non-leg slot between the two runs stays at its exact setup index (4) on every key.
      expect(applied[4]).toBe('torso');
      const rBehind = applied.slice(0, 4).join(',') === 'leg_r0,leg_r1,leg_l0,leg_l1' && applied.slice(5, 7).join(',') === 'shoe_top_r,shoe_top_l';
      const lBehind = applied.slice(0, 4).join(',') === 'leg_l0,leg_l1,leg_r0,leg_r1' && applied.slice(5, 7).join(',') === 'shoe_top_l,shoe_top_r';
      expect(rBehind || lBehind).toBe(true);
    }
  });

  test('walk foreshortening split across thigh and shin: the lifted foot is drawn behind (not cancelled by the thigh\'s run-rule forward sign), and a flipped shin sign makes it red', () => {
    const seq = readPoseSequence(readFileSync(cleaned(FIXTURES.walk(), 'walk', tempDir(), 'walk'), 'utf8'), 'walk');
    const track = personTrack(seq, undefined, 'run');
    const base = readMap(readFileSync(MAP, 'utf8'), MAP);
    const wave = JSON.parse(readFileSync(WAVE, 'utf8')) as { bones: Array<{ name: string; parent?: string }> };
    const rest = new Map(wave.bones.map((b) => [b.name, { parent: b.parent ?? null }])) as unknown as Rest;
    const order = SETUP.map((n) => ({ name: n, bone: n === 'torso' ? 'chest' : n }));
    // Split each lifted walk leg's foreshortening across both thigh (ratio 0.86, sign +1) and shin (ratio 0.85, sign -1):
    // under `limbJointDepths.end`, +|z_thigh| and -|z_shin| cancel inside the ankle tie; under the walk rule, both fold the ankle back.
    const splitDepth = seq.frames.map((f) => {
      const d = structuredClone(f.depth!);
      for (const side of ['r', 'l'] as const) {
        const sh = d[`${side}_shin`];
        if (sh !== undefined && sh.sign !== 0) {
          d[`${side}_thigh`] = { ratio: 0.86, sign: 1, source: 'derived' };
          d[`${side}_shin`] = { ratio: 0.85, sign: -1, source: 'derived' };
        }
      }
      return d;
    });
    const layers = track.map((j, i) => layersOf(j, splitDepth[i]!));
    const walkOut = drawOrderFromDepth(layers, track, splitDepth, seq.frames.map((f) => f.t), base, rest, order, undefined, true, 'walk');
    const walkBehind = behindPerFrame(SETUP, walkOut.keys, seq.frames.map((f) => f.t));
    expect(liftedOrder(seq, walkBehind, FIXTURES.walk(), 'behind').misses).toEqual([]);
    // On a run (ordered at the knee), the same foreshortened thigh (sign +1) draws the lifted leg in front.
    const runOut = drawOrderFromDepth(layers, track, splitDepth, seq.frames.map((f) => f.t), base, rest, order, undefined, true, 'run');
    const runBehind = behindPerFrame(SETUP, runOut.keys, seq.frames.map((f) => f.t));
    expect(liftedOrder(seq, runBehind, FIXTURES.walk(), 'front').misses).toEqual([]);
    // Planted sign flip: flipping the lifted shin's sign to +1 puts the lifted foot in front and makes the walk bar red.
    const flippedDepth = splitDepth.map((d) => {
      const next = structuredClone(d);
      for (const side of ['r', 'l'] as const) {
        const sh = next[`${side}_shin`];
        if (sh !== undefined && sh.sign !== 0) sh.sign = 1;
      }
      return next;
    });
    const flippedOut = drawOrderFromDepth(layers, track, flippedDepth, seq.frames.map((f) => f.t), base, rest, order, undefined, true, 'walk');
    const flippedBehind = behindPerFrame(SETUP, flippedOut.keys, seq.frames.map((f) => f.t));
    expect(liftedOrder(seq, flippedBehind, FIXTURES.walk(), 'behind').misses.length).toBeGreaterThan(0);
  });
});
