import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { depthCycle, FIXTURES, LIMBS as TRUE_LIMBS, STRIDE, trueOrder, type DepthFrame, type Limb } from '../examples/walk/make-depth.ts';
import { deriveDepth, FLAT_BAND, LIMB_NAMES } from '../src/depth.ts';
import { DEPTH_SEGMENTS, personTrack, type DepthSegment, type FrameDepth, type PoseSequence } from '../src/pose.ts';
import { AWAY, drawSkeleton, FLAT, legendBox, legendScale, TOWARD } from '../tools/skeleton.ts';
import { ROOT, RIG, MAP, SLOW, tempDir, cleanup, cli, linesOf, cleaned, seqOf } from './depth-fixture.ts';

/**
 * rig-c/pose#281: derived depth per limb segment — `clean --depth walk|run`
 * writes it, tools/skeleton.ts colours the segments by it, and `retarget
 * --report` orders the limbs front to back by it (`layers`).
 *
 * The fixtures are made in 3D from joint angles (examples/walk/make-depth.ts):
 * a frontal run in place (the swinging shin kicked back to 0.41 of its length,
 * the raised thigh bringing the knee forward), a frontal walk in place (the
 * lifted foot behind), and the run seen from the side. The generator knows every
 * joint's true depth, so it is the hand-read table the derived depth is held to.
 * The bars (the card): (1) on the run, every frame whose shin reads ≤ 0.5 of its
 * rest length carries sign − (kicked back) on every stride, and the same drawing
 * cleaned as a walk carries the same signs (rig-c/pose#336: the owner's two
 * statements give one table for both gaits); (2) on the
 * side view every ratio is within 0.95–1.05, sign 0, drawn neutral; (3) the
 * report's `layers` agrees with the generator's front/back on ≥ 90 % of frames,
 * the disagreeing frames listed; (4) without `--depth` nothing changes (the
 * sha256 table against main is the PR's evidence; here, the control's bytes).
 */
const MUTANTS = join(ROOT, 'node_modules', '.cache', 'rig-pose-mutants');
/** Bar (1)'s line: a shin at or under this share of its rest length is foreshortened past doubt. */
const SHORT = 0.5;
/** Bar (3)'s line. */
const LAYERS_BAR = 0.9;

afterEach(cleanup);

/** Frame runs as text: "3–5, 9". */
const runs = (fs: readonly number[]): string => {
  const out: Array<[number, number]> = [];
  for (const f of fs) {
    const last = out[out.length - 1];
    if (last !== undefined && f === last[1] + 1) last[1] = f;
    else out.push([f, f]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
};

/** The midpoint of a segment on the rendered plate, px. */
function midpoint(seq: PoseSequence, i: number, s: DepthSegment, height: number): [number, number] {
  const j = personTrack(seq, undefined, 'fixture')[i]!;
  const [a, b] = DEPTH_SEGMENTS[s];
  const k = height / seq.height;
  return [Math.round(((j[a]!.at![0] + j[b]!.at![0]) / 2) * k), Math.round(((j[a]!.at![1] + j[b]!.at![1]) / 2) * k)];
}
const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i]);

describe('bar (1): the run\'s kicked-back shin reads away (−) on every stride, and the same drawing as a walk reads the same', () => {
  test('every frame whose shin is ≤ 0.5 of its rest length carries sign −1 under --depth run and under --depth walk; the generator\'s table agrees; drawn cool; the two files differ only in the recorded gait', () => {
    const truth = FIXTURES.run();
    const run = cleaned(truth, 'run');
    expect(run.ran.stderr).toBe('');
    expect(run.ran.status).toBe(0);
    const walk = cleaned(truth, 'walk');
    expect(walk.ran.status).toBe(0);
    const sr = seqOf(run.text);
    const sw = seqOf(walk.text);
    expect(JSON.parse(run.text).spec).toBe('rig-pose-sequence/1.2');
    expect(sr.cleaned!.params.depth).toEqual({ gait: 'run' });
    const P = STRIDE.run;
    const table: string[] = ['| frame | stride | shin | ratio | --depth run | --depth walk | generator |', '| --- | --- | --- | --- | --- | --- | --- |'];
    const perStride = new Map<string, number>();
    let short = 0;
    for (const side of ['r', 'l'] as const) {
      const s = `${side}_shin` as DepthSegment;
      sr.frames.forEach((f, i) => {
        const d = f.depth![s]!;
        if (d.ratio > SHORT) return;
        short++;
        const stride = Math.floor(i / P);
        perStride.set(`${side} ${stride}`, (perStride.get(`${side} ${stride}`) ?? 0) + 1);
        table.push(`| ${i} | ${stride} | ${s} | ${d.ratio.toFixed(3)} | ${d.sign} | ${sw.frames[i]!.depth![s]!.sign} | ${truth[i]!.truth[s].sign} |`);
        expect(d.sign).toBe(-1);
        expect(sw.frames[i]!.depth![s]!.sign).toBe(-1);
        expect(truth[i]!.truth[s].sign).toBe(-1);
        // Drawn: the shin cool under either gait.
        const [x, y] = midpoint(sr, i, s, 480);
        expect(same(drawSkeleton(personTrack(sr, undefined, 'fixture')[i]!, sr, { height: 480, minScore: 0.3 }, f.depth).get(x, y), AWAY)).toBe(true);
        expect(same(drawSkeleton(personTrack(sw, undefined, 'fixture')[i]!, sw, { height: 480, minScore: 0.3 }, sw.frames[i]!.depth).get(x, y), AWAY)).toBe(true);
      });
    }
    console.log(`  #281 bar 1 — the run's shins at ratio ≤ ${SHORT} (${short} shin-frames):\n${table.join('\n')}`);
    // #336: one table for both gaits — the walk's file is the run's but for the gait it records.
    expect(walk.text).toBe(run.text.replace(/("depth": \{\s*"gait": )"run"/, '$1"walk"'));
    expect(walk.text).not.toBe(run.text);
    // Every stride of each leg has such frames, and the smallest ratio is the card's 0.41.
    for (const side of ['r', 'l']) for (let k = 0; k < 3; k++) expect(perStride.get(`${side} ${k}`) ?? 0).toBeGreaterThan(0);
    const least = Math.min(...sr.frames.flatMap((f) => [f.depth!.r_shin!.ratio, f.depth!.l_shin!.ratio]));
    expect(least).toBeGreaterThan(0.4);
    expect(least).toBeLessThan(0.42);
  });

  test('the walk: the lifted foot goes behind (#336), and every shin the generator says is away reads − (and none reads +)', () => {
    const truth = FIXTURES.walk();
    const w = cleaned(truth, 'walk');
    expect(w.ran.status).toBe(0);
    const seq = seqOf(w.text);
    const away: number[] = [];
    for (const side of ['r', 'l'] as const) {
      const s = `${side}_shin` as DepthSegment;
      seq.frames.forEach((f, i) => {
        expect(f.depth![s]!.sign).not.toBe(1);
        expect(truth[i]!.truth[s].sign).not.toBe(1);
        if (truth[i]!.truth[s].sign === -1) {
          away.push(i);
          expect(f.depth![s]!.sign).toBe(-1);
          // Only a lifted leg's shin leans: the supporting leg stays inside the band.
          expect(truth[i]!.lifted).toContain(side);
        }
      });
    }
    console.log(`  #336 walk: ${away.length} shin-frames the generator draws away from the camera (the lifted foot behind), every one read −`);
    expect(away.length).toBeGreaterThan(20);
  });

  test('from behind the same run reads the other way: the trunk faces away, so the kicked-back shin comes toward the camera', () => {
    const truth = depthCycle('run', 'back', 1);
    const seq = seqOf(cleaned(truth, 'run').text);
    let n = 0;
    seq.frames.forEach((f, i) => {
      for (const s of ['r_shin', 'l_shin'] as const) {
        if (f.depth![s]!.ratio > SHORT) continue;
        n++;
        expect(f.depth![s]!.sign).toBe(1);
        expect(truth[i]!.truth[s].sign).toBe(1);
      }
    });
    expect(n).toBeGreaterThan(0);
  });
});

describe('bar (2): the side view is flat', () => {
  test('every ratio within 0.95–1.05, every sign 0, every depth segment drawn neutral (no warm or cool pixel on any frame)', () => {
    const truth = FIXTURES.side();
    const c = cleaned(truth, 'run');
    expect(c.ran.status).toBe(0);
    const seq = seqOf(c.text);
    const track = personTrack(seq, undefined, 'fixture');
    let lo = Infinity;
    let hi = -Infinity;
    let n = 0;
    seq.frames.forEach((f, i) => {
      const plate = drawSkeleton(track[i]!, seq, { height: 480, minScore: 0.3 }, f.depth);
      for (const s of Object.keys(DEPTH_SEGMENTS) as DepthSegment[]) {
        const d = f.depth![s]!;
        n++;
        lo = Math.min(lo, d.ratio);
        hi = Math.max(hi, d.ratio);
        expect(d.sign).toBe(0);
      }
      // Drawn: no warm or cool pixel anywhere outside the legend, and the limbs neutral (a side view overlaps the two
      // sides, so a joint's disc may cover a segment's midpoint; the whole plate is read instead).
      const [lx, ly, lw, lh] = legendBox(legendScale(480), false);
      let flat = 0;
      let coloured = 0;
      for (let y = 0; y < plate.height; y++) for (let x = 0; x < plate.width; x++) {
        if (x >= lx && x < lx + lw && y >= ly && y < ly + lh) continue;
        const c = plate.get(x, y);
        if (same(c, TOWARD) || same(c, AWAY)) coloured++;
        else if (same(c, FLAT)) flat++;
      }
      expect(coloured).toBe(0);
      expect(flat).toBeGreaterThan(0);
    });
    console.log(`  #281 bar 2 — side view: ${n} segment-frames, ratio ${lo.toFixed(3)}–${hi.toFixed(3)}, every sign 0`);
    expect(lo).toBeGreaterThanOrEqual(FLAT_BAND[0]);
    expect(hi).toBeLessThanOrEqual(FLAT_BAND[1]);
  }, SLOW);
});

interface Layer {
  frame: number;
  t: number;
  order: Limb[][];
  depth: Partial<Record<Limb, number>>;
}
/** Bar (3)'s reading: the frames whose report order contradicts the generator's on some pair it orders. */
function disagreements(truth: DepthFrame[], layers: Layer[]): string[] {
  const out: string[] = [];
  layers.forEach((l, i) => {
    const pos = new Map<Limb, number>();
    l.order.forEach((g, k) => g.forEach((x) => pos.set(x, k)));
    const wrong: string[] = [];
    const names = Object.keys(TRUE_LIMBS) as Limb[];
    for (let a = 0; a < names.length; a++) for (let b = a + 1; b < names.length; b++) {
      const [A, B] = [names[a]!, names[b]!];
      const t = trueOrder(truth[i]!, A, B);
      if (t === 0) continue;
      const d = Math.sign(pos.get(B)! - pos.get(A)!);
      if (d !== t) wrong.push(`${A}/${B}: generator ${t > 0 ? A : B} in front by ${Math.abs(truth[i]!.limb[A] - truth[i]!.limb[B]).toFixed(1)} px, derived ${d === 0 ? 'tied' : `${d > 0 ? A : B} in front`} (${l.depth[A]} vs ${l.depth[B]})`);
    }
    if (wrong.length > 0) out.push(`frame ${i}: ${wrong.join('; ')}`);
  });
  return out;
}

describe('bar (3): retarget --report orders the limbs front to back (layers), and the order agrees with the generator', () => {
  for (const name of ['run', 'walk'] as const) {
    test(`${name}: layers on every frame, ≥ 90 % agreeing with the generator, the rest listed; a DEPTH line`, () => {
      const dir = tempDir();
      const truth = FIXTURES[name]();
      const c = cleaned(truth, name, dir);
      expect(c.ran.status).toBe(0);
      const report = join(dir, 'report.json');
      const r = cli(['retarget', '--rig', RIG, '--map', MAP, '--sequence', c.path, '--out', join(dir, 'm.json'), '--name', name, '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const line = linesOf(r, 'DEPTH');
      expect(line).toHaveLength(1);
      expect(line[0]).toMatch(new RegExp(`^DEPTH  layers from the sequence's derived depth \\(clean --depth ${name}\\): the limbs ordered front to back on ${truth.length} of ${truth.length} frame\\(s\\); in front alone: r_arm \\d+, l_arm \\d+, r_leg \\d+, l_leg \\d+; tied in front on \\d+ \\(the report's layers\\)$`));
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { layers: Layer[]; frameTimes: number[] };
      expect(rep.layers).toHaveLength(truth.length);
      rep.layers.forEach((l, i) => {
        expect(l.frame).toBe(i);
        expect(l.t).toBe(rep.frameTimes[i]!);
        expect(l.order.flat().sort()).toEqual([...LIMB_NAMES].sort());
      });
      const bad = disagreements(truth, rep.layers);
      const share = 1 - bad.length / truth.length;
      console.log(`  #281 bar 3 — ${name}: layers agree with the generator on ${truth.length - bad.length} of ${truth.length} frames (${(100 * share).toFixed(1)} %)${bad.length > 0 ? `; disagreeing:\n    ${bad.join('\n    ')}` : ''}`);
      expect(share).toBeGreaterThanOrEqual(LAYERS_BAR);
    }, SLOW);
  }
});

describe('mutants: the sign rule and the layers\' depth, each making its bar red', () => {
  const MUTS = [
    { name: 'the shin forward (#281\'s swapped walk sign, for every gait)', from: "if (kind === 'shin') sense = -1;", to: "if (kind === 'shin') sense = 1;", bar: 1 },
    { name: 'the facing ignored (forward always toward the camera)', from: "const sign = (r < FLAT_BAND[0] ? face * sense : 0) as -1 | 0 | 1;", to: "const sign = (r < FLAT_BAND[0] ? sense : 0) as -1 | 0 | 1;", bar: 1 },
    { name: 'the upper arm forward always (no opposition)', from: "sense = own === null || opp === null || Math.min(own, opp) >= FLAT_BAND[0] || own === opp ? 1 : opp < own ? 1 : -1;", to: 'sense = 1;', bar: 3 },
  ];
  for (const mu of MUTS) {
    test(`mutant: ${mu.name}`, async () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm281-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        const path = join(d, 'src', 'depth.ts');
        const src = readFileSync(path, 'utf8');
        expect(src.split(mu.from)).toHaveLength(2);
        writeFileSync(path, src.replace(mu.from, mu.to));
        const m = (await import(path)) as { deriveDepth: typeof deriveDepth; layersOf: (j: unknown, d: FrameDepth) => { order: Limb[][]; depth: Partial<Record<Limb, number>> } };
        if (mu.bar === 1) {
          // Bar (1) on the run (or, for the facing, from behind): some shin at ≤ 0.5 reads against the generator.
          const truth = mu.name.includes('facing') ? depthCycle('run', 'back', 1) : FIXTURES.run();
          const seq = seqOf(cleaned(truth, null).text);
          const track = personTrack(seq, undefined, 'fixture');
          const dd = m.deriveDepth(track);
          const wrong = dd.frames.flatMap((f, i) => (['r_shin', 'l_shin'] as const).filter((s) => f[s]!.ratio <= SHORT && f[s]!.sign !== truth[i]!.truth[s].sign).map((s) => `${i} ${s}`));
          console.log(`  #281 mutant "${mu.name}": ${wrong.length} shin-frames at ratio ≤ ${SHORT} read against the generator (frames ${runs([...new Set(wrong.map((w) => Number(w.split(' ')[0])))])})`);
          expect(wrong.length).toBeGreaterThan(0);
        } else {
          const truth = FIXTURES.run();
          const seq = seqOf(cleaned(truth, null).text);
          const track = personTrack(seq, undefined, 'fixture');
          const dd = m.deriveDepth(track);
          const layers = track.map((j, i) => ({ frame: i, t: 0, ...m.layersOf(j, dd.frames[i]!) }));
          const bad = disagreements(truth, layers);
          console.log(`  #281 mutant "${mu.name}": layers agree on ${truth.length - bad.length} of ${truth.length} frames`);
          expect(1 - bad.length / truth.length).toBeLessThan(LAYERS_BAR);
        }
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);
  }
});
