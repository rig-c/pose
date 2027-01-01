import {
  afterEach, describe, expect, test, existsSync, rmSync, writeFileSync, SLOW, type Pt, made,
  type BoneSpec, type RigOpts, baseChains, type JointsDoc, poseDoc, setup, retarget, fails, linesOf,
} from './retarget-fixture.ts';
import { RIG, ON, CLASP, keySkeleton, set, mapOf } from './retarget-placement-hip-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('"place": "by-hip" (#93): a hand that meets the body placed by its offset from the hip, in hip widths', () => {
  test('MAP_ALT_PLACE: a placement other than "by-hip", a key skeleton without a hip or the wrist, hips that meet, or no wrist within one hip width — refused by name', () => {
    const without = (...js: string[]): Record<string, Pt> => {
      const k = keySkeleton(CLASP);
      for (const j of js) delete k[j];
      return k;
    };
    const far = keySkeleton(CLASP);
    far.r_wrist = [far.r_hip![0] - 80, far.r_hip![1]];
    const met = keySkeleton(CLASP);
    met.l_hip = [met.r_hip![0], met.r_hip![1]];
    for (const [o, says] of [
      [{ place: 'by-head' }, '"place" is "by-head"; the one placement a set may ask for is "by-hip"'],
      [{ pose: without('l_hip') }, 'its "pose" has no "l_hip"'],
      [{ pose: without('r_hip') }, 'its "pose" has no "r_hip"'],
      [{ pose: without('r_hip', 'l_hip') }, 'its "pose" has no "r_hip" or "l_hip"'],
      [{ pose: without('r_wrist') }, 'its "pose" has no "r_wrist", the wrist of chain "arm_r"'],
      [{ pose: met }, 'its "pose" puts r_hip and l_hip at the same point'],
      [{ pose: far }, 'its "pose" puts no wrist within one hip width of the mid-hip (chain "arm_r" r_wrist '],
    ] as const) {
      const c = setup({ rig: RIG, map: mapOf([set(CLASP, o)]), pose: poseDoc(CLASP) });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r).some((l) => l.includes('MAP_ALT_PLACE') && l.includes('set "clasp"') && l.includes(says))).toBe(true);
      expect(existsSync(c.out)).toBe(false);
      // Control: the same key skeleton without "place" — a hip missing is no refusal there (the chains do not use it).
      if ('pose' in o && !says.includes('r_wrist')) {
        writeFileSync(c.map, JSON.stringify(mapOf([set(CLASP, { ...o, place: undefined })]), null, 2));
        expect(retarget(c).status).toBe(0);
      }
    }
    // Control: the clasp's own key skeleton is read.
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)]), pose: poseDoc(CLASP) });
    expect(retarget(c).status).toBe(0);
  }, SLOW);

  test('PLACE_HIP: a map with neither a hip line aimed "a>b" nor two chains from the hips is refused; nothing written', () => {
    const noLegs = baseChains().filter((c) => !c.name.startsWith('leg'));
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)], noLegs), pose: poseDoc(CLASP) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r)).toHaveLength(1);
    expect(fails(r)[0]).toStartWith('FAIL  PLACE_HIP: "place": "by-hip" places a wrist against the hip in hip widths');
    expect(fails(r)[0]).toEndWith('the map has neither (no chain starts at r_hip or l_hip)');
    expect(existsSync(c.out)).toBe(false);
    // Control: the same map without "place" runs.
    writeFileSync(c.map, JSON.stringify(mapOf([set(CLASP, { place: undefined })], noLegs), null, 2));
    expect(retarget(c).status).toBe(0);
  }, SLOW);

  test('PLACE_HIPS: a reference whose hips meet over the span (no unit) is refused', () => {
    const together = (i: number, j: JointsDoc): void => {
      if (!ON(i)) return;
      const r = j.r_hip!.at as Pt;
      const l = j.l_hip!.at as Pt;
      const mid: Pt = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
      j.r_hip = { state: 'observed', at: mid, score: 0.9 };
      j.l_hip = { state: 'observed', at: [mid[0], mid[1]], score: 0.9 };
    };
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)], baseChains().map((x) => (x.name.startsWith('leg') ? { ...x, bend: 'free' } : x))), pose: poseDoc(CLASP, together) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.startsWith('FAIL  PLACE_HIPS: "place": "by-hip": set "clasp" places chain "arm_r"\'s wrist against the hip: over frames 4–11 the median hip width is 0px in the reference (r_hip, l_hip)'))).toBe(true);
    expect(existsSync(c.out)).toBe(false);
  }, SLOW);

  test('PLACE_CHAIN: a placed chain the two-bone solve cannot turn is refused', () => {
    const chains = baseChains().map((x) => (x.name === 'arm_r' ? { ...x, aim: ['x', 'sleeve_r1>sleeve_r1:tip'] } : x));
    const c = setup({ rig: RIG, map: mapOf([set(CLASP)], chains), pose: poseDoc(CLASP) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.startsWith('FAIL  PLACE_CHAIN: "place": "by-hip": set "clasp" places chain "arm_r"\'s wrist against the hip, and it aims ["x","sleeve_r1>sleeve_r1:tip"]'))).toBe(true);
    // Control: without "place" the same aims run.
    writeFileSync(c.map, JSON.stringify(mapOf([set(CLASP, { place: undefined })], chains), null, 2));
    expect(retarget(c).status).toBe(0);
  }, SLOW);

  test('PLACE_BOTH: with --raised-by-head, a chain drawn raised that "by-hip" also places is refused', () => {
    const head = (b: BoneSpec[]): BoneSpec[] => [...b, { name: 'head', parent: 'neck', x: 0, y: 20 }, { name: 'eye_r', parent: 'head', x: -6, y: 10 }, { name: 'eye_l', parent: 'head', x: 6, y: 10 }];
    const rig: RigOpts = { ...RIG, bones: head };
    const chains = [...baseChains(), { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] }];
    const c = setup({ rig, map: mapOf([set(CLASP, { drawn: { sleeve_r0: 100 } })], chains), pose: poseDoc(CLASP) });
    const r = retarget(c, ['--raised-by-head']);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.startsWith('FAIL  PLACE_BOTH: set "clasp" chain "arm_r": --raised-by-head places its wrist against the head'))).toBe(true);
    expect(existsSync(c.out)).toBe(false);
    // Control: without the flag, "by-hip" alone places it.
    const ok = retarget(c);
    expect(ok.status).toBe(0);
    expect(linesOf(ok, 'BY-HIP')).toHaveLength(1);
  }, SLOW);
});
