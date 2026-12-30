import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BODY18 } from '../src/joints.ts';
import { clean, cleanLine, inferredSource } from '../src/clean.ts';
import { measuredFrames, readPoseSequence, writePoseSequence } from '../src/pose.ts';
import { cleanup, tempDir, cli, linesOf, SMOOTH, type JointDoc, seqDoc, seqOf, plant } from './clean-fixture.ts';

afterEach(cleanup);

describe('--hips-inferred (#63): the hips marked inferred, the record says who declared it', () => {
  test('both hips are inferred on every frame they have a position; positions, scores and every other joint are as without the flag', () => {
    const doc = seqDoc(12, SMOOTH, (i, j) => {
      if (i === 3) j.l_hip = { state: 'missing' };
      if (i === 6) j.r_hip = { state: 'occluded', at: [j.r_hip!.at![0] + 4, j.r_hip!.at![1]], score: 0.4 };
    });
    const plain = clean(seqOf(doc), { loop: false, legs: 5, rest: 7 }, undefined, 'mem');
    const flagged = clean(seqOf(doc), { loop: false, legs: 5, rest: 7, hipsInferred: true }, undefined, 'mem');
    expect(plain.record.params).toEqual({ loop: false, legs: 5, rest: 7 });
    expect(plain.inferred).toBeNull();
    expect(flagged.record.params).toEqual({ loop: false, legs: 5, rest: 7, hipsInferred: { by: 'declared' } });
    expect(flagged.inferred).toEqual({ r_hip: 12, l_hip: 11 });
    const jointsOf = (c: typeof plain, i: number) => c.seq.frames[i]!.people[0]!.joints as Record<string, JointDoc>;
    for (let i = 0; i < 12; i++) {
      for (const name of BODY18) {
        const a = jointsOf(plain, i)[name]!;
        const b = jointsOf(flagged, i)[name]!;
        if ((name === 'r_hip' || name === 'l_hip') && a.state !== 'missing') expect(b).toEqual({ ...a, state: 'inferred' });
        else expect(b).toEqual(a);
      }
    }
    // A hip with no position is not given a state it cannot carry.
    expect(jointsOf(flagged, 3).l_hip).toEqual({ state: 'missing' });
    expect(jointsOf(flagged, 6).r_hip!.score).toBe(0.4);
    // Every other figure is the same run's.
    expect({ ...flagged.record, params: plain.record.params }).toEqual(plain.record);
    // The record and the states round-trip through the file.
    const written = writePoseSequence(flagged.seq);
    const back = readPoseSequence(written, 'mem');
    expect(back.cleaned!.params.hipsInferred).toEqual({ by: 'declared' });
    expect(writePoseSequence(back)).toBe(written);
    expect(cleanLine(flagged.record)).toBe(`${cleanLine(plain.record)}; hips inferred (declared at clean)`);
  });

  test('the CLI: --hips-inferred prints INFERRED and the CLEAN line names it; control: without it, neither, and the file carries no hipsInferred', () => {
    const dir = tempDir();
    const input = join(dir, 'pose.json');
    writeFileSync(input, JSON.stringify(seqDoc(12)));
    const out = join(dir, 'flag.json');
    const r = cli(['clean', '--pose', input, '--out', out, '--hips-inferred']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'INFERRED')).toEqual(['INFERRED r_hip on 12 frame(s), l_hip on 12 frame(s) of 12 marked "inferred" (every frame where it has a position): declared at clean (--hips-inferred); positions and scores unchanged']);
    expect(linesOf(r, 'CLEAN')[0]).toEndWith('; hips inferred (declared at clean)');
    const flagged = JSON.parse(readFileSync(out, 'utf8')) as { cleaned: { params: Record<string, unknown> } };
    expect(flagged.cleaned.params).toEqual({ loop: false, legs: 5, rest: 7, hipsInferred: { by: 'declared' }, hold: { speed: 0.015, reach: 0.03, minSeconds: 0.5, blend: 6 } });
    const out0 = join(dir, 'plain.json');
    const r0 = cli(['clean', '--pose', input, '--out', out0]);
    expect(r0.status).toBe(0);
    expect(linesOf(r0, 'INFERRED')).toEqual([]);
    expect(linesOf(r0, 'CLEAN')[0]).not.toContain('inferred');
    const plain = readFileSync(out0, 'utf8');
    expect(plain).not.toContain('inferred');
    expect(plain).not.toContain('hipsInferred');
    // The two files differ in the hips' state and the record only.
    expect(readFileSync(out, 'utf8').replaceAll('"state": "inferred"', '"state": "observed"').replace(',\n      "hipsInferred": {\n        "by": "declared"\n      }', '')).toBe(plain);
  });

  test('a cleaned file cleaned again moves its inferred hips as observed ones (the occlusion step reads them alike)', () => {
    const once = clean(seqOf(seqDoc(12, SMOOTH, plant)), { loop: false, legs: 1, rest: 1, hipsInferred: true }, undefined, 'mem');
    const twice = clean(readPoseSequence(writePoseSequence(once.seq), 'mem'), { loop: false, legs: 1, rest: 1 }, undefined, 'mem');
    expect(twice.occluded).toEqual([]);
  });
});

describe('the inferred state (#63) is read by name', () => {
  test('an inferred joint with no position is refused by name; control: with one, it is read', () => {
    const bad = seqDoc(6, SMOOTH, (i, j) => {
      if (i === 2) j.r_hip = { state: 'inferred', score: 0.5 };
    });
    let err = '';
    try {
      readPoseSequence(JSON.stringify(bad), 'p.json');
    } catch (e) {
      err = (e as Error).message;
    }
    expect(err).toBe('POSE_JOINT_AT: p.json frames[2] people[0] joint "r_hip" is "inferred" and has no "at"; an inferred joint is a position the detector supplied but did not see, so it has one');
    const good = seqDoc(6, SMOOTH, (i, j) => {
      if (i === 2) j.r_hip = { state: 'inferred', at: [485, 600] };
    });
    expect((readPoseSequence(JSON.stringify(good), 'p.json').frames[2]!.people[0]!.joints.r_hip)).toEqual({ state: 'inferred', at: [485, 600] });
  });

  test('a "hipsInferred" record by neither "declared" nor "measured" is refused by name', () => {
    const good = clean(seqOf(seqDoc(12)), { loop: false, legs: 5, rest: 7, hipsInferred: true }, undefined, 'mem').seq;
    const doc = JSON.parse(writePoseSequence(good)) as { cleaned: { params: Record<string, unknown> } };
    doc.cleaned.params.hipsInferred = { by: 'guessed', how: 1 };
    let err = '';
    try {
      readPoseSequence(JSON.stringify(doc), 'p.json');
    } catch (e) {
      err = (e as Error).message;
    }
    expect(err.split('\n')).toEqual([
      'POSE_CLEANED: p.json "cleaned" "params" "hipsInferred" has a key this reader does not know: "how"; the keys it reads are by',
      'POSE_CLEANED: p.json "cleaned" "params" "hipsInferred" "by" is the string "guessed"; this reader reads "declared" (the person running rig-pose clean --hips-inferred said so) or "measured" (a tool read the pelvis line off the picture, tools/pelvis.py)',
    ]);
  });
});

describe('a measured "hipsInferred" record (#86) is read, written and refused by name', () => {
  const MEASURED = {
    by: 'measured',
    method: 'a test reading',
    read: [[0, 3], [7, 9]],
    interpolated: [[4, 5]],
    held: [[6, 6], [10, 11]],
    declined: [{ frames: [4, 5], why: 'covered' }, { frames: [6, 6], why: 'edge confidence' }, { frames: [10, 11], why: 'covered' }],
  };
  const docWith = (h: unknown) => {
    const good = clean(seqOf(seqDoc(12)), { loop: false, legs: 5, rest: 7, hipsInferred: true }, undefined, 'mem').seq;
    const doc = JSON.parse(writePoseSequence(good)) as { cleaned: { params: Record<string, unknown> } };
    doc.cleaned.params.hipsInferred = h;
    return JSON.stringify(doc);
  };
  const refusal = (h: unknown): string[] => {
    try {
      readPoseSequence(docWith(h), 'p.json');
    } catch (e) {
      return (e as Error).message.split('\n');
    }
    return [];
  };
  const W = 'POSE_CLEANED: p.json "cleaned" "params" "hipsInferred"';

  test('the control: a well-formed record with each class is read, round-trips byte for byte, and names its source', () => {
    const back = readPoseSequence(docWith(MEASURED), 'p.json');
    expect(back.cleaned!.params.hipsInferred).toEqual(MEASURED as never);
    expect(writePoseSequence(readPoseSequence(writePoseSequence(back), 'p.json'))).toBe(writePoseSequence(back));
    expect(measuredFrames(back.cleaned!.params.hipsInferred)).toEqual(new Set(Array.from({ length: 12 }, (_, i) => i)));
    expect(measuredFrames({ by: 'declared' })).toBeNull();
    expect(inferredSource(back.cleaned)).toBe('measured by a test reading');
    expect(cleanLine(back.cleaned!)).toEndWith('; hips inferred (measured by a test reading)');
  });

  test('planted: each malformed field is refused naming the field, the value and what it must be', () => {
    expect(refusal({ by: 'measured', read: [], interpolated: [], held: [], declined: [] })).toEqual([
      `${W} has no "method"; a measured record is { by: "measured", method, read, interpolated, held: [[first, last]], declined: [{ frames: [first, last], why }] }`,
    ]);
    expect(refusal({ ...MEASURED, held: undefined })).toEqual([
      `${W} has no "held"; a measured record is { by: "measured", method, read, interpolated, held: [[first, last]], declined: [{ frames: [first, last], why }] }`,
    ]);
    expect(refusal({ ...MEASURED, method: '' })).toEqual([`${W} "method" is the string ""; it must be a non-empty string naming the reading`]);
    expect(refusal({ ...MEASURED, extra: 1 })).toEqual([`${W} has a key this reader does not know: "extra"; the keys it reads are by, method, fit, read, interpolated, scaled, held, unmeasured, declined`]);
    expect(refusal({ ...MEASURED, read: [[0, 3.5], [7, 12]] })).toEqual([
      `${W} read[0][1] is number 3.5; it must be a frame index in [0, 11]`,
      `${W} read[1][1] is number 12; it must be a frame index in [0, 11]`,
    ]);
    expect(refusal({ ...MEASURED, read: [[3, 0], [7, 9]] })).toEqual([`${W} read[0] is [3, 0]; a run's first frame must not come after its last`]);
    expect(refusal({ ...MEASURED, held: [[10, 11], [6, 6]] })).toEqual([
      `${W} held[1] [6, 6] starts at or before the end of p.json "cleaned" "params" "hipsInferred" held[0] [10, 11]; held runs must increase and not overlap`,
    ]);
    expect(refusal({ ...MEASURED, declined: [{ frames: [4, 5] }, { frames: [6], why: 'x' }] })).toEqual([
      `${W} declined[0] has no "why"; a declined run says why, a non-empty string`,
      `${W} declined[1] "frames" is an array; a run is [first, last], two frame indices`,
    ]);
    expect(refusal({ ...MEASURED, fit: { frames: -1, gain: 'bad', corr: 1.5 } })).toEqual([
      `${W} "fit" "frames" is number -1; it must be a whole number of frames ≥ 0`,
      `${W} "fit" "gain" is the string "bad"; it must be a finite number or null`,
      `${W} "fit" "corr" is number 1.5; it must be a correlation in [-1, 1] or null`,
    ]);
  });

  test('#106 scaled and unmeasured: read, round-tripped, and named on the CLEAN line', () => {
    const scaledRec = {
      ...MEASURED,
      fit: { frames: 7, gain: 2.73, corr: 0.938 },
      scaled: [[6, 6], [10, 11]],
      held: [],
      unmeasured: [],
    };
    const backScaled = readPoseSequence(docWith(scaledRec), 'p.json');
    expect(backScaled.cleaned!.params.hipsInferred).toEqual(scaledRec as never);
    expect(writePoseSequence(readPoseSequence(writePoseSequence(backScaled), 'p.json'))).toBe(writePoseSequence(backScaled));
    expect(measuredFrames(backScaled.cleaned!.params.hipsInferred)).toEqual(new Set(Array.from({ length: 12 }, (_, i) => i)));
    expect(cleanLine(backScaled.cleaned!)).toEndWith('; hips inferred (measured by a test reading, scaled 6, 10–11 (gain 2.73×, r=0.938))');

    const unmeasuredRec = {
      ...MEASURED,
      fit: { frames: 7, gain: 0.04, corr: 0.078 },
      scaled: [],
      held: [],
      unmeasured: [[6, 6], [10, 11]],
    };
    const backUnm = readPoseSequence(docWith(unmeasuredRec), 'p.json');
    expect(backUnm.cleaned!.params.hipsInferred).toEqual(unmeasuredRec as never);
    expect(measuredFrames(backUnm.cleaned!.params.hipsInferred)).toEqual(new Set([0, 1, 2, 3, 4, 5, 7, 8, 9]));
    expect(cleanLine(backUnm.cleaned!)).toEndWith('; hips inferred (measured by a test reading, unmeasured 6, 10–11 (r=0.078 < 0.9))');
  });

  test('planted: the classes must be disjoint, cover every frame, and be exactly what was declined', () => {
    // A frame in two classes.
    expect(refusal({ ...MEASURED, interpolated: [[3, 5]] })).toEqual([
      `${W} read[0] [0, 3] and p.json "cleaned" "params" "hipsInferred" interpolated[0] [3, 5] share frame(s) 3–3; a frame is one of read, interpolated and held`,
    ]);
    // A frame in none.
    expect(refusal({ ...MEASURED, held: [[6, 6], [10, 10]], declined: [MEASURED.declined[0], MEASURED.declined[1], { frames: [10, 10], why: 'covered' }] })).toEqual([
      `${W}: frame(s) 11 are in none of read, interpolated and held; every frame of the sequence is one of them`,
    ]);
    // Read and declined.
    expect(refusal({ ...MEASURED, declined: [{ frames: [3, 5], why: 'covered' }, MEASURED.declined[1], MEASURED.declined[2]] })).toEqual([
      `${W}: frame(s) 3 are both read and declined; a frame is read or declined, not both`,
    ]);
    // Filled but not declined.
    expect(refusal({ ...MEASURED, declined: [MEASURED.declined[0], MEASURED.declined[1]] })).toEqual([
      `${W}: frame(s) 10–11 are interpolated or held but not declined; only a frame the reading declined is filled, and "declined" says why`,
    ]);
  });
});
