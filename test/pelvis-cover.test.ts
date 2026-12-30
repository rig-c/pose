import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bandTilt, drawFrame, pelvisTilt, variantCycle, writePelvisFixture } from '../examples/walk/make-pelvis.ts';
import { CUE_SPREAD, readPelvis } from '../src/pelvis.ts';
import { readPoseSequence } from '../src/pose.ts';
import { ROOT, MUTANTS, SLOW, N, made, tempDir, cli, linesOf, pipeline, drawn, band, bars } from './pelvis-pipeline-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

/**
 * rig-c/pose#318: the waistband is read at its top edge. Two variants of #293's dithered band: `dithered-fold`, a fold
 * of darker cloth below a line turned 15° from the band on every fourth frame, and `dithered-strip`, a thin two-line
 * strip at the band's top (a second ink line under the top edge across half the hips). The bars (the card): every frame
 * read is within 3° of the band's edge, or declined by name, and the retargeted swing is within 1.5× of the band's.
 * Two mutants: without the climb to the band's top the strip reads the stair between its lines; without the test for an
 * edge cutting across the band the fold frame it declines reads the fold.
 */
describe('the band\'s top edge (rig-c/pose#318)', () => {
  /** The waistband's reading of each frame of a variant against the band's edge: errors of the frames read, declines by kind. */
  function readAll(v: 'dithered-fold' | 'dithered-strip') {
    const cycle = variantCycle(v);
    const seq = readPoseSequence(readFileSync(writePelvisFixture(tempDir(), v).pose, 'utf8'), 'fixture');
    const errs: number[] = [];
    const declined: Array<[number, string]> = [];
    let raised = 0;
    cycle.forEach((f, i) => {
      const r = readPelvis(drawFrame(f, v), seq.frames[i]!.people[0]!.joints, 'waistband');
      if ('tilt' in r) {
        errs.push(Math.abs(r.tilt - bandTilt(f.phi)));
        if (r.raised !== undefined) raised++;
      } else declined.push([i, r.kind]);
    });
    return { errs, declined, raised };
  }

  test('the fold: every frame read within 3° of the band; the one whose edge cuts across the band is declined by name', () => {
    const { errs, declined } = readAll('dithered-fold');
    expect(errs).toHaveLength(23);
    expect(Math.max(...errs)).toBeLessThan(3);
    expect(declined).toEqual([[18, 'edge leaves the band']]);
  });

  test('the thin strip: every frame read within 3° of the band, read at the strip\'s top line; the rest declined by name', () => {
    const { errs, declined, raised } = readAll('dithered-strip');
    expect(errs.length).toBeGreaterThanOrEqual(12);
    expect(Math.max(...errs)).toBeLessThan(3);
    expect(raised).toBeGreaterThanOrEqual(10);
    for (const [, kind] of declined) expect(kind).toBe('waistband edge too short');
  });

  for (const v of ['dithered-fold', 'dithered-strip'] as const) {
    test(`${v}: the posed pelvis swings within 1.5× of the band's edge and correlates ≥ 0.7 with it; the PELVIS line names the band's top read above the colour's edge`, () => {
      const run = pipeline(v, 'waistband');
      expect(run.read!.stderr).toBe('');
      expect(run.read!.status).toBe(0);
      expect(linesOf(run.read!, 'PELVIS')[0]).toContain('with the band\'s top read above the colour\'s edge in some columns');
      expect(run.retarget.status).toBe(0);
      const b = bars(run.build, band());
      expect(b.ratio).toBeGreaterThanOrEqual(1 / 1.5);
      expect(b.ratio).toBeLessThanOrEqual(1.5);
      expect(b.r).toBeGreaterThanOrEqual(0.7);
    }, SLOW);
  }

  test('mutants: without the climb to the band\'s top the strip reads a frame > 3° off; without the across-the-band test the fold does', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm318-'));
    try {
      const cases = [
        { name: 'no-top', from: 'const raised = toBandTop(f, tops, g, top, colourAt);', to: 'const raised = 0;', variant: 'dithered-strip' as const },
        { name: 'no-across', from: 'const off = notTheBand(f, fit, tops, top, colourAt);', to: 'const off = null;', variant: 'dithered-fold' as const },
      ];
      for (const m of cases) {
        const src = readFileSync(join(ROOT, 'src', 'pelvis.ts'), 'utf8');
        expect(src.split(m.from)).toHaveLength(2);
        const dir = join(d, m.name);
        cpSync(join(ROOT, 'src'), join(dir, 'src'), { recursive: true });
        writeFileSync(join(dir, 'src', 'pelvis.ts'), src.replace(m.from, m.to));
        cpSync(join(ROOT, 'cli.ts'), join(dir, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(dir, 'package.json'));
        const out = tempDir();
        const fx = writePelvisFixture(join(out, 'fixture'), m.variant);
        const seq = join(out, 'pose.pelvis.json');
        const r = cli(['pelvis', '--pose', fx.pose, '--frames', fx.frames, '--mode', 'waistband', '--out', seq], join(dir, 'cli.ts'));
        expect(r.status).toBe(0);
        const tilt = (JSON.parse(readFileSync(seq, 'utf8')) as { frames: Array<{ pelvisTilt: number | null }> }).frames.map((f) => f.pelvisTilt);
        const errs = tilt.flatMap((t, i) => (t === null ? [] : [Math.abs(t - band()[i]!)]));
        expect(Math.max(...errs)).toBeGreaterThan(3);
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

/**
 * rig-c/pose#342: a garment hanging over the waistband hides it. `sweater`: shorts turned with the drawn pelvis (−15·sin φ)
 * under a sweater whose hem hangs level over the shorts' top. The bars (the card): the below-cover reader recovers the drawn
 * tilt from the shorts' hem and where the legs leave them; the band-top reader does not (it reads the level cover or
 * declines). Where an uncovered band and the hem disagree beyond the stated spread (`covered`: the band turned, the hem
 * level), the frame is declined by name.
 */
describe('the pelvis below the cover (rig-c/pose#342)', () => {
  test('sweater: below-cover reads every frame within 1.5° of the drawn pelvis, from the hem and the thigh roots; the band-top reader recovers none of it', () => {
    const cycle = variantCycle('sweater');
    const seq = readPoseSequence(readFileSync(writePelvisFixture(tempDir(), 'sweater').pose, 'utf8'), 'fixture');
    const errs: number[] = [];
    const band: number[] = [];
    cycle.forEach((f, i) => {
      const plate = drawFrame(f, 'sweater');
      const j = seq.frames[i]!.people[0]!.joints;
      const r = readPelvis(plate, j, 'below-cover');
      if (!('tilt' in r)) throw new Error(`frame ${i} declined: ${r.why}`);
      expect(r.cues!.hem).not.toBeNull();
      expect(r.cues!.roots).not.toBeNull();
      expect(r.cues!.band === null || r.cues!.band === 'covered').toBe(true);
      errs.push(Math.abs(r.tilt - pelvisTilt(f.phi)));
      const w = readPelvis(plate, j, 'waistband');
      if ('tilt' in w) band.push(w.tilt);
    });
    expect(Math.max(...errs)).toBeLessThan(1.5);
    // The band-top reader reads the sweater's level hem where it reads at all: not the drawn ±15°.
    for (const t of band) expect(Math.abs(t)).toBeLessThan(1);
  });

  test('covered: an uncovered band is a cue; where it and the level hem differ by more than the spread the frame is declined by name', () => {
    const cycle = variantCycle('covered');
    const seq = readPoseSequence(readFileSync(writePelvisFixture(tempDir(), 'covered').pose, 'utf8'), 'fixture');
    const kinds = cycle.map((f, i) => {
      const r = readPelvis(drawFrame(f, 'covered'), seq.frames[i]!.people[0]!.joints, 'below-cover');
      if ('tilt' in r) {
        expect(typeof r.cues!.band).toBe('number');
        const fitted = [r.cues!.hem, r.cues!.band].filter((v): v is number => typeof v === 'number');
        expect(Math.max(...fitted) - Math.min(...fitted)).toBeLessThanOrEqual(CUE_SPREAD);
        return 'read';
      }
      return r.kind;
    });
    expect(kinds[0]).toBe('cues disagree');
    expect(kinds[12]).toBe('cues disagree');
    for (const k of kinds) expect(['read', 'cues disagree']).toContain(k);
  });

  test('sweater, below-cover → clean → retarget: the posed pelvis swings within 1.5× of the drawn one and correlates ≥ 0.7; a CUES line per frame', () => {
    const run = pipeline('sweater', 'below-cover');
    expect(run.read!.stderr).toBe('');
    expect(run.read!.status).toBe(0);
    expect(linesOf(run.read!, 'CUES')).toHaveLength(N);
    expect(linesOf(run.read!, 'CUES')[0]).toMatch(/^CUES frame 0: hem [+-]\d+\.\d\d°, roots [+-]\d+\.\d\d°, band (covered|not read), hips [+-]\d+\.\d\d° \(not fitted\) → [+-]\d+\.\d\d°; hips sign [+−0], fit sign [+−0]$/);
    expect(run.retarget.status).toBe(0);
    const b = bars(run.build, drawn());
    expect(b.ratio).toBeGreaterThanOrEqual(1 / 1.5);
    expect(b.ratio).toBeLessThanOrEqual(1.5);
    expect(b.r).toBeGreaterThanOrEqual(0.7);
  }, SLOW);
});
