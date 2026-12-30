import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { figureScaleLines } from '../src/figurescale.ts';
import { readFigureScaleRecord, writeFigureScaleRecord } from '../src/figurescalerecord.ts';
import { readPoseSequence, writePoseSequence, type PoseSequence } from '../src/pose.ts';
import { ROOT, fixture, steps, measure, warns, reread, params, clean, recordOf, roundTrip, tiedMinimum, tiedMaximum } from './figurescale-fixtures.ts';

/** #404: valid reader inputs, planted advisory warnings, and their controls. */
test('planted scale drift warns with measured extrema and leaves cleaning and camera alone', () => {
  const seq = fixture(steps(0.75));
  const c = clean(seq, params);
  const r = c.figureScale;
  expect(r).toEqual({ source: 'measured', method: 'trunk-median-5', minScore: .3, threshold: .1, referencePx: 100, scale: [null, null, ...Array<number>(6).fill(.75), ...Array<number>(6).fill(1), null, null], minFrame: 2, maxFrame: 8, variation: .25 });
  expect(c.seq.camera).toBeUndefined();
  const declared = clean(fixture(steps(.75), true), params);
  expect(c.seq.frames).toEqual(declared.seq.frames);
  expect(declared.figureScale).toEqual(r);
  expect(c.figureScale).toEqual(measure(seq));
  expect(figureScaleLines(measure(seq), false).join('\n')).toContain('scale 0.750000 at frame 2 (min) to 1.000000 at frame 8 (max)');
  const warning = figureScaleLines(measure(seq), false)[1]!;
  for (const text of ['CAMERA_UNDECLARED WARN', '25.0000%', '10.0%', 'declare camera', 'zoom can read as motion', 'foreshortening']) expect(warning).toContain(text);
  expect(warning).toContain('declare camera before clean (acquisition → camera declaration → clean)');
  expect(warning).not.toContain('scan →');
  expect(warns(fixture(steps(.75), true))).toBe(false);
});

test.each([.90001, .9, .89999])('strict 10%% boundary at minimum %s, before formatting', (min) => {
  const seq = fixture(steps(min));
  expect(warns(seq)).toBe(min < .9);
  expect(measure(seq).variation).toBeCloseTo(1 - min, 14);
});

test('a rigid translating and turning trunk stays steady', () => {
  const seq = fixture(Array<number>(16).fill(1));
  seq.frames.forEach((f, i) => {
    for (const j of Object.values(f.people[0]!.joints)) {
      if (j.at === undefined) continue;
      const [x, y] = j.at; const a = i * .2;
      j.at = [x * Math.cos(a) - y * Math.sin(a) + i * 10, x * Math.sin(a) + y * Math.cos(a) + i * 5];
    }
  });
  const checked = reread(seq);
  expect(measure(checked).variation!).toBeLessThan(1e-12);
  expect(warns(checked)).toBe(false);
});

test('an isolated spike does not turn into a camera warning', () => {
  const seq = fixture([1, 1, 1, 1, 5, 1, 1, 1, 1, 1, 1, 1]);
  expect(measure(seq).scale).toEqual([null, null, 1, 1, 1, 1, 1, 1, 1, 1, null, null]);
  expect(warns(seq)).toBe(false);
});

test.each(['missing', 'absent', 'unscored', 'low-score', 'occluded', 'zero'] as const)('unknown %s spans leave their full windows null', (why) => {
  const seq = fixture(Array<number>(18).fill(1));
  const joints = seq.frames[8]!.people[0]!.joints;
  if (why === 'missing') joints.r_shoulder = { state: 'missing' };
  if (why === 'absent') delete joints.r_shoulder;
  if (why === 'unscored') delete joints.r_shoulder!.score;
  if (why === 'low-score') joints.r_shoulder!.score = .29999;
  if (why === 'occluded') joints.r_shoulder!.state = 'occluded';
  if (why === 'zero') { joints.r_hip!.at = [180, 100]; joints.l_hip!.at = [220, 100]; }
  const checked = reread(seq);
  const r = measure(checked);
  expect(r.scale.slice(6, 11)).toEqual([null, null, null, null, null]);
  expect(r.scale[5]).toBe(1);
  expect(r.scale[11]).toBe(1);
  expect(warns(checked)).toBe(false);
});

test('explicit score boundary and inferred positions remain measurable', () => {
  const seq = fixture(steps(.75));
  for (const f of seq.frames) for (const j of Object.values(f.people[0]!.joints)) { j.score = .3; j.state = 'inferred'; }
  expect(warns(reread(seq))).toBe(true);
});

test('fewer than two full windows is explicit unknown, even under loop', () => {
  const seq = fixture([.75, 1, 1, 1, 1]);
  const r = measure(seq);
  expect(r.referencePx).toBeNull(); expect(r.scale).toEqual([null, null, null, null, null]);
  expect(r.minFrame).toBeNull(); expect(r.maxFrame).toBeNull(); expect(r.variation).toBeNull();
  const c = clean(seq, { ...params, loop: true });
  expect(c.figureScale).toEqual(r);
  expect(figureScaleLines(r, false)).toHaveLength(1);
  expect(figureScaleLines(r, false)[0]).toContain('unavailable');
  expect(roundTrip(c).figureScale).toEqual(r);
  expect(readPoseSequence(writePoseSequence(c.seq), 'unknown sequence round trip').cleaned).not.toHaveProperty('figureScale');
});

test('no shoulder measurements do not add a refusal to clean', () => {
  const seq = fixture(steps(.75));
  for (const f of seq.frames) delete f.people[0]!.joints.r_shoulder;
  const c = clean(reread(seq), params);
  expect(c.figureScale?.variation).toBeNull();
  expect(figureScaleLines(c.figureScale!, false)[0]).toContain('unavailable');
});

test('selecting one person does not measure another person or fill absence', () => {
  const seq = fixture(steps(.75));
  const stable = fixture(Array<number>(16).fill(1));
  seq.frames.forEach((f, i) => f.people.push({ ...stable.frames[i]!.people[0]!, id: 'b' }));
  seq.frames[6]!.people = seq.frames[6]!.people.filter((p) => p.id !== 'a');
  const checked = reread(seq);
  expect(clean(checked, params, 'b').figureScale?.variation).toBe(0);
  expect(clean(checked, params, 'a').figureScale?.scale.slice(4, 9)).toEqual([null, null, null, null, null]);
});

test('public wave is the pinned, reader-valid negative control', () => {
  const text = readFileSync(join(ROOT, 'examples/wave/pose.json'), 'utf8');
  expect(createHash('sha256').update(text).digest('hex')).toBe('5185ccc4abbc2434f0218b8b038b9026a78026e6290a49775256334bb962b0bf');
  const seq = readPoseSequence(text, 'public wave');
  expect(warns(seq)).toBe(false);
  expect(measure(seq).variation).toBeCloseTo(.00004947991130563501, 12);
});

test('pose schema stays unchanged; external measured records round trip deterministically', () => {
  const c = clean(fixture(steps(.75)), params);
  const text = writePoseSequence(c.seq);
  const loaded = readPoseSequence(text, 'unchanged pose format');
  expect(loaded.cleaned).not.toHaveProperty('figureScale');
  expect(writePoseSequence(loaded)).toBe(text);
  const record = roundTrip(c);
  expect(record.figureScale).toEqual(c.figureScale);
  expect(writeFigureScaleRecord(record)).toBe(recordOf(c));
});

test.each(['source', 'method', 'threshold', 'minScore', 'referencePx', 'scale', 'minFrame', 'maxFrame', 'variation', 'unknown-key', 'missing-key', 'unknown-mixed'] as const)('sidecar reader refuses malformed measurement by name: %s', (key) => {
  const doc = JSON.parse(recordOf(clean(fixture(steps(.75)), params)));
  const r = doc.figureScale;
  if (key === 'unknown-key') r.extra = 1;
  else if (key === 'missing-key') delete r.scale;
  else if (key === 'unknown-mixed') r.referencePx = null;
  else r[key] = key === 'scale' ? [2] : 'bad';
  expect(() => readFigureScaleRecord(JSON.stringify(doc), 'planted measured-record failure', 16)).toThrow('FIGURE_SCALE_RECORD');
  expect(() => readFigureScaleRecord(JSON.stringify(doc), 'planted measured-record failure', 16)).toThrow('figureScale');
});

test.each(['spec', 'inputSHA256', 'sequenceSHA256', 'person', 'cameraDeclared', 'missing-key', 'unknown-key'] as const)('sidecar binding is checked by name: %s', (key) => {
  const doc = JSON.parse(recordOf(clean(fixture(steps(.75)), params)));
  if (key === 'missing-key') delete doc.figureScale;
  else if (key === 'unknown-key') doc.extra = true;
  else doc[key] = key === 'person' ? '' : 12;
  expect(() => readFigureScaleRecord(JSON.stringify(doc), 'bad sidecar binding')).toThrow('FIGURE_SCALE_RECORD');
});

test('strict pose input readers still refuse figureScale at root and inside cleaned, including newer minors', () => {
  for (const spec of ['rig-pose-sequence/1', 'rig-pose-sequence/1.99']) {
    const c = clean(fixture(steps(.75)), params);
    const doc = JSON.parse(writePoseSequence(c.seq)); doc.spec = spec;
    doc.figureScale = c.figureScale;
    expect(() => readPoseSequence(JSON.stringify(doc), 'strict root')).toThrow('POSE_KEYS');
    delete doc.figureScale; doc.cleaned.figureScale = c.figureScale;
    expect(() => readPoseSequence(JSON.stringify(doc), 'strict cleaned')).toThrow('POSE_CLEANED');
  }
});

test('distinct raw minimum plateaus that serialize to one ratio round trip at the first normalized tie', () => {
  const c = clean(tiedMinimum(), params);
  const text = writePoseSequence(c.seq);
  const loaded = readPoseSequence(text, 'own double-valued minimum-tie output');
  const r = roundTrip(c).figureScale;
  expect(r.scale[2]).toBe(0.2508919323282336);
  expect(r.scale[8]).toBe(0.2508919323282336);
  expect(r.minFrame).toBe(2);
  expect(r.maxFrame).toBe(16);
  expect(r.referencePx).toBe(260.6699999999979);
  expect(r.variation).toBe(c.figureScale!.variation);
  expect(writePoseSequence(loaded)).toBe(text);
});

test('a nearby ratio below 1 does not displace the first of two maximum plateaus', () => {
  const c = clean(tiedMaximum(), params);
  const text = writePoseSequence(c.seq);
  const loaded = readPoseSequence(text, 'own maximum-tie output');
  const r = roundTrip(c).figureScale;
  expect(r.scale[2]!).toBeLessThan(1);
  expect(r.scale[8]).toBe(1); expect(r.scale[16]).toBe(1);
  expect(r.minFrame).toBe(2); expect(r.maxFrame).toBe(8);
  expect(r.referencePx).toBe(260.6699999999979);
  expect(writePoseSequence(loaded)).toBe(text);
});

/** Numeric stress fixtures still enter the actual pose reader before measurement. */
function vectorFixture(dx: number, dy: number, shoulder: [number, number] = [0, 0]): PoseSequence {
  const seq = fixture(Array<number>(8).fill(1));
  for (const f of seq.frames) {
    const j = f.people[0]!.joints;
    j.r_shoulder!.at = [...shoulder]; j.l_shoulder!.at = [...shoulder];
    j.r_hip!.at = [dx, dy]; j.l_hip!.at = [dx, dy];
  }
  return reread(seq);
}

test.each([[3e200, 4e200, 5e200], [3e307, 4e307, 5e307], [3e-200, 4e-200, 5e-200], [3e-300, 4e-300, 5e-300]])('robust Euclidean norm preserves finite 3:4:5 lengths at %s, %s', (dx, dy, expected) => {
  const r = measure(vectorFixture(dx, dy));
  expect(r.referencePx).not.toBeNull();
  expect(Math.abs(r.referencePx! / expected - 1)).toBeLessThan(3e-16);
  expect(r.scale.slice(2, 6)).toEqual([1, 1, 1, 1]);
  expect(r.variation).toBe(0);
});

test.each([[0, 0, 0], [1.7e308, 1.7e308, 0], [1e308, 0, -1e308]])('zero or unrepresentable Euclidean span stays explicitly unknown: %s, %s', (dx, dy, sx) => {
  const r = measure(vectorFixture(dx, dy, [sx, 0]));
  expect(r.referencePx).toBeNull(); expect(r.variation).toBeNull();
  expect(r.minFrame).toBeNull(); expect(r.maxFrame).toBeNull();
  expect(r.scale).toEqual(Array<null>(8).fill(null));
});

test('a paired-platform regression vector has one exact measured span, without output quantization', () => {
  // Same reader-valid vector: Math.hypot returned 343.88138943536916 on arm64
  // and 343.8813894353691 on x64 (Bun 1.4.2); fixed arithmetic agrees on both.
  const r = measure(vectorFixture(-40.39999999999998, 341.5));
  expect(r.referencePx).toBe(343.88138943536916);
  expect(r.scale.slice(2, 6)).toEqual([1, 1, 1, 1]);
});
