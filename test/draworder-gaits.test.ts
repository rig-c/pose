/**
 * rig-c/pose#304: `retarget --draw-order depth` keys rig-c's `drawOrder`
 * timeline from the sequence's derived depth: the leg that reads farther from
 * the camera is drawn behind the other, a frame inside the tie holding the order
 * before. rig-c/pose#336: the depth is read at the joint the owner's statement
 * for the gait names — a walk's lifted foot is behind the supporting leg (the
 * ankle), a run's lifted leg is in front, its knee protruding (the knee).
 *
 * The fixtures are #281's (examples/walk/make-depth.ts): the frontal run in place
 * (the swinging shin kicked back to 0.41 of its length while the raised thigh
 * brings the knee forward) and the frontal walk in place (the lifted foot
 * behind), cleaned with `--depth`, retargeted onto a synthetic limb-cut rig whose
 * leg slots overlap in the draw order — the left leg drawn first at setup. The
 * bars (#336): (1) on the run, the lifted leg is drawn in front on every frame
 * one leg is lifted (#343: its knee protrudes from toe-off), and the order
 * agrees with the generator's knees wherever they differ by the tie; (2) on the walk, the lifted leg is drawn behind on
 * every lifted frame, and the order agrees with the generator's ankles; (3)
 * without the flag nothing changes (the sha256 table is the PR's evidence; here,
 * the control's own output); (4) the render at the run's frame 5 draws no pixel
 * of the standing right leg over the lifted left leg; (5) two runs are
 * byte-equal.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readPlate } from '@rig-c/core/plate';
import { FIXTURES, trueJointOrder } from '../examples/walk/make-depth.ts';
import { rigcCli } from '../src/rigc.ts';
import { keysOnFrameTimes, type MotionDoc } from './discrete.ts';
import {
  ROOT,
  SLOW,
  made,
  tempDir,
  linesOf,
  BLUE,
  BLUE_SHIN,
  keysOffFrame,
  behindPerFrame,
  type Retargeted,
  retargeted,
  SETUP,
  RUN_LINE,
  WALK_LINE,
  RUN_TIE,
  liftedOrder,
  againstGenerator,
} from './draworder-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('bar (1): the run — the lifted leg in front, by the knee (#336)', () => {
  test('every frame with one leg lifted draws that leg in front, its knee protruding from toe-off (#343); the generator\'s knees agree wherever they differ by the tie', () => {
    const truth = FIXTURES.run();
    const r = retargeted('run', true);
    expect(r.ran.stderr).toBe('');
    expect(r.ran.status).toBe(0);
    const keys = r.motion.animations.run!.drawOrder!;
    expect(keys.length).toBeGreaterThan(0);
    const behind = behindPerFrame(SETUP, keys, r.report.frameTimes);
    // #325: every key first shows on the frame it was decided on, read as the render reads it.
    expect(keysOffFrame(keys, r.report.drawOrder!.keys.map((x) => x.frame), r.report.frameTimes.length)).toEqual([]);
    // #334: no discrete key of the motion sits on a frame time.
    expect(keysOnFrameTimes(r.motion as MotionDoc, r.report.frameTimes)).toEqual([]);
    const k = liftedOrder(r.seq, behind, truth, 'front');
    // The knee protrudes when the lifted leg's thigh leans forward past the band (the generator's own sign).
    const protrudes = (i: number) => truth[i]!.lifted.length === 1 && truth[i]!.truth[`${truth[i]!.lifted[0]!}_thigh`].sign === 1;
    const raised = truth.flatMap((_, i) => (protrudes(i) ? [i] : []));
    console.log(`  #336 bar 2 — run, per frame (setup: the left leg behind):\n${k.table.join('\n')}`);
    console.log(`  #336 bar 2 — run: ${k.lifted} frames with one leg lifted, ${k.lifted - k.misses.length} draw it in front; of the ${raised.length} whose knee protrudes, ${raised.filter((i) => !k.misses.includes(i)).length} in front; misses at ${k.misses.join(', ') || 'none'}; keys at frames ${r.report.drawOrder!.keys.map((x) => x.frame).join(', ')}`);
    // #343: the swing thigh flexes forward from toe-off, so every lifted frame's knee protrudes and none is missed —
    // the early-swing exemption #336 allowed (the lifted thigh inside the band, the knees within the tie) is gone.
    expect(k.lifted).toBe(42);
    expect(raised.length).toBe(k.lifted);
    expect(k.misses).toEqual([]);
    // The generator's own knees: the lifted one in front of the supporting one on every such frame (#343 bar 1).
    const lifted = truth.flatMap((f, i) => (f.lifted.length === 1 ? [i] : []));
    const kneeFront = lifted.filter((i) => {
      const up = truth[i]!.lifted[0]!;
      return truth[i]!.z[`${up}_knee`]! > truth[i]!.z[`${up === 'r' ? 'l' : 'r'}_knee`]!;
    });
    console.log(`  #343 bar 1 — run: the generator's lifted knee in front of the supporting knee on ${kneeFront.length}/${lifted.length} one-leg-lifted frames`);
    expect(kneeFront).toEqual(lifted);
    expect(againstGenerator(truth, behind, 'knee')).toEqual([]);
    console.log(`  #336 bar 2 — run: the generator orders the knees on ${truth.filter((f) => trueJointOrder(f, 'knee') !== 0).length} of ${truth.length} frames, the keyed order agrees on all`);
    // The DRAWORDER line, ≤ 260 characters, names the joint and its tie.
    const line = linesOf(r.ran, 'DRAWORDER');
    console.log(`  #336 bar 2 — ${line.join(' | ')}`);
    expect(line).toEqual([RUN_LINE]);
    expect(r.report.drawOrder!.pairs).toEqual([{ a: 'leg_r', b: 'leg_l', limbs: ['r_leg', 'l_leg'], slots: { a: ['leg_r0', 'leg_r1'], b: ['leg_l0', 'leg_l1'] }, keyed: true, tie: RUN_TIE, by: 'knee' }]);
    expect(r.report.options.drawOrder).toBe('depth');
  }, SLOW);
});

describe('bar (2): the walk — the lifted foot behind, by the ankle (#336)', () => {
  test('every frame with one leg lifted draws that leg behind; the generator\'s ankles agree wherever they differ by the tie', () => {
    const truth = FIXTURES.walk();
    const r = retargeted('walk', true);
    expect(r.ran.stderr).toBe('');
    expect(r.ran.status).toBe(0);
    const keys = r.motion.animations.walk!.drawOrder!;
    const behind = behindPerFrame(SETUP, keys, r.report.frameTimes);
    expect(keysOffFrame(keys, r.report.drawOrder!.keys.map((x) => x.frame), r.report.frameTimes.length)).toEqual([]);
    expect(keysOnFrameTimes(r.motion as MotionDoc, r.report.frameTimes)).toEqual([]);
    const k = liftedOrder(r.seq, behind, truth, 'behind');
    console.log(`  #336 bar 1 — walk, per frame:\n${k.table.join('\n')}`);
    console.log(`  #336 bar 1 — walk: ${k.lifted} frames with one leg lifted, ${k.lifted - k.misses.length} draw it behind (misses: ${k.misses.join(', ') || 'none'}); keys at frames ${r.report.drawOrder!.keys.map((x) => x.frame).join(', ')}`);
    expect(k.lifted).toBeGreaterThan(30);
    expect(k.misses).toEqual([]);
    expect(againstGenerator(truth, behind, 'ankle')).toEqual([]);
    console.log(`  #336 bar 1 — walk: the generator orders the ankles on ${truth.filter((f) => trueJointOrder(f, 'ankle') !== 0).length} of ${truth.length} frames, the keyed order agrees on all`);
    const line = linesOf(r.ran, 'DRAWORDER');
    console.log(`  #336 bar 1 — ${line.join(' | ')}`);
    expect(line).toEqual([WALK_LINE]);
    expect(r.report.drawOrder!.pairs[0]!.by).toBe('ankle');
  }, SLOW);
});

describe('bar (3): without the flag nothing changes', () => {
  test('control: no drawOrder in the motion, no DRAWORDER line, no drawOrder key or option in the report; the tracks are the same with and without it', () => {
    const dir = tempDir();
    const off = retargeted('run', false, { dir });
    expect(off.ran.status).toBe(0);
    expect('drawOrder' in off.motion.animations.run!).toBe(false);
    expect(linesOf(off.ran, 'DRAWORDER')).toEqual([]);
    expect('drawOrder' in off.report).toBe(false);
    expect('drawOrder' in off.report.options).toBe(false);
    const on = retargeted('run', true, { dir: join(dir, 'on'), sequence: join(dir, 'run.clean.json') });
    expect(on.ran.status).toBe(0);
    const { drawOrder: _d, ...rest } = on.motion.animations.run!;
    expect(JSON.stringify({ ...on.motion, animations: { run: rest } })).toBe(JSON.stringify(off.motion));
  }, SLOW);
});

describe('bar (4): the render at the run\'s frame 12 draws no pixel of the standing leg over the lifted leg', () => {
  test('on a rig that draws the right leg first: of the pixels the right (lifted, knee forward) leg draws on its own, none shows the left leg\'s colours with the flag; without it the standing left leg covers some (control)', () => {
    const dir = tempDir();
    const FRAME = 12;
    const order = ['torso', 'leg_r0', 'leg_r1', 'leg_l0', 'leg_l1'];
    const count = (r: Retargeted, tag: string): { mask: number; over: number } => {
      const out = join(r.dir, `render-${tag}`);
      const outR = join(r.dir, `render-${tag}-r`);
      for (const [o, extra] of [[out, []], [outR, ['--slot', 'leg_r0,leg_r1']]] as const) {
        const ran = spawnSync(process.execPath, [rigcCli(), 'render', '--candidate', r.build, '--animation', 'run', '--fps', '24', '--max', '512', '--out', o, ...extra], { encoding: 'utf8', cwd: ROOT });
        expect(ran.status).toBe(0);
      }
      const name = `f${String(FRAME).padStart(4, '0')}.png`;
      const full = readPlate(join(out, 'run@24fps', name));
      const right = readPlate(join(outR, 'run@24fps', name));
      const bg = right.get(0, 0);
      const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
      let mask = 0;
      let over = 0;
      for (let y = 0; y < right.height; y++) for (let x = 0; x < right.width; x++) {
        if (same(right.get(x, y), bg)) continue;
        mask++;
        const c = full.get(x, y);
        if (same(c, BLUE) || same(c, BLUE_SHIN)) over++;
      }
      return { mask, over };
    };
    const on = retargeted('run', true, { dir, order });
    const off = retargeted('run', false, { dir: join(dir, 'off'), sequence: join(dir, 'run.clean.json'), order });
    expect(on.ran.status).toBe(0);
    expect(off.ran.status).toBe(0);
    // Frame 12: the right leg lifted, its knee forward (the generator's lifted thigh leans toward the camera).
    const truth = FIXTURES.run()[FRAME]!;
    expect(truth.lifted).toEqual(['r']);
    expect(truth.truth.r_thigh.sign).toBe(1);
    const a = count(on, 'on');
    const b = count(off, 'off');
    console.log(`  #336 bar 4 — frame ${FRAME}: the lifted right leg draws ${a.mask} px; the standing left leg's colours over them: ${a.over} with --draw-order depth, ${b.over} without`);
    expect(a.mask).toBeGreaterThan(1000);
    expect(a.over).toBe(0);
    expect(b.over).toBeGreaterThan(100);
  }, SLOW);
});

describe('bar (5): determinism', () => {
  test('two runs of the same command write the same motion and report bytes', () => {
    const dir = tempDir();
    const a = retargeted('run', true, { dir });
    expect(a.ran.status).toBe(0);
    const [motion, report] = [readFileSync(a.out, 'utf8'), readFileSync(join(dir, 'run.report.json'), 'utf8')];
    const b = retargeted('run', true, { dir, sequence: join(dir, 'run.clean.json') });
    expect(b.ran.status).toBe(0);
    expect(readFileSync(b.out, 'utf8')).toBe(motion);
    expect(readFileSync(join(dir, 'run.report.json'), 'utf8')).toBe(report);
    expect(motion).toContain('"drawOrder"');
  }, SLOW);
});
