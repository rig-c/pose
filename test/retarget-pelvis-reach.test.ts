import { afterEach, describe, expect, test, existsSync, readFileSync, rmSync, join, SLOW, made, type BoneSpec, type RigOpts, baseChains, baseMap, setup, retarget, fails, linesOf } from './retarget-fixture.ts';
import { chestAt, reachTrunk, ctlBones, pelvisPose, pelvisMap } from './retarget-pelvis-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the pelvis tilts and the trunk reaches from the posed hip for the shoulders', () => {
  const reachCases: Array<{ what: string; map: () => Record<string, unknown>; want: string }> = [
    {
      what: 'on a chain of two bones',
      map: () => ({ ...pelvisMap(false), chains: [...baseChains().filter((c) => c.name !== 'arm_r'), { name: 'arm_r', bones: ['sleeve_r0', 'sleeve_r1'], joints: ['r_shoulder', 'r_elbow', 'r_wrist'], reach: true }] }),
      want: 'FAIL  MAP_REACH: chain "arm_r" has "reach" and 2 bones; a reach turns one bone from its posed origin, so the chain must have exactly one',
    },
    {
      what: 'from a joint other than the translated one',
      map: () => ({ ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, joints: ['neck', 'nose'], aim: ['neck'], reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" has "reach" and starts at joint "neck"; the reach is measured from the translated joint, so its first joint must be "mid_hip"',
    },
    {
      what: 'with no translate',
      map: () => ({ spec: 'rig-pose-map/1', chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" has "reach" and the map has no "translate"; a reach is anchored at the translated bone\'s posed origin',
    },
    {
      what: 'with an aim that is not one point',
      map: () => ({ ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, aim: ['x'], reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" has "reach" and aims "x"; a reach aims from the bone\'s own origin at one point, so "aim" must name it (a bone, name:tip or a+b)',
    },
    {
      what: 'on a bone that does not ride the translated bone',
      map: () => ({ ...baseMap(), translate: { bone: 'leg_r0', joint: 'mid_hip', scale: { pose: ['mid_hip', 'neck'], rig: ['hip', 'neck'] } }, chains: baseChains().filter((c) => c.name !== 'leg_r').map((c) => (c.name === 'trunk' ? { ...c, reach: true } : c)) }),
      want: 'FAIL  MAP_REACH: chain "trunk" — bone "chest" reaches from its posed origin, but it does not descend from the translated bone "leg_r0"; its origin would not travel with the anchor',
    },
  ];
  for (const rc of reachCases) {
    test(`MAP_REACH: refused ${rc.what}`, () => {
      const c = setup({ map: rc.map() });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r)).toContain(rc.want);
      expect(existsSync(c.out)).toBe(false);
    }, SLOW);
  }

  // --- #236: what "reach" costs, named ---------------------------------------------

  type ReachRow = { chain: string; bone: string; anchor: string; offset: { units: number; ofLength: number }; above: Array<{ bone: string; property: string; chain: string | null }>; departure: { max: number; frame: number; meanD2: number | null }; aimD2: number | null; pairD2: number | null; ratio: number | null };
  type JitterRow = { bone: string; chain: string; against: string | null; rig: number | null; pair: number | null; ratio: number | null; triples: number; reach: boolean };
  const costRun = (o: { rig?: RigOpts; map: Record<string, unknown>; pose?: Record<string, unknown> }) => {
    const c = setup(o);
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const doc = JSON.parse(readFileSync(report, 'utf8')) as { reach: ReachRow[]; jitter: JitterRow[] };
    return { r, reach: doc.reach, jitter: doc.jitter, costLines: linesOf(r, 'REACH').filter((l) => l.startsWith('REACH  chain ')) };
  };
  /** The trunk on the hip's origin: the stick rig with the chest (and what hangs from it) moved down onto the hip. */
  const onHip = (bs: BoneSpec[]): BoneSpec[] => bs.map((b) => (b.name === 'chest' ? { ...b, y: 0 } : b));

  test('REACH: a reach below a turning pelvis prints its departure from the pair, naming the pelvis and the lever', () => {
    const { reach, costLines, jitter } = costRun({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    expect(costLines).toHaveLength(1);
    expect(costLines[0]).toStartWith('REACH  chain "trunk" bone "chest" (mid_hip → mid_shoulder) is aimed from its posed origin at the pair\'s end — its origin sits 75.00 units from the anchor "hip"\'s at setup');
    expect(costLines[0]).toContain('it hangs below "hip" (turned by chain "pelvis")');
    expect(reach).toHaveLength(1);
    const row = reach[0]!;
    expect(row.above).toEqual([{ bone: 'hip', property: 'rotate', chain: 'pelvis' }]);
    expect(row.offset.units).toBe(75);
    // The pelvis tilts ±12° and the chest's origin sits 75 units up it: the aim is not the pair's angle.
    expect(row.departure.max).toBeGreaterThan(1);
    expect(row.departure.meanD2).toBeGreaterThan(0);
    // The JITTER line names the same bone as a reach.
    expect(jitter.find((j) => j.bone === 'chest')?.reach).toBe(true);
  }, SLOW);

  test('REACH control: the same trunk without "reach" prints none, and the report\'s reach is empty', () => {
    const { reach, costLines } = costRun({ rig: { bones: ctlBones }, map: pelvisMap(false), pose: pelvisPose() });
    expect(costLines).toEqual([]);
    expect(reach).toEqual([]);
  }, SLOW);

  test('REACH control: a reach with no pelvis chain, its bone on the anchor\'s origin, is aimed along the pair and prints none', () => {
    const { reach, costLines, jitter } = costRun({ rig: { bones: onHip }, map: reachTrunk() });
    expect(costLines).toEqual([]);
    expect(reach).toEqual([]);
    const chest = jitter.find((j) => j.bone === 'chest')!;
    expect(chest.reach).toBe(true);
    expect(chest.ratio).toBeCloseTo(1, 2);
  }, SLOW);

  test('REACH: with no pelvis chain, a bone whose origin sits up the pair still departs from it (the lever), and says so without a turned bone', () => {
    const { reach, costLines, jitter } = costRun({ map: reachTrunk() });
    expect(costLines).toHaveLength(1);
    expect(costLines[0]).toContain('its origin sits 75.00 units from the anchor "hip"\'s at setup');
    expect(costLines[0]).not.toContain('hangs below');
    expect(reach[0]!.above).toEqual([]);
    // The aim from 75 units up a 150-unit reach turns by about twice the pair's turn.
    expect(reach[0]!.ratio!).toBeGreaterThan(1.5);
    expect(jitter.find((j) => j.bone === 'chest')!.ratio!).toBeGreaterThan(1.5);
  }, SLOW);

  // --- #282: where a reach starts, against the source joint it re-aims from ------------

  type OriginRow = { chain: string; bone: string; joints: [string, string]; anchor: string; setup: number; posed: { max: number; frame: number; t: number }; segment: number; ofSegment: number; warn: boolean; threshold: number };
  const originRun = (o: { rig?: RigOpts; map: Record<string, unknown>; pose?: Record<string, unknown> }) => {
    const c = setup(o);
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const doc = JSON.parse(readFileSync(report, 'utf8')) as { reachOrigin?: OriginRow[]; jitter: JitterRow[] };
    return { r, doc, origin: linesOf(r, 'REACH-ORIGIN'), warn: linesOf(r, 'WARN'), chest: doc.jitter.find((j) => j.bone === 'chest')! };
  };

  test('REACH-ORIGIN: a trunk whose origin sits far above the translated hip, with "reach": true, prints the distance and a WARN, and its JITTER shows the cost', () => {
    const on = originRun({ map: reachTrunk() });
    expect(on.origin).toEqual(['REACH-ORIGIN chain "trunk" bone "chest" (mid_hip → neck): its origin 75.00 units from the source joint mid_hip (bone "hip"\'s origin) at setup, up to 75.00 on the frames (frame 0, t=0.000s): 0.500 of the 150.00-unit segment']);
    expect(on.warn).toEqual(['WARN   REACH_ORIGIN: chain "trunk" bone "chest" starts 0.500 of the segment from mid_hip, past 0.20: re-aimed from there, it turns more than the pair (JITTER bone "chest"); "reach": false follows the measured angle']);
    expect(on.doc.reachOrigin).toEqual([{ chain: 'trunk', bone: 'chest', joints: ['mid_hip', 'neck'], anchor: 'hip', setup: 75, posed: { max: 75, frame: 0, t: 0 }, segment: 150, ofSegment: 0.5, warn: true, threshold: 0.2 }]);
    // The symptom: the chest's jitter, about 1 ÷ (1 − 0.5) = 2× its pair's with "reach", the pair's own without.
    expect(on.chest.ratio!).toBeGreaterThan(1.9);
    const off = originRun({ map: baseMap() });
    expect(off.chest.ratio!).toBeCloseTo(1, 2);
    expect(on.chest.pair).toBe(off.chest.pair!);
  }, SLOW);

  test('REACH-ORIGIN control: the same trunk with "reach": false prints no line and no WARN, and the report has no reachOrigin', () => {
    const off = originRun({ map: { ...baseMap(), chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, reach: false } : c)) } });
    expect(off.origin).toEqual([]);
    expect(off.warn).toEqual([]);
    expect('reachOrigin' in off.doc).toBe(false);
  }, SLOW);

  test('REACH-ORIGIN: below a turning pelvis the origin keeps its distance on the frames, and the WARN reads the same', () => {
    const run = originRun({ rig: { bones: ctlBones }, map: pelvisMap(true), pose: pelvisPose() });
    expect(run.origin).toHaveLength(1);
    expect(run.origin[0]).toStartWith('REACH-ORIGIN chain "trunk" bone "chest" (mid_hip → mid_shoulder): its origin 75.00 units from the source joint mid_hip (bone "hip"\'s origin) at setup, up to 75.00 on the frames');
    expect(run.warn).toHaveLength(1);
    expect(run.doc.reachOrigin![0]!.posed.max).toBe(75);
  }, SLOW);

  // The threshold (0.2 of the segment, fixed before the case above was measured) against origins along the trunk:
  // the WARN fires strictly past it, and the jitter follows the lever 1 ÷ (1 − f).
  const sweep: Array<{ k: number; f: string; warn: boolean }> = [
    { k: 0, f: '0.000', warn: false },
    { k: 15, f: '0.100', warn: false },
    { k: 30, f: '0.200', warn: false },
    { k: 45, f: '0.300', warn: true },
  ];
  for (const sw of sweep) {
    test(`REACH-ORIGIN: an origin ${sw.k} units up a 150-unit trunk reads ${sw.f} of the segment, ${sw.warn ? 'past 0.20: WARN' : 'not past 0.20: no WARN'}`, () => {
      const run = originRun({ rig: { bones: chestAt(sw.k) }, map: reachTrunk() });
      expect(run.origin).toHaveLength(1);
      expect(run.origin[0]).toEndWith(`: ${sw.f} of the 150.00-unit segment`);
      expect(run.warn).toHaveLength(sw.warn ? 1 : 0);
      expect(run.doc.reachOrigin![0]!.warn).toBe(sw.warn);
      expect(Math.abs(run.chest.ratio! - 1 / (1 - Number(sw.f)))).toBeLessThan(0.05);
    }, SLOW);
  }
});
