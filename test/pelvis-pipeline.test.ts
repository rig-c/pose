import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { writePelvisFixture } from '../examples/walk/make-pelvis.ts';
import {
  ROOT,
  RIG,
  MUTANTS,
  SLOW,
  N,
  made,
  tempDir,
  cli,
  linesOf,
  pelvisMap,
  type Pipeline,
  pipeline,
  pp,
  drawn,
  band,
  bars,
} from './pelvis-pipeline-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('rig-pose pelvis → clean → retarget on the walk with a drawn pelvis tilt', () => {
  test('drawn, read by silhouette: the posed pelvis swings ≥ 0.5 of the drawn swing and correlates ≥ 0.7 with it; the control without the track does not', () => {
    const run = pipeline('drawn', 'silhouette');
    expect(run.read!.stderr).toBe('');
    expect(run.read!.status).toBe(0);
    expect(run.clean.status).toBe(0);
    expect(linesOf(run.clean, 'PELVIS')[0]).toStartWith('PELVIS pelvisTilt (silhouette) smoothed as its own track over 5 frames (the legs\' window), circular, on the 24 of 24 frame(s)');
    expect(run.retarget.stderr).toBe('');
    expect(run.retarget.status).toBe(0);
    const line = linesOf(run.retarget, 'PELVIS:');
    expect(line).toHaveLength(1);
    expect(line[0]).toMatch(/^PELVIS: from silhouette, swing \d+\.\d\d° \(bone "hip", chain "pelvis"; all 24 frames from the track\)$/);
    const b = bars(run.build, drawn());
    expect(b.ratio).toBeGreaterThanOrEqual(0.5);
    expect(b.r).toBeGreaterThanOrEqual(0.7);
    const report = JSON.parse(readFileSync(join(run.dir, 'report.json'), 'utf8')) as { pelvis: Record<string, unknown> };
    expect(report.pelvis).toMatchObject({ source: 'silhouette', trackSource: 'silhouette', bone: 'hip', chain: 'pelvis', track: 24, hipLine: 0, declined: [] });

    const control = pipeline('drawn', null);
    expect(control.retarget.status).toBe(0);
    expect(linesOf(control.retarget, 'PELVIS:')[0]).toMatch(/^PELVIS: from hip line \(no track\), swing \d+\.\d\d° \(bone "hip", chain "pelvis"; every frame from r_hip → l_hip\)$/);
    const c = bars(control.build, drawn());
    expect(c.ratio).toBeLessThan(0.5);
  }, SLOW);

  /**
   * rig-c/pose#295: POSTURE reads the tilt off the track the pelvis was keyed from, and its sway says what the
   * track's turn carries. The bars (the card): the tilt line's reference is the track's swing within 1° and names
   * the track; the sway line states that the turn includes the pelvis track. The control — the same frames with no
   * track — reads the hip line, which misses the track's swing by more than 1°, and prints no carry line.
   */
  test('POSTURE reads the tilt from the track and names it; the sway states that the rig\'s turn includes the pelvis track (#295)', () => {
    const run = pipeline('drawn', 'silhouette');
    expect(run.retarget.status).toBe(0);
    const tilt = (doc: string) => (JSON.parse(readFileSync(doc, 'utf8')) as { frames: Array<{ pelvisTilt: number }> }).frames.map((f) => f.pelvisTilt);
    const swing = pp(tilt(run.cleaned));
    const posture = linesOf(run.retarget, 'POSTURE');
    const t = /^POSTURE hip tilt range \(chain "pelvis", r_hip → l_hip, Spine degrees\): reference (\d+\.\d)° from silhouette \([^;]*; all 24 frames from the track\), rig /.exec(posture[0]!);
    expect(t).not.toBeNull();
    expect(Math.abs(Number(t![1]) - swing)).toBeLessThanOrEqual(1);
    const report = JSON.parse(readFileSync(join(run.dir, 'report.json'), 'utf8')) as { posture: { tilt: { reference: { range: number } }; tiltTrack: unknown; sway: { reference: { range: number }; rig: { range: number }; carried: { bone: string; origins: string[]; carry: number; trunk: { range: number } } } } };
    expect(Math.abs(report.posture.tilt.reference.range - swing)).toBeLessThanOrEqual(1);
    expect(report.posture.tiltTrack).toEqual({ source: 'silhouette', frames: 24, declined: [] });
    expect(posture[1]).toStartWith('POSTURE sway, x-range of mid_hip − mid_shoulder: ');
    expect(posture[2]).toMatch(/^POSTURE sway: the rig's \d+\.\d units include the pelvis track's turn — bone "hip" \(keyed from silhouette\) carries "chest" over \d+\.\d units of x; the trunk alone \(mid_shoulder about that origin\) \d+\.\d units — rig\/reference \d\.\d{3} in units$/);
    const c = report.posture.sway.carried;
    expect(c).toMatchObject({ bone: 'hip', origins: ['chest'] });
    // The carry is what moved the rig's sway past the reference's: taken out, the trunk alone is below it.
    expect(report.posture.sway.rig.range / report.posture.sway.reference.range).toBeGreaterThan(1.5);
    expect(c.trunk.range).toBeLessThan(report.posture.sway.reference.range);

    const control = pipeline('drawn', null);
    expect(control.retarget.status).toBe(0);
    const cp = linesOf(control.retarget, 'POSTURE');
    const ct = /reference (\d+\.\d)° \(/.exec(cp[0]!);
    expect(ct).not.toBeNull();
    expect(Math.abs(Number(ct![1]) - swing)).toBeGreaterThan(1);
    expect(cp.join('\n')).not.toContain('from the track');
    expect(cp.some((l) => l.startsWith('POSTURE sway: the rig'))).toBe(false);
  }, SLOW);

  test('covered, read by the waistband: the posed pelvis correlates ≥ 0.7 with the band\'s edge', () => {
    const run = pipeline('covered', 'waistband');
    expect(run.read!.status).toBe(0);
    expect(run.retarget.status).toBe(0);
    expect(linesOf(run.retarget, 'PELVIS:')[0]).toStartWith('PELVIS: from waistband, swing ');
    const b = bars(run.build, band());
    expect(b.r).toBeGreaterThanOrEqual(0.7);
    expect(b.ratio).toBeGreaterThanOrEqual(0.5);
  }, SLOW);

  for (const v of ['dithered', 'dithered-edge'] as const) {
    test(`rig-c/pose#293 ${v}: the waistband reads ≥ 90% of the frames and the posed pelvis swings ≥ 0.5× the band's edge and correlates ≥ 0.7 with it`, () => {
      const run = pipeline(v, 'waistband');
      expect(run.read!.stderr).toBe('');
      expect(run.read!.status).toBe(0);
      const tilt = (JSON.parse(readFileSync(run.pelvisSeq!, 'utf8')) as { frames: Array<{ pelvisTilt: number | null }> }).frames.map((f) => f.pelvisTilt);
      expect(tilt.filter((t) => t !== null).length).toBeGreaterThanOrEqual(0.9 * N);
      expect(linesOf(run.read!, 'PELVIS')[0]).toContain('of the frames read, 24 through the 5×5 window mean');
      if (v === 'dithered-edge') expect(linesOf(run.read!, 'PELVIS')[0]).toContain('24 with the colour found below the hips');
      expect(run.retarget.status).toBe(0);
      expect(linesOf(run.retarget, 'PELVIS:')[0]).toStartWith('PELVIS: from waistband, swing ');
      const b = bars(run.build, band());
      expect(b.ratio).toBeGreaterThanOrEqual(0.5);
      expect(b.r).toBeGreaterThanOrEqual(0.7);
    }, SLOW);
  }

  test('mutants (rig-c/pose#293): without the window mean the dithered band reads no frame; without the patches below the hips the band under hips on its edge reads none', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      const cases = [
        { name: 'no-mean', from: 'for (const isMean of [false, true])', to: 'for (const isMean of [false])', variant: 'dithered' as const },
        { name: 'no-below', from: 'for (const below of [0, r, 2 * r])', to: 'for (const below of [0])', variant: 'dithered-edge' as const },
      ];
      for (const m of cases) {
        const src = readFileSync(join(ROOT, 'src', 'pelvis.ts'), 'utf8');
        expect(src.split(m.from)).toHaveLength(2);
        const dir = join(d, m.name);
        cpSync(join(ROOT, 'src'), join(dir, 'src'), { recursive: true });
        writeFileSync(join(dir, 'src', 'pelvis.ts'), src.replace(m.from, m.to));
        cpSync(join(ROOT, 'cli.ts'), join(dir, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(dir, 'package.json'));
        const run = pipeline(m.variant, 'waistband', tempDir(), join(dir, 'cli.ts'));
        expect(run.read!.status).toBe(0);
        expect(linesOf(run.read!, 'PELVIS')[0]).toStartWith('PELVIS waistband read none of the 24 frame(s)');
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('masked: no frame is read, the PELVIS line names the hip line, and the motion is the no-track run\'s byte for byte', () => {
    const run = pipeline('masked', 'silhouette');
    expect(run.read!.status).toBe(0);
    expect(linesOf(run.read!, 'DECLINED')[0]).toStartWith('DECLINED frames 0–23 (24): no straight edge spans the hips');
    expect(run.retarget.status).toBe(0);
    expect(linesOf(run.retarget, 'PELVIS:')[0]).toMatch(/^PELVIS: from hip line \(the silhouette track read none of the 24 frames\), swing \d+\.\d\d° \(bone "hip", chain "pelvis"; every frame from r_hip → l_hip\)$/);
    const control = pipeline('masked', null);
    expect(readFileSync(run.motion, 'utf8')).toBe(readFileSync(control.motion, 'utf8'));
  }, SLOW);

  test('determinism: a second run writes the same bytes — sequence, cleaned sequence, motion and output', () => {
    const a = pipeline('drawn', 'silhouette');
    const b = pipeline('drawn', 'silhouette');
    for (const k of ['pelvisSeq', 'cleaned', 'motion'] as const) expect(readFileSync(b[k]!, 'utf8')).toBe(readFileSync(a[k]!, 'utf8'));
    const out = (p: Pipeline) => [p.read!.stdout, p.clean.stdout, p.retarget.stdout].join('\n').split(p.dir).join('<dir>');
    expect(out(b)).toBe(out(a));
  }, SLOW);

  test('the hand keys set pelvisSource "keys", and retarget names them', () => {
    const dir = tempDir();
    const fx = writePelvisFixture(join(dir, 'fixture'), 'masked');
    const keys = join(dir, 'keys.json');
    writeFileSync(keys, JSON.stringify({ spec: 'rig-pose-pelvis-keys/1', keys: [{ frame: 0, deg: 0 }, { frame: 6, deg: 15 }, { frame: 18, deg: -15 }, { frame: 23, deg: -3.75 }] }));
    const seq = join(dir, 'pose.pelvis.json');
    const r = cli(['pelvis', '--pose', fx.pose, '--pelvis-keys', keys, '--out', seq]);
    expect(r.status).toBe(0);
    expect(JSON.parse(readFileSync(seq, 'utf8')).pelvisSource).toBe('keys');
    const cleaned = join(dir, 'pose.clean.json');
    expect(cli(['clean', '--pose', seq, '--out', cleaned, '--loop', '--hold', 'off']).status).toBe(0);
    const rt = cli(['retarget', '--rig', RIG, '--map', pelvisMap(dir), '--sequence', cleaned, '--out', join(dir, 'm.json'), '--name', 'walk', '--build', join(dir, 'build')]);
    expect(rt.status).toBe(0);
    expect(linesOf(rt, 'PELVIS:')[0]).toStartWith('PELVIS: from keys, swing ');
  }, SLOW);

  test('a track and a map without a pelvis chain: the PELVIS line says nothing is keyed; refusals and usage errors by name', () => {
    const dir = tempDir();
    const fx = writePelvisFixture(join(dir, 'fixture'), 'drawn');
    const seq = join(dir, 'pose.pelvis.json');
    expect(cli(['pelvis', '--pose', fx.pose, '--frames', fx.frames, '--out', seq]).status).toBe(0);
    const cleaned = join(dir, 'pose.clean.json');
    expect(cli(['clean', '--pose', seq, '--out', cleaned, '--loop', '--hold', 'off']).status).toBe(0);
    const rt = cli(['retarget', '--rig', RIG, '--map', join(ROOT, 'examples', 'walk', 'map.json'), '--sequence', cleaned, '--out', join(dir, 'm.json'), '--name', 'walk']);
    expect(rt.status).toBe(0);
    expect(linesOf(rt, 'PELVIS:')).toEqual(['PELVIS: not keyed — the sequence carries a silhouette track (24 of 24 frames read) and the map has no pelvis chain (one bone, joints r_hip → l_hip); no bone turns with the pelvis']);
    // Twice, or after clean: refused, nothing written.
    const again = cli(['pelvis', '--pose', cleaned, '--frames', fx.frames, '--out', join(dir, 'x.json')]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain('FAIL  PELVIS_AFTER_CLEAN: ');
    expect(again.stderr).toContain('FAIL  PELVIS_TRACK: ');
    // The frame count must match.
    const few = join(dir, 'few');
    mkdirSync(few);
    cpSync(join(fx.frames, 'f00.png'), join(few, 'f00.png'));
    const short = cli(['pelvis', '--pose', fx.pose, '--frames', few, '--out', join(dir, 'y.json')]);
    expect(short.status).toBe(1);
    expect(short.stderr).toContain(`FAIL  PELVIS_FRAMES: --frames ${few} holds 1 PNG file(s) and ${fx.pose} 24 frame(s)`);
    // Usage: exactly one of --frames and --pelvis-keys; --mode only with the frames.
    expect(cli(['pelvis', '--pose', fx.pose, '--out', join(dir, 'z.json')]).status).toBe(2);
    expect(cli(['pelvis', '--pose', fx.pose, '--out', join(dir, 'z.json'), '--frames', fx.frames, '--pelvis-keys', 'k.json']).status).toBe(2);
    expect(cli(['pelvis', '--pose', fx.pose, '--out', join(dir, 'z.json'), '--frames', fx.frames, '--mode', 'hem']).stderr).toContain('--mode is "hem"; it must be silhouette or waistband or below-cover');
  }, SLOW);

  test('mutant: the reader\'s right-to-left sense flipped makes the drawn walk\'s correlation negative (the bar is signed)', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'pelvis.ts');
      const before = readFileSync(path, 'utf8');
      const from = 'lHip[0] >= rHip[0] ? [1, m] : [-1, -m]';
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'lHip[0] >= rHip[0] ? [1, -m] : [-1, m]'));
      const run = pipeline('drawn', 'silhouette', tempDir(), join(d, 'cli.ts'));
      expect(run.retarget.status).toBe(0);
      expect(bars(run.build, drawn()).r).toBeLessThan(-0.7);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
