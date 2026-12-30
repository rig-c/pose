import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES } from '../examples/walk/make-depth.ts';
import { layersOf, limbJointDepths } from '../src/depth.ts';
import { drawOrderFromDepth } from '../src/draworder.ts';
import { readMap, type Rest } from '../src/map.ts';
import { personTrack, type PoseSequence } from '../src/pose.ts';
import {
  ROOT,
  WAVE,
  MAP,
  MUTANTS,
  SLOW,
  made,
  tempDir,
  cleaned,
  behindPerFrame,
  type Retargeted,
  retargeted,
  SETUP,
  liftedOrder,
} from './draworder-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** The pure draw order on a retargeted fixture's own sequence, through `mod` (the real module or a mutant). */
function pureBehind(mod: { drawOrderFromDepth: typeof drawOrderFromDepth }, r: Retargeted, gait: 'walk' | 'run' | null, depth?: PoseSequence['frames'][number]['depth'][]): { behind: Array<'r' | 'l'>; tie: number | null } {
  const track = personTrack(r.seq, undefined, 'run');
  const ds = depth ?? r.seq.frames.map((f) => f.depth);
  const layers = track.map((j, i) => layersOf(j, ds[i]!));
  const map = readMap(readFileSync(MAP, 'utf8'), MAP);
  const wave = JSON.parse(readFileSync(WAVE, 'utf8')) as { bones: Array<{ name: string; parent?: string }> };
  const rest = new Map(wave.bones.map((b) => [b.name, { parent: b.parent ?? null }])) as unknown as Rest;
  const order = SETUP.map((n) => ({ name: n, bone: n === 'torso' ? 'chest' : n }));
  const d = mod.drawOrderFromDepth(layers, track, ds, r.report.frameTimes, map, rest, order, undefined, true, gait);
  return { behind: behindPerFrame(SETUP, d.keys, r.report.frameTimes), tie: d.pairs[0]!.tie };
}
/** Bar (1)'s misses (the run: a frame whose lifted knee protrudes, drawn behind) and bar (2)'s (the walk: a lifted frame drawn in front). */
function barMisses(name: 'run' | 'walk', r: Retargeted, behind: Array<'r' | 'l'>): number[] {
  const truth = FIXTURES[name]();
  const k = liftedOrder(r.seq, behind, truth, name === 'run' ? 'front' : 'behind');
  // #343: every lifted run frame's knee protrudes, so both gaits count every miss.
  return k.misses;
}

describe('mutants: the rule\'s direction, the gait\'s joint and the limb mean, each making a bar red', () => {
  const MUTS = [
    { name: 'the nearer leg drawn behind (direction flipped)', from: "state = za < zb ? 'a' : 'b';", to: "state = za < zb ? 'b' : 'a';", red: ['run', 'walk'] },
    { name: 'the joints swapped: a walk by the knee, a run by the ankle (#281\'s swapped record; the run half is #335\'s reading)', from: "export const ORDER_JOINT: Record<DepthGait, LegJoint> = { walk: 'ankle', run: 'knee' };", to: "export const ORDER_JOINT: Record<DepthGait, LegJoint> = { walk: 'knee', run: 'ankle' };", red: ['run', 'walk'] },
    { name: 'the limb mean for every gait (#304\'s rule)', from: 'const by = gait === null ? undefined : ORDER_JOINT[gait];', to: 'const by = gait === null ? undefined : (undefined as LegJoint | undefined);', red: ['run', 'walk'] },
  ] as const;
  for (const mu of MUTS) {
    test(`mutant: ${mu.name}`, async () => {
      const refs = { run: retargeted('run', true), walk: retargeted('walk', true) };
      expect(refs.run.ran.status).toBe(0);
      expect(refs.walk.ran.status).toBe(0);
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm336-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        const path = join(d, 'src', 'draworder.ts');
        const src = readFileSync(path, 'utf8');
        expect(src.split(mu.from)).toHaveLength(2);
        writeFileSync(path, src.replace(mu.from, mu.to));
        const m = (await import(path)) as { drawOrderFromDepth: typeof drawOrderFromDepth };
        for (const name of ['run', 'walk'] as const) {
          // The control: the real module, the same call, no miss.
          expect(barMisses(name, refs[name], pureBehind({ drawOrderFromDepth }, refs[name], name).behind)).toEqual([]);
          const misses = barMisses(name, refs[name], pureBehind(m, refs[name], name).behind);
          console.log(`  #336 mutant "${mu.name}" — ${name}: ${misses.length} frame(s) against the owner's statement (${misses.join(', ') || 'none'})`);
          if ((mu.red as readonly string[]).includes(name)) expect(misses.length).toBeGreaterThan(0);
        }
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);
  }

  test('the tie, planted: knees 10 px apart (inside the knee tie) hold the order before; mutant: no tie, and they swap it', async () => {
    const ref = retargeted('run', true);
    expect(ref.ran.status).toBe(0);
    const track = personTrack(ref.seq, undefined, 'run');
    // Frames 3–6: the left leg lifted, its knee forward (decided on frame 2). Plant the standing right thigh leaning
    // forward too, its knee 10 px in front of the left's: closer than the knee tie, so the left stays in front.
    const PLANTED = [3, 4, 5, 6];
    const depth = ref.seq.frames.map((f, i) => {
      if (!PLANTED.includes(i)) return f.depth;
      const lKnee = limbJointDepths(track[i]!, f.depth!, 'l_leg')!.mid;
      const [a, b] = [track[i]!.r_hip!.at!, track[i]!.r_knee!.at!];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ratio = 1 / Math.sqrt(1 + ((lKnee + 10) / len) ** 2);
      return { ...f.depth, r_thigh: { ratio, sign: 1 as const, source: 'derived' as const } };
    });
    for (const i of PLANTED) {
      const z = (s: 'r' | 'l') => limbJointDepths(track[i]!, depth[i]!, `${s}_leg`)!.mid;
      expect(z('r') - z('l')).toBeCloseTo(10, 6);
    }
    const real = pureBehind({ drawOrderFromDepth }, ref, 'run', depth);
    expect(real.tie! > 10).toBe(true);
    expect(PLANTED.map((i) => real.behind[i])).toEqual(['r', 'r', 'r', 'r']);
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm336-tie-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      const path = join(d, 'src', 'draworder.ts');
      const src = readFileSync(path, 'utf8');
      const from = 'const tie = r.pair.tie ?? 0;';
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(path, src.replace(from, 'const tie = 0;'));
      const m = (await import(path)) as { drawOrderFromDepth: typeof drawOrderFromDepth };
      const mut = pureBehind(m, ref, 'run', depth);
      console.log(`  #336 mutant "no tie": the planted frames ${PLANTED.join(', ')} draw the right leg ${PLANTED.map((i) => (mut.behind[i] === 'r' ? 'behind' : 'in front')).join(', ')} (with the tie of ${real.tie} px: behind on all)`);
      expect(PLANTED.map((i) => mut.behind[i])).toEqual(['l', 'l', 'l', 'l']);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#336 review: the knee without the ankle, and a record cleaned with the table before #336', () => {
  /** The run's sequence with both ankles missing (and the shins' depth gone, as clean writes none there) on `drop` frames. */
  const withoutAnkles = (seq: PoseSequence, drop: (i: number) => boolean): PoseSequence => ({
    ...seq,
    frames: seq.frames.map((f, i) => {
      if (!drop(i)) return f;
      const { r_shin: _r, l_shin: _l, ...depth } = f.depth!;
      return { ...f, depth, people: f.people.map((p) => ({ ...p, joints: { ...p.joints, r_ankle: { state: 'missing' as const }, l_ankle: { state: 'missing' as const } } })) };
    }),
  });

  test('a run frame without its ankles still orders the legs at the knee; with no ankle on any frame the knee tie still reads; mutant: the knee requiring the shin holds the order instead', async () => {
    const ref = retargeted('run', true);
    expect(ref.ran.status).toBe(0);
    const base = pureBehind({ drawOrderFromDepth }, ref, 'run');
    const cases = [
      { name: 'frames 0–6, 10–16, … (every swing a key decides on)', drop: (i: number) => i % 10 <= 6 },
      { name: 'every frame (no ankle anywhere: a knee-only sequence)', drop: () => true },
    ];
    for (const c of cases) {
      const r2 = { ...ref, seq: withoutAnkles(ref.seq, c.drop) };
      const got = pureBehind({ drawOrderFromDepth }, r2, 'run', r2.seq.frames.map((f) => f.depth));
      console.log(`  #336 review 1 — ankles missing on ${c.name}: tie ${got.tie} px, ${got.behind.filter((b, i) => b !== base.behind[i]).length} frame(s) ordered otherwise than with the ankles`);
      expect(got.tie).toBe(base.tie);
      expect(got.behind).toEqual(base.behind);
      expect(barMisses('run', r2, got.behind)).toEqual([]);
    }
    // Mutant: the knee depth given only where the shin is named too (the helper before the review).
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm336-knee-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      const path = join(d, 'src', 'depth.ts');
      const src = readFileSync(path, 'utf8');
      const from = 'if (du === undefined || lu === null) return null;';
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(path, src.replace(from, 'if (du === undefined || dl === undefined || lu === null || ll === null) return null;'));
      const m = (await import(join(d, 'src', 'draworder.ts'))) as { drawOrderFromDepth: typeof drawOrderFromDepth };
      const r2 = { ...ref, seq: withoutAnkles(ref.seq, cases[0]!.drop) };
      const got = pureBehind(m, r2, 'run', r2.seq.frames.map((f) => f.depth));
      const misses = barMisses('run', r2, got.behind);
      console.log(`  #336 review 1 mutant "knee needs the shin": ${misses.length} knee-protruding frame(s) drawn behind (${misses.join(', ')})`);
      expect(misses.length).toBeGreaterThan(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('a walk record with the shin signs of the table before #336 is refused by name with --draw-order depth (DEPTH_RECLEAN), read without it; a run record from before (the same signs) and a measured depth are read', () => {
    const dir = tempDir();
    const fresh = cleaned(FIXTURES.walk(), 'walk', dir, 'walk');
    // The table before #336 leaned a walk's foreshortened shin forward: the same record with every shin sign the other way.
    const doc = JSON.parse(readFileSync(fresh, 'utf8')) as { frames: Array<{ depth: Record<string, { sign: number }> }> };
    let flipped = 0;
    for (const f of doc.frames) for (const s of ['r_shin', 'l_shin']) if (f.depth[s] !== undefined && f.depth[s]!.sign !== 0) {
      f.depth[s]!.sign = -f.depth[s]!.sign;
      flipped++;
    }
    expect(flipped).toBe(28);
    const old = join(dir, 'walk.old.clean.json');
    writeFileSync(old, JSON.stringify(doc, null, 2));
    const r = retargeted('walk', true, { dir: join(dir, 'old'), sequence: old });
    console.log(`  #336 review 2 — ${r.ran.stderr.trim()}`);
    expect(r.ran.status).toBe(1);
    expect(r.ran.stderr).toContain(`DEPTH_RECLEAN: ${old} carries derived depth (clean --depth walk) whose foreshortened shin leans forward, the way the trunk faces, on 28 frame(s) (3, 4, 5, 6, 7, … +23 more): the sign table before rig-c/pose#336, where a walk's lifted foot read forward. --draw-order depth reads a walk at the ankle and would draw that foot in front of the supporting leg. Clean it again with this version (rig-pose clean --depth walk), which leans a foreshortened shin back in both gaits; a sequence cleaned with --depth run by an earlier release is read as it is (its signs did not change), and measured depth is not checked`);
    expect(existsSync(join(dir, 'old', 'walk.motion.json'))).toBe(false);
    // Without the flag nothing reads the order, and the record is read as before.
    expect(retargeted('walk', false, { dir: join(dir, 'old-off'), sequence: old }).ran.status).toBe(0);
    // Cleaned again, it is read.
    expect(retargeted('walk', true, { dir: join(dir, 'again'), sequence: cleaned(FIXTURES.walk(), 'walk', join(dir), 'walk2') }).ran.status).toBe(0);
    // A run record: the run's signs did not change, so a release before #336 wrote these bytes (the PR's sha256 table); read.
    const run = retargeted('run', true, { dir: join(dir, 'run') });
    expect(run.ran.status).toBe(0);
    expect(run.ran.stderr).not.toContain('DEPTH_RECLEAN');
    // Measured depth is a detector's, not the table's: the same forward shins marked measured are read.
    const measured = structuredClone(doc) as unknown as { frames: Array<{ depth: Record<string, { source: string }> }>; cleaned: { params: Record<string, unknown> } };
    for (const f of measured.frames) for (const v of Object.values(f.depth)) v.source = 'measured';
    delete measured.cleaned.params.depth;
    const mpath = join(dir, 'walk.measured.json');
    writeFileSync(mpath, JSON.stringify(measured, null, 2));
    const m = retargeted('walk', true, { dir: join(dir, 'measured'), sequence: mpath });
    expect(m.ran.stderr).not.toContain('DEPTH_RECLEAN');
    expect(m.ran.status).toBe(0);
  }, SLOW);
});
