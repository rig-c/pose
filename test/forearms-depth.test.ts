import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  SLOW,
  tempDir,
  cleanForearms,
  linesOf,
  sha,
  fixture,
  cleaned,
  retargeted,
  keyPerFrame,
  ordersOf,
  forearmFront,
  legsOf,
  depthSays,
  front,
  agreement,
} from './forearms-fixture.ts';

afterEach(cleanForearms);

describe('bar (1): the frontal run — each forearm in front of the trunk where its depth says so, the setup order elsewhere', () => {
  test('N/N frames keyed in front for both forearms, the rest behind (setup), the legs as without a layout, every key half a frame early', () => {
    const dir = tempDir();
    const on = retargeted('run', { dir: join(dir, 'on') });
    expect(on.ran.stderr).toBe('');
    expect(on.ran.status).toBe(0);
    const n = on.report.frameTimes.length;
    const orders = ordersOf(on.motion.animations.go!.drawOrder, n);
    for (const side of ['r', 'l'] as const) {
      const says = depthSays(on.seq, side);
      const want = says.z.map((z) => front(z, says.tie));
      const got = forearmFront(orders, side);
      const N = want.filter(Boolean).length;
      const hit = want.filter((w, i) => w && got[i]).length;
      const elsewhere = want.filter((w, i) => !w && !got[i]).length;
      console.log(`  #346 bar 1 — run, ${side} forearm: depth says in front on ${N} of ${n} frames (tie ${says.tie} px); keyed in front on ${hit}/${N}; setup order (behind) on ${elsewhere}/${n - N} of the rest`);
      expect(N).toBeGreaterThan(30);
      expect(got).toEqual(want);
      const g = on.report.drawOrder!.groups!.find((x) => x.depth === `${side}_forearm`)!;
      expect(g.keyed).toBe(true);
      expect(g.tie).toBe(says.tie);
      expect(g.frames).toEqual({ front: N, back: n - N, unread: 0 });
    }
    // The legs keep the order they have without a layout.
    const off = retargeted('run', { dir: join(dir, 'off'), sequence: join(dir, 'on', 'run.clean.json'), layout: false, bindings: null });
    expect(off.ran.status).toBe(0);
    expect(legsOf(orders)).toEqual(legsOf(ordersOf(off.motion.animations.go!.drawOrder, n)));
    expect(legsOf(orders).some((l) => l !== legsOf(orders)[0])).toBe(true);
    // Every key first shows on the frame the report gives it, and none sits on a frame time (#325, #334).
    const keys = on.motion.animations.go!.drawOrder!;
    const at = keyPerFrame(keys, n);
    expect(on.report.drawOrder!.keys.map((k) => k.frame)).toEqual(keys.map((k) => at.indexOf(k)));
    const times = on.report.frameTimes;
    expect(keys.filter((k) => k.t !== 0 && times.some((t) => Math.abs(t - k.t) < 1e-9))).toEqual([]);
    const lines = linesOf(on.ran, 'DRAWORDER');
    console.log(`  #346 bar 1 — ${lines.join('\n    ')}`);
    expect(lines.filter((l) => l.includes(' by r_forearm against the trunk') || l.includes(' by l_forearm against the trunk'))).toHaveLength(2);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(260);
    expect(on.report.drawOrder!.layout!.sha256).toBe(sha(join(dir, 'on', 'rig', 'layout.json')));
  }, SLOW);
});

describe('the truth: the forearm\'s depth against the generator\'s, frontal and turned', () => {
  for (const name of ['run', 'run-turned', 'walk', 'walk-turned'] as const) {
    test(`${name}: never in front where the truth is behind by the tie; in front wherever it is in front by it (but the turned walk, measured); the agreement is printed`, () => {
      const r = retargeted(name);
      expect(r.ran.status).toBe(0);
      const orders = ordersOf(r.motion.animations.go!.drawOrder, r.report.frameTimes.length);
      for (const side of ['r', 'l'] as const) {
        const tie = depthSays(r.seq, side).tie;
        const a = agreement(name, forearmFront(orders, side), side, tie);
        const z = fixture(name).Z.map((x) => x[side]);
        const wrong = z.flatMap((v, i) => (v <= 0 && forearmFront(orders, side)[i] ? [`${i} (Z ${v.toFixed(1)})`] : []));
        console.log(`  #346 truth — ${name}, ${side} forearm (tie ${tie} px): truly in front by the tie drawn in front ${a.pastFront[0]}/${a.pastFront[1]}, truly behind by the tie drawn behind ${a.pastBehind[0]}/${a.pastBehind[1]}; by the sign alone: Z > 0 drawn in front ${a.inFront[0]}/${a.inFront[1]}, Z ≤ 0 drawn behind ${a.behind[0]}/${a.behind[1]}${wrong.length === 0 ? '' : ` (drawn in front while behind: frames ${wrong.join(', ')})`}`);
        // Measured: seen turned, the walk's forearm leans ~20 px forward on 4 frames, but drawn turned it is
        // foreshortened less than the tie needs: it stays behind (the rule errs toward the setup order, never forward).
        expect(a.pastFront).toEqual(name === 'walk-turned' ? [0, 4] : [a.pastFront[1], a.pastFront[1]]);
        expect(a.pastBehind[0]).toBe(a.pastBehind[1]);
        // Drawn in front only where the truth is in front or within the tie of the trunk.
        expect(z.filter((v, i) => v < -tie && forearmFront(orders, side)[i])).toEqual([]);
      }
    }, SLOW);
  }
});

describe('bar (2): a walk on which no forearm passes the tie writes the same motion with and without a layout', () => {
  test('the turned walk: no forearm frame passes, the motion bytes are equal; the frontal walk: forearms keyed, the legs unchanged', () => {
    const dir = tempDir();
    const on = retargeted('walk-turned', { dir: join(dir, 'on') });
    expect(on.ran.status).toBe(0);
    for (const g of on.report.drawOrder!.groups!) expect(g.frames.front).toBe(0);
    const off = retargeted('walk-turned', { dir: join(dir, 'off'), sequence: join(dir, 'on', 'walk-turned.clean.json'), layout: false, bindings: null });
    expect(off.ran.status).toBe(0);
    console.log(`  #346 bar 2 — turned walk, no forearm past the tie: motion sha256 with the layout ${sha(on.out)}, without ${sha(off.out)}`);
    expect(readFileSync(on.out, 'utf8')).toBe(readFileSync(off.out, 'utf8'));
    // The frontal walk does lean its forearms past the tie: they are keyed, and the legs keep their order.
    const fOn = retargeted('walk', { dir: join(dir, 'fon') });
    const fOff = retargeted('walk', { dir: join(dir, 'foff'), sequence: join(dir, 'fon', 'walk.clean.json'), layout: false, bindings: null });
    const n = fOn.report.frameTimes.length;
    const fronts = fOn.report.drawOrder!.groups!.map((g) => g.frames.front);
    console.log(`  #346 bar 2 — frontal walk: forearms in front on ${fronts.join(' and ')} of ${n} frames`);
    expect(Math.min(...fronts)).toBeGreaterThan(0);
    expect(legsOf(ordersOf(fOn.motion.animations.go!.drawOrder, n))).toEqual(legsOf(ordersOf(fOff.motion.animations.go!.drawOrder, n)));
  }, SLOW);
});

describe('bar (3): without the flag nothing changes', () => {
  test('a layout beside the rig and a binding in the map, no --draw-order: the motion and the report are byte for byte those with neither', () => {
    const dir = tempDir();
    const seqDir = join(dir, 'seq');
    mkdirSync(seqDir);
    const sequence = cleaned('run', seqDir);
    // The same paths for both, so the report's input paths agree: only the layout beside the rig differs.
    const run = (withLayout: boolean): { motion: string; report: string } => {
      const d = join(dir, 'same');
      rmSync(d, { recursive: true, force: true });
      const r = retargeted('run', { dir: d, sequence, flag: false, layout: withLayout, bindings: null });
      expect(r.ran.status).toBe(0);
      expect(existsSync(join(d, 'rig', 'layout.json'))).toBe(withLayout);
      return { motion: readFileSync(r.out, 'utf8'), report: readFileSync(r.reportPath, 'utf8') };
    };
    const plain = run(false);
    const withLayout = run(true);
    expect(withLayout.motion).toBe(plain.motion);
    expect(withLayout.report).toBe(plain.report);
    expect(plain.motion).not.toContain('"drawOrder"');
    // A binding in the map is read (and checked) but changes nothing without the flag.
    const b = retargeted('run', { dir: join(dir, 'bound'), sequence, flag: false });
    expect(b.ran.status).toBe(0);
    expect(readFileSync(b.out, 'utf8')).toBe(plain.motion);
  }, SLOW);
});
