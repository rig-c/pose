import {
  afterEach, describe, expect, test, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  writeFileSync, join, ROOT, MUTANTS, SLOW, made, dir, cli, setup, retarget, linesOf, motionOf,
} from './retarget-fixture.ts';
import { N, V, legsPose, posedLegs, spread } from './retarget-legs-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#47: --leg-scale and --plant-feet', () => {
  test('a jump (both ankles up) releases the plant: the hip follows the pose\'s travel, and re-plants on landing', () => {
    /** Frames 10–13: the whole figure 20 px up (0.13 of its 150 px legs). */
    const rise = (i: number): number => (i >= 10 && i <= 13 ? 20 : 0);
    const c = setup({ pose: legsPose(() => 1, () => 0, rise) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): 10–13');
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { jumps: unknown; changes: Array<{ frame: number; from: string | null; to: string }> } };
    expect(rep.feet.jumps).toEqual([[10, 13]]);
    // Landing on frame 14 moves both ankles 20 px (a step's speed), so the plant is taken on 15, the first still frame.
    expect(rep.feet.changes.map((x) => x.frame)).toEqual([0, 15]);
    const p = posedLegs(c.build);
    // In the air the hip rises by the pose's 20 px × the figure scale 1.5; on the ground, before and after, the feet hold.
    expect(p.hip[11]![1] - p.hip[9]![1]).toBeCloseTo(30, 2);
    expect(spread(p.ankle.r.slice(0, 10))).toBeLessThan(0.01);
    expect(spread(p.ankle.r.slice(14))).toBeLessThan(0.01);
    expect(p.ankle.r[11]![1] - p.ankle.r[9]![1]).toBeCloseTo(30, 2);
    // Control: the same lift on one frame is under the 2 frames a jump lasts.
    const blip = setup({ pose: legsPose(() => 1, () => 0, (i) => (i === 10 ? 20 : 0)) });
    const rb = retarget(blip, ['--plant-feet']);
    expect(rb.status).toBe(0);
    expect(linesOf(rb, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): none');
  }, SLOW);

  test('#101: a raised heel during a hand-over is not a jump, a real flight is, and a mutant without the cue calls the heel a jump', () => {
    /**
     * Hand-over on frames 10–12 (150 px legs; 0.05 leg lengths = 7.5 px):
     * - Front foot `r` swings on 6–12 (20, 20, 20, 20, 18, 15, 11 px up) and lands on 13 (0 px).
     * - `mid_hip` rises 9 px (0.06 leg lengths) on 10–12.
     * - Back foot `l`:
     *   - raised heel: lifts to 12 px (0.08 leg lengths) on 10–12, holds 12 px on 13–14 when `r` lands (|dy| = 0 < 0.01), then swings on 15–17 (24 px) and lands on 18;
     *   - real flight: rises through `r`'s landing (12, 18, 24, 30, 36, 24 px on 10–15, |dy| = 0.04 leg lengths/frame on 13–14) before landing on 16.
     */
    const handOver = (flight: boolean) => {
      const rUp = (i: number): number => (i >= 6 && i <= 9 ? 20 : i === 10 ? 18 : i === 11 ? 15 : i === 12 ? 11 : 0);
      const lUp = (i: number): number =>
        flight
          ? i === 10 ? 12 : i === 11 ? 18 : i === 12 ? 24 : i === 13 ? 30 : i === 14 ? 36 : i === 15 ? 24 : 0
          : i >= 10 && i <= 14 ? 12 : i >= 15 && i <= 17 ? 24 : 0;
      const mUp = (i: number): number => (i >= 10 && i <= 12 ? 9 : 0);
      return legsPose(() => 1, (i, s) => (s === 'r' ? rUp(i) : lUp(i)) - mUp(i), mUp);
    };
    const heel = setup({ pose: handOver(false) });
    const heelRep = join(heel.dir, 'report.json');
    const rh = retarget(heel, ['--plant-feet', '--report', heelRep]);
    expect(rh.stderr).toBe('');
    expect(rh.status).toBe(0);
    expect(linesOf(rh, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): none');
    expect((JSON.parse(readFileSync(heelRep, 'utf8')) as { feet: { jumps: unknown } }).feet.jumps).toEqual([]);

    const flight = setup({ pose: handOver(true) });
    const flightRep = join(flight.dir, 'report.json');
    const rf = retarget(flight, ['--plant-feet', '--report', flightRep]);
    expect(rf.stderr).toBe('');
    expect(rf.status).toBe(0);
    expect(linesOf(rf, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): 10–12');
    expect((JSON.parse(readFileSync(flightRep, 'utf8')) as { feet: { jumps: unknown } }).feet.jumps).toEqual([[10, 12]]);

    // Planted mutant without the front-foot landing cue: calls the raised heel on 10–12 a jump.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs-support-choose.ts');
      const from = 'const jumps = runs(lifted).filter(([a, b]) => b - a + 1 >= JUMP_FRAMES && !raisedHeel(a, b));';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const jumps = runs(lifted).filter(([a, b]) => b - a + 1 >= JUMP_FRAMES);'));
      const mRep = join(heel.dir, 'mutant-report.json');
      const rm = retarget(heel, ['--plant-feet', '--report', mRep], join(d, 'cli.ts'));
      expect(rm.status).toBe(0);
      expect((JSON.parse(readFileSync(mRep, 'utf8')) as { feet: { jumps: unknown } }).feet.jumps).toEqual([[10, 12]]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#103: a jump whose scaled travel from take-off would land under the floor is carried to land on it with no flight frame below the floor; mutant without the correction dips', () => {
    /**
     * Take-off on frame 7 with legs compressed to 0.85 (hip 22.5 units lower on the floor),
     * flight on frames 8–11 with legs extended to 1.0 (rise 25, 28, 22, 10 px > 7.5 px threshold),
     * landing on frame 12 at full leg length (in-place so frame 12 plants directly).
     * Without #103, raw travel from frame 7 puts frame 11's foot > 10 units below the floor and frame 12's raw landing 22.5 units below it.
     */
    const f = (i: number): number => (i === 7 ? 0.85 : 1);
    const rise = (i: number): number => (i === 7 ? 0.15 * V[1] : i === 8 ? 25 : i === 9 ? 28 : i === 10 ? 22 : i === 11 ? 8 : 0);
    const doc = { ...legsPose(f, () => 0, rise), travel: 'in-place' };
    const c = setup({ pose: doc });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { jumps: Array<[number, number]>; floor: number; blend: { over: unknown[] } } };
    expect(rep.feet.jumps).toEqual([[8, 11]]);
    expect(rep.feet.blend.over).toEqual([]);
    const p = posedLegs(c.build);
    const floorY = rep.feet.floor;
    // Every flight frame 8–11 keeps both feet at or above the floor, and landing frame 12 sits on the floor.
    for (let i = 8; i <= 11; i++) {
      const minFoot = Math.min(p.ankle.r[i]![1], p.ankle.l[i]![1]);
      expect(minFoot - floorY).toBeGreaterThanOrEqual(-0.05);
    }
    expect(Math.abs(Math.min(p.ankle.r[12]![1], p.ankle.l[12]![1]) - floorY)).toBeLessThan(0.05);

    // Planted mutant without the #103 jump carry/clamp: frame 11's foot dips below the floor, and travel outside 8–12 is unchanged.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm103-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs-hip-place.ts');
      const from = 'const isJump = floorY !== null && feet.jumps.some(([ja, jb]) => ja <= end && jb >= startFrame);';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const isJump = false;'));
      const m = setup({ pose: doc });
      const mRep = join(m.dir, 'report.json');
      const rm = retarget(m, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', mRep], join(d, 'cli.ts'));
      expect(rm.status).toBe(0);
      const mp = posedLegs(m.build);
      const dip11 = Math.min(mp.ankle.r[11]![1], mp.ankle.l[11]![1]) - floorY;
      console.log(`  mutant "without #103 jump carry": frame 11 foot is ${dip11.toFixed(2)} units relative to floor`);
      expect(dip11).toBeLessThan(-10);
      // Outside the jump and its 3-frame landing blend (0..7 and 15..23), the hip's travel is unchanged.
      const kOurs = motionOf(c.out).animations.dance!.tracks.find((t) => t.bone === 'hip' && t.property === 'translate')!.keys;
      const kMut = motionOf(m.out).animations.dance!.tracks.find((t) => t.bone === 'hip' && t.property === 'translate')!.keys;
      for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 15, 16, 17, 18, 19, 20, 21, 22, 23]) {
        expect(kOurs[i]).toEqual(kMut[i]);
        expect(Math.abs(p.hip[i]![1] - mp.hip[i]![1])).toBeLessThan(1e-3);
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#147: the flight carry fades over the landing blend instead of dropping at land+1; mutant cutting carry at land drops the hip on land+1', () => {
    /**
     * Take-off on frame 7 with legs compressed to 0.85, flight on frames 8–11,
     * landing on frame 12 and standing still on frames 12–15 at full leg length.
     * The flight's carry (+45 units) stays on the travel derivation across the
     * 3-frame landing blend (12, 13, 14) so the posed hip y stays continuous across
     * 12 -> 13 -> 14 -> 15 instead of dropping on frame 13 (land+1).
     */
    const f = (i: number): number => (i === 7 ? 0.85 : 1);
    const rise = (i: number): number => (i === 7 ? 0.15 * V[1] : i === 8 ? 25 : i === 9 ? 28 : i === 10 ? 22 : i === 11 ? 8 : 0);
    const doc = { ...legsPose(f, () => 0, rise), travel: 'in-place' };
    const c = setup({ pose: doc });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const p = posedLegs(c.build);
    for (const i of [13, 14, 15]) {
      expect(Math.abs(p.hip[i]![1] - p.hip[i - 1]![1])).toBeLessThan(1e-2);
    }

    // Mutant that cuts carry at i <= mode.land drops the hip on land+1 (frame 13) by > 10 units while standing still.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm147-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs-hip-place.ts');
      const from = 'Math.min(i, mode.land)';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, '(i <= mode.land ? i : mode.from)'));
      const m = setup({ pose: doc });
      const rm = retarget(m, ['--leg-scale', '0.8,1.05', '--plant-feet'], join(d, 'cli.ts'));
      expect(rm.status).toBe(0);
      const mp = posedLegs(m.build);
      const drop13 = mp.hip[13]![1] - mp.hip[12]![1];
      console.log(`  mutant "cut carry at land (#147)": frame 12->13 hip step is ${drop13.toFixed(2)} units`);
      expect(drop13).toBeLessThan(-10);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('#142: a support span ends at its ankle\'s push-off when both ankles are above their rolling floor and mid_hip is rising; mutant waiting for mid_hip drags the lifted foot down', () => {
    /**
     * Running cycle with crouch bottom on frames 2 and 12 and push-off on frames 3 and 13:
     * - Grounded support on 0–2 (`r`) and 10–12 (`l`), with legs at full length (150 px) on 0–1 / 10–11 and crouched (`f = 0.92`, ankle on floor, hip lowered by `0.08 * V[1] + 6` px via `rise = -6`) on 2 / 12.
     * - Push-off on frames 3 and 13: `f = 0.84` and `rise = 0.10 * V[1]` (~15 px), so both ankles are `15 px` (`0.10 > 0.05` leg lengths) above the floor while `mid_hip` is rising from frame 2's crouch bottom (`drop[1]` goes from `0.08 * V[1] + 6 = 18 px` on frame 2 to `0.06 * V[1] = 9 px` on frame 3, still below the `> 0.05` jump threshold).
     * - Flight on frames 4–9 and 14–19 (`f = 1`, `rise = 25 px`).
     */
    const f = (i: number): number => {
      if (i === 2 || i === 12 || i === 22) return 0.92;
      if (i === 3 || i === 13) return 0.84;
      return 1;
    };
    const rise = (i: number): number => {
      if (i === 2 || i === 12 || i === 22) return 0.08 * V[1] - 5;
      if (i === 3 || i === 13) return 0.16 * V[1] - 2;
      if ((i >= 4 && i <= 9) || (i >= 14 && i <= 19)) return 25;
      return 0;
    };
    const lift = (i: number): number => (i === 2 || i === 12 || i === 22 ? -(0.08 * V[1] - 5) : 0);
    const doc = { ...legsPose(f, lift, rise), travel: 'in-place' };
    const c = setup({ pose: doc });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as {
      feet: {
        jumps: Array<[number, number]>;
        supports: Array<{ side: string; frames: [number, number] }>;
        floor: number;
      };
    };
    expect(rep.feet.jumps).toEqual([
      [3, 9],
      [13, 19],
    ]);
    expect(rep.feet.supports.map((s) => s.frames)).toEqual([
      [0, 2],
      [10, 12],
      [20, 23],
    ]);

    const p = posedLegs(c.build);
    const floorY = rep.feet.floor;
    expect(p.ankle.r[3]![1] - floorY).toBeGreaterThan(5);
    expect(p.ankle.l[13]![1] - floorY).toBeGreaterThan(5);

    // Mutant waiting for mid_hip to cross JUMP_RISE keeps push-off frames 3 and 13 grounded, dragging the lifted ankle to the floor and pulling the hip down.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm142-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'legs-support-choose.ts');
      const from = 'for (const j of jumps) while (j[0] > 1 && up[0]![j[0] - 1] && up[1]![j[0] - 1] && midY[j[0] - 1]! < midY[j[0] - 2]!) j[0]--;';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, ''));

      const cMut = setup({ pose: doc });
      const mRep = join(cMut.dir, 'report.json');
      const rMut = retarget(cMut, ['--leg-scale', '0.8,1.05', '--plant-feet', '--report', mRep], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const repMut = JSON.parse(readFileSync(mRep, 'utf8')) as {
        feet: { jumps: Array<[number, number]> };
      };
      expect(repMut.feet.jumps).toEqual([
        [4, 9],
        [14, 19],
      ]);
      const pMut = posedLegs(cMut.build);
      const dip = p.hip[3]![1] - pMut.hip[3]![1];
      console.log(`  mutant "mid_hip start (#142)": frame 3 hipY=${pMut.hip[3]![1].toFixed(2)}u vs ours=${p.hip[3]![1].toFixed(2)}u, dragged down by ${dip.toFixed(2)}u`);
      expect(dip).toBeGreaterThan(10);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('standing while the ankles drift up the picture with depth (the hip does not lift) is not a jump', () => {
    /** Both ankles 20 px up by the last frame (0.13 leg lengths over a floor-wide rule's 0.05), 0.9 px a frame; the hip stays. */
    const depth = (i: number): number => (20 * i) / (N - 1);
    const c = setup({ pose: legsPose(() => 1, (i) => depth(i)) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--plant-feet', '--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    // The ankles alone are above any floor taken over the sequence by more than 0.05 leg lengths on the late frames …
    expect(depth(N - 1)).toBeGreaterThan(0.05 * 150 * 2);
    // … but the body does not lift, so no jump, and no step: one support throughout.
    expect(linesOf(r, 'FEET')).toContain('FEET   jumps (both ankles and mid_hip > 0.05 leg lengths above their rolling floor, ≥ 2 frames): none');
    expect(linesOf(r, 'FEET')).toContain('FEET   supports: r 0–23');
    const rep = JSON.parse(readFileSync(report, 'utf8')) as { feet: { jumps: unknown; steps: unknown } };
    expect(rep.feet.jumps).toEqual([]);
    expect(rep.feet.steps).toEqual([]);
  }, SLOW);
});
