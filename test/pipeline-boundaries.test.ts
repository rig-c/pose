import { expect, test } from 'bun:test';
import { clean } from '../src/clean.ts';
import { legScaleOf, type Floor, type LegScale } from '../src/legs.ts';
import { readPoseSequence, writePoseSequence, type PoseSequence } from '../src/pose.ts';
import { Refusal } from '../src/problems.ts';
import { floorLine, legRangeLine, legScaleLine, legScaleNoClamp } from '../src/run-feet.ts';
import { seqDoc, seqOf } from './clean-fixture.ts';

const params = { loop: false, legs: 1, rest: 1 };
const run = (seq: PoseSequence) => clean(seq, params, undefined, 'clip');
const roundTrip = (seq: PoseSequence) => readPoseSequence(writePoseSequence(seq), 'cleaned');
const max = Number.MAX_VALUE;

test('an absent person leaves a gap, a missing frame or person array element is refused by index', () => {
  const seq = seqOf(seqDoc(3));
  const f = seq.frames[0]!;
  const absent = run({ ...seq, frames: [f, { t: 1, people: [] }] });
  expect(absent.seq.frames[1]!.people).toEqual([]);
  expect(absent.missing).toContainEqual({ joint: 'neck', from: 1, to: 1 });
  expect(() => run({ ...seq, frames: [f, , f] as PoseSequence['frames'] })).toThrow(/POSE_FRAME_SHAPE: clip frames\[1\]/);
  expect(() => run({ ...seq, frames: [f, { t: 1, people: new Array<typeof f.people[number]>(1) }] })).toThrow(/POSE_PERSON_SHAPE: clip frames\[1\] people\[0\]/);
});

test('person selection keeps independent option failures and the original person refusal', () => {
  const seq = seqOf(seqDoc(1));
  expect(run(seq).person).toBe('a');
  expect(() => clean(seq, { ...params, legs: 3 }, 'absent', 'clip')).toThrow(/CLEAN_WINDOW:.*\nPOSE_PERSON: --person "absent"/);
  expect(() => run({ ...seq, frames: [] })).toThrow('POSE_PERSON');
});

test('only own joint positions count toward a measurable trunk', () => {
  const seq = seqOf(seqDoc(1));
  const { neck, ...others } = seq.frames[0]!.people[0]!.joints;
  expect(run(seq).trunk.frames).toBe(1);
  const joints = Object.assign(Object.create({ neck }), others);
  expect(() => run({ ...seq, frames: [{ t: 0, people: [{ id: 'a', joints }] }] })).toThrow('CLEAN_TRUNK');
});

test('trunk midpoint and even median stay finite when the sum overflows', () => {
  const trunk = (x: number) => run(seqOf(seqDoc(2, undefined, (_, j) => {
    j.neck!.at = [x, x];
    j.r_hip!.at = j.l_hip!.at = [x, 0];
  }))).trunk.length;
  expect(trunk(100)).toBe(100);
  expect(trunk(max)).toBe(max);
});

test('an overflowing occlusion median cannot write a null coordinate', () => {
  const wrist = (x: number) => run(seqOf(seqDoc(2, undefined, (_, j) => {
    j.r_wrist = { state: 'occluded', at: [x, 10] };
  })));
  expect(roundTrip(wrist(10).seq).frames[0]!.people[0]!.joints.r_wrist!.at).toEqual([10, 10]);
  expect(() => wrist(max)).toThrow(/POSE_JOINT_AT: .*frame 0.*r_wrist.*Infinity/);
});

test('jitter overflow is distinct from a track with no triples', () => {
  const jitter = (n: number) => run(seqOf(seqDoc(n, undefined, (i, j) => {
    j.r_wrist!.at = [0, i === 1 ? max : 0];
  })));
  expect(roundTrip(jitter(2).seq).cleaned!.jitter.before).toBeNull();
  expect(() => jitter(3)).toThrow(/POSE_CLEANED: .*jitter.*Infinity/);
});

test('the hold reports an unrepresentable duration by joint and span', () => {
  const seq = seqOf(seqDoc(2, () => [0, 0]));
  const hold = (t: number) => clean({ ...seq, frames: [seq.frames[0]!, { ...seq.frames[1]!, t }] },
    { ...params, hold: { speed: 1, reach: 1 } }, undefined, 'clip');
  expect(hold(1).holds[0]!.seconds).toBe(2);
  expect(() => hold(max)).toThrow(/CLEAN_HOLD: .*neck.*0.*1.*Infinity/);
});

test('derived depth keeps its provenance even when no limb was placed', () => {
  const seq = seqOf(seqDoc(1));
  const { neck, r_hip, l_hip } = seq.frames[0]!.people[0]!.joints;
  const minimal = { ...seq, frames: [{ t: 0, people: [{ id: 'a', joints: { neck, r_hip, l_hip } }] }] };
  const derive = (s: PoseSequence) => clean(s, { ...params, depth: 'walk' }, undefined, 'clip');
  const derived = roundTrip(derive(minimal).seq);
  expect(derive(derived).seq.frames[0]!.depth).toEqual({});
  expect(() => run(derived)).toThrow('CLEAN_DEPTH');
});

test('derived depth cannot serialize a non-finite segment ratio', () => {
  const derive = (x: number) => clean(seqOf(seqDoc(2, undefined, (i, j) => {
    if (i === 0) {
      j.r_elbow!.at = [-x, 0];
      j.r_wrist!.at = [x, 0];
    }
  })), { ...params, depth: 'run' }, undefined, 'clip');
  expect(roundTrip(derive(1).seq).frames[0]!.depth!.r_forearm!.source).toBe('derived');
  expect(() => derive(max)).toThrow(/CLEAN_DEPTH: .*frame 0.*r_forearm.*Infinity/);
});

function floor(low: number, high: number): Floor {
  return { y: 0, given: true, shifts: [
    { side: 'r', frames: [0, 0], shift: low },
    { side: 'l', frames: [1, 2], shift: high },
  ] };
}

test('floor range keeps finite normalized distances across both subtraction and mean overflow', () => {
  for (const size of [100, max]) {
    expect(floorLine(floor(0, size), { r: size, l: size })).toEndWith('= 1.0000 leg lengths');
    expect(floorLine(floor(-size, size), { r: size, l: size })).toEndWith('= 2.0000 leg lengths');
  }
});

test('floor refuses an unusable setup leg or a shift outside its representable range', () => {
  const line = (r: number) => floorLine(floor(1, 2), { r, l: 10 });
  expect(line(1)).toContain('r 0 +1.00 (+1.0000)');
  for (const r of [0, Infinity, Number.MIN_VALUE]) expect(() => line(r)).toThrow(/LEGS_MAP: .*r.*shift/);
});

test('the lowest stance bound only reports supplied sides', () => {
  const range = Object.assign(Object.create({ r: 0.2 }), { l: 0.3 });
  expect(legRangeLine('free', range, [0.92, 1.08])).toContain('lowest l 0.3000;');
});

function scale(ceiling: number): LegScale {
  return { chain: 'leg', bone: 'thigh', joints: ['r_hip', 'r_knee'], ...legScaleOf([1, 6, 4, 1], [0.75, ceiling], 2) };
}

test('LEG-SCALE always names the unclamped picture ratio, including without cached runs', () => {
  const l = scale(1.5);
  const line = legScaleLine(l, [0, 1, 2, 3]);
  expect(line).toContain('asked 2.000–3.000');
  expect(legScaleLine({ ...l, clamped: undefined }, [0, 1, 2, 3])).toBe(line);
  expect(legScaleNoClamp([])).toBeNull();
});

test('LEG-SCALE refuses a pixel limit that overflows for a finite multiplier', () => {
  expect(legScaleLine(scale(2), [0, 1, 2, 3])).toContain('1.5–4.0px');
  expect(() => legScaleLine(scale(max), [0, 1, 2, 3])).toThrow(/LEGS_MAP: .*thigh.*Infinity/);
});

test('a spike distance must be measurable even when its replacement is finite', () => {
  const spike = (x: number) => run(seqOf(seqDoc(5, undefined, (i, j) => {
    j.r_wrist!.at = [i === 2 ? -x : x, 0];
  })));
  expect(spike(100).spikes).toEqual([{ frame: 2, joint: 'r_wrist', off: 200 }]);
  expect(() => spike(max)).toThrow(/POSE_CLEANED: .*r_wrist.*frame 2.*Infinity/);
});

test('an overflowing speed cannot be recorded as an unknown unheld speed', () => {
  const unheld = (x: number) => {
    const seq = seqOf(seqDoc(2, () => [0, 0], (i, j) => {
      j.r_wrist!.at = [i === 0 ? -x : x, 0];
    }));
    const frames = seq.frames.map((f, t) => ({ ...f, t }));
    return clean({ ...seq, frames }, { ...params, hold: { speed: 1, reach: 1 } }, undefined, 'clip').unheld;
  };
  expect(unheld(100)).toContainEqual({ joint: 'r_wrist', frames: [0, 1], test: 'speed', value: 2 });
  expect(() => unheld(max)).toThrow(/CLEAN_HOLD: .*r_wrist.*speed.*Infinity/);
});

test('a missing picture sample cannot supply an uncached clamp reading', () => {
  const l = scale(1.5);
  const line = (picture: number[]) => legScaleLine({ ...l, picture, clamped: undefined }, [0, 1, 2, 3]);
  expect(line(l.picture)).toContain('asked 0.500');
  expect(() => line([0.5, , 2, 0.5] as number[])).toThrow(/LEGS_MAP: .*thigh.*frame 1/);
});

test('a loop without an ankle does not invent a floor or fill missing positions', () => {
  const seq = seqOf(seqDoc(5, undefined, (_, j) => {
    j.r_ankle = { state: 'missing' };
    j.l_ankle = { state: 'occluded' };
  }));
  const c = clean(seq, { ...params, loop: true }, undefined, 'clip');
  expect(c.floor).toBeNull();
  expect(c.missing).toEqual([{ joint: 'r_ankle', from: 0, to: 4 }, { joint: 'l_ankle', from: 0, to: 4 }]);
  expect(roundTrip(c.seq).frames[0]!.people[0]!.joints.l_ankle).toEqual({ state: 'occluded' });
});

test('a measured track survives gaps and refuses derivation', () => {
  const seq = seqOf(seqDoc(2));
  const measured = { ratio: 1, sign: 0, source: 'measured' } as const;
  const frames = [{ ...seq.frames[0]!, depth: {} }, { ...seq.frames[1]!, depth: { r_thigh: measured } }];
  const input = roundTrip({ ...seq, frames });
  expect(roundTrip(run(input).seq).frames).toEqual(input.frames);
  expect(() => clean(input, { ...params, depth: 'run' }, undefined, 'clip')).toThrow('CLEAN_DEPTH');
});

test('the CLI can collect numeric failures as named refusals', () => {
  const seq = seqOf(seqDoc(3, undefined, (i, j) => {
    j.r_wrist!.at = [0, i === 1 ? max : 0];
  }));
  expect(() => run(seq)).toThrow(Refusal);
  expect(() => floorLine(floor(1, 2), { r: 0, l: 1 })).toThrow(Refusal);
  expect(() => legScaleLine(scale(max), [0, 1, 2, 3])).toThrow(Refusal);
});
