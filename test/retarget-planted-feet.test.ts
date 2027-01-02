import {
  afterEach,
  describe,
  expect,
  test,
  createHash,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  join,
  ROOT,
  MUTANTS,
  SLOW,
  made,
  setup,
  retarget,
  fails,
  linesOf,
} from './retarget-fixture.ts';
import { walk, WALK_FLAGS, gait, GAIT_FLAGS, wave, WAVE_FLAGS } from './retarget-planted-feet-fixtures.ts';
import { type Rep, run, figures, row, held } from './retarget-planted-feet-measurements.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#251: --reduce-keep-planted keeps the supporting leg chain dense on its support frames', () => {
  test('measured: the supporting ankle against the dense run on support frames, with and without --reduce', () => {
    for (const [name, mk, flags] of [['wave', wave, WAVE_FLAGS], ['walk', () => setup({ pose: walk() }), WALK_FLAGS], ['#94 gait', () => setup({ pose: gait() }), GAIT_FLAGS]] as const) {
      const c = mk();
      const dense = run(c, [...flags]);
      if (dense.ran.status !== 0) console.log(dense.ran.stderr.slice(0, 2000));
      expect(dense.ran.status).toBe(0);
      console.log(linesOf(dense.ran, "FEET").join("\n"));
      console.log(`  #251 ${name}: supports ${dense.rep.feet.supports.map((s) => `${s.side} ${s.frames[0]}–${s.frames[1]}`).join(', ')}; rig leg r ${dense.rep.feet.rigLeg.r.toFixed(2)}`);
      console.log(row(`${name} dense`, figures(dense, dense)));
      for (const extra of [['--reduce', '1'], ['--reduce', '1', '--reduce-hip', '0.5'], ['--reduce', '1', '--reduce-keep-planted'], ['--reduce', '1', '--reduce-hip', '0.5', '--reduce-keep-planted']]) {
        const red = run(c, [...flags, ...extra]);
        expect(red.ran.status).toBe(0);
        const keys = [...red.keyed].map(([k, v]) => `${k} ${v.size}`).join(', ');
        console.log(row(`${name} ${extra.join(' ')}`, figures(dense, red)) + `; leg keys ${keys}`);
        for (const l of linesOf(red.ran, 'REDUCE').filter((x) => x.includes('ankle drift'))) console.log(`    ${l}`);
      }
    }
  }, SLOW);

  const KEEP = ['--reduce', '1', '--reduce-keep-planted'];

  test('control: every support-span frame is keyed on each supporting leg bone, and the planted ankle lands as dense within the support tolerance', () => {
    for (const [name, pose, flags] of [['walk', walk(), WALK_FLAGS], ['#94 gait', gait(), GAIT_FLAGS]] as const) {
      const c = setup({ pose });
      const dense = run(c, [...flags]);
      expect(dense.ran.status).toBe(0);
      const x = run(c, [...flags, ...KEEP]);
      expect(x.ran.status).toBe(0);
      for (const s of x.rep.feet.supports) {
        for (const bone of [`leg_${s.side}0`, `leg_${s.side}1`]) {
          for (const prop of ['rotate', 'scalex']) {
            const keyed = x.keyed.get(`${bone} ${prop}`)!;
            for (let i = s.frames[0]; i <= s.frames[1]; i++) expect(keyed.has(i)).toBe(true);
          }
        }
      }
      const { rows, worst } = held(dense, x);
      // One support row per side that supports, held to the plant's own tolerance (no --reduce-hip).
      expect(new Set(rows.map((l) => l.bone))).toEqual(new Set(x.rep.feet.supports.map((s) => `leg_${s.side}1:tip`)));
      for (const l of rows) {
        expect(l.tolerance).toBeLessThan(0.03);
        expect(l.worst).toBeLessThanOrEqual(l.tolerance);
      }
      expect(worst).toBeLessThanOrEqual(Math.min(...rows.map((l) => l.tolerance)));
      // The drift line prints both figures, and the report carries the support one.
      expect(linesOf(x.ran, 'REDUCE').filter((l) => l.includes('on them, kept dense (--reduce-keep-planted)')).length).toBeGreaterThan(0);
      for (const d of x.rep.reduce!.ankleDrift) {
        if (d.support === undefined) throw new Error(`${name}: ${d.bone} has no support figure`);
        if (d.support !== null) expect(d.support.units).toBeLessThan(d.units);
      }
    }
  }, SLOW);

  test('without the flag the reduced bytes are origin/main\'s (the wave, pinned at 6ddcdb8), and the report has no support rows', () => {
    const PINNED: Array<[string[], string]> = [
      [['--leg-scale', '0.8,1.05', '--plant-feet', '--reduce', '0.5', '--reduce-hip', '0.5'], 'aafb26e64fb0ae4b4035a9e0eab880e3428bd58e7415f5c8dae9d53db35cd674'],
      [['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07', '--reduce', '1'], 'dd0d48176b0d2d81d07162fe24ed903be64cc2212a541722be5bd3133d2ddbe8'],
    ];
    for (const [flags, sha] of PINNED) {
      const c = wave();
      const report = join(c.dir, 'report.json');
      const ran = retarget(c, [...flags, '--report', report]);
      expect(ran.status).toBe(0);
      expect(createHash('sha256').update(readFileSync(c.out)).digest('hex')).toBe(sha);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as Rep & { options: Record<string, unknown> };
      expect(rep.landings.some((l) => 'on' in l)).toBe(false);
      expect(rep.reduce!.ankleDrift.some((d) => 'support' in d)).toBe(false);
      expect('reduceKeepPlanted' in rep.options).toBe(false);
    }
  }, SLOW);

  test('refused by name without --reduce or without --plant-feet', () => {
    const c = setup({ pose: gait() });
    for (const [flags, missing] of [[['--plant-feet', '--reduce-keep-planted'], '--reduce;'], [['--reduce', '1', '--reduce-keep-planted'], '--plant-feet;'], [['--reduce-keep-planted'], '--reduce and --plant-feet;']] as const) {
      const r = retarget(c, [...flags]);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(`--reduce-keep-planted is given without ${missing}`);
      expect(existsSync(c.out)).toBe(false);
    }
  });

  // The option dropped silently — parsed, but no frame kept — must make the support landing red, by name.
  const DROPS: Array<{ name: string; file: string; from: string; to: string }> = [
    { name: 'the support frames not added to keep', file: 'run-reduce.ts', from: 'if (mapped.has(b)) add(b, ...frames);', to: 'if (mapped.has(b)) add(b);' },
    { name: 'the flag not passed to the reduction', file: 'run.ts', from: 'reduceTracks(r, map, rest, a.reduce, a.reduceHip, a.reduceKeepPlanted === true)', to: 'reduceTracks(r, map, rest, a.reduce, a.reduceHip, false)' },
  ];
  for (const mu of DROPS) {
    test(`mutant: ${mu.name} — POSE_LANDS names the supporting ankle on its support frames`, () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', mu.file);
        const before = readFileSync(path, 'utf8');
        expect(before.split(mu.from)).toHaveLength(2);
        writeFileSync(path, before.replace(mu.from, mu.to));
        const c = setup({ pose: walk() });
        const ctl = run(c, [...WALK_FLAGS, ...KEEP]);
        expect(ctl.ran.status).toBe(0);
        const m = run(c, [...WALK_FLAGS, ...KEEP], join(d, 'cli.ts'));
        expect(m.ran.status).toBe(1);
        const miss = fails(m.ran).filter((l) => l.includes('POSE_LANDS') && /bone "leg_[rl]1:tip" ankle on its support frames \(kept dense\)/.test(l));
        expect(miss.length).toBeGreaterThan(0);
        console.log(`  mutant "${mu.name}": ${miss[0]!.slice(0, 220)}`);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);
  }
});
