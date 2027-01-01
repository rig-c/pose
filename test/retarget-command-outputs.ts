import {
  describe,
  expect,
  test,
  spawnSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  tmpdir,
  join,
  ROOT,
  CLI,
  MUTANTS,
  SLOW,
  tempDir,
  writeRig,
  baseChains,
  baseMap,
  BASE,
  poseDoc,
  cleanedDoc,
  setup,
  retarget,
  linesOf,
} from './retarget-fixture.ts';

export function registerCommandOutputs(): void {
  describe('JITTER: each keyed bone against its map pair (#236)', () => {
    type JitterRow = { bone: string; chain: string; against: string | null; rig: number | null; pair: number | null; ratio: number | null; triples: number; reach: boolean };
    const run = (cliPath = CLI) => {
      const c = setup();
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report], cliPath);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      return { lines: linesOf(r, 'JITTER'), jitter: (JSON.parse(readFileSync(report, 'utf8')) as { jitter: JitterRow[] }).jitter };
    };
    const worst = (rows: JitterRow[]) => rows.reduce((m, x) => ((x.ratio ?? 0) > (m.ratio ?? 0) ? x : m));

    test('a line for every bone a chain keys, in map order; on the synthetic pose each is its pair\'s (1.00×)', () => {
      const { lines, jitter } = run();
      const keyed = baseChains().flatMap((c) => c.bones);
      expect(jitter.map((j) => j.bone)).toEqual(keyed);
      expect(lines).toHaveLength(keyed.length);
      expect(lines[0]).toStartWith('JITTER bone "chest" (chain "trunk", mid_hip → neck): mean |Δ²| of the keyed local rotation as posed ');
      expect(jitter.find((j) => j.bone === 'sleeve_r1')!.against).toBe('sleeve_r0');
      expect(jitter.find((j) => j.bone === 'sleeve_r0')!.against).toBe('chest');
      for (const j of jitter) {
        expect(j.triples).toBe(BASE.n - 2);
        if (j.ratio !== null) expect(Math.abs(j.ratio - 1)).toBeLessThan(0.02);
      }
    }, SLOW);

    test('mutant: one bone\'s aim made noisy (±2° on alternate frames) — its JITTER names it, the worst ratio of the run', () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'retarget-keys.ts');
        const from = '  // Keys: the bone\'s turn less the turn of the nearest mapped bone above it.\n';
        const before = readFileSync(path, 'utf8');
        expect(before.split(from)).toHaveLength(2);
        writeFileSync(path, before.replace(from, `${from}  { const noisy = direct.targets.get('leg_l1')!; for (let i = 0; i < n; i++) noisy[i] = noisy[i]! + (i % 2 === 0 ? 2 : -2); }\n`));
        const { lines, jitter } = run(join(d, 'cli.ts'));
        const w = worst(jitter);
        expect(w.bone).toBe('leg_l1');
        expect(w.ratio!).toBeGreaterThan(3);
        expect(lines.find((l) => l.startsWith('JITTER bone "leg_l1"'))).toMatch(/\(\d+\.\d\d×\)/);
        // Its neighbours keep their pair's figure: the noise is named on the one bone that carries it.
        for (const j of jitter) if (j.bone !== 'leg_l1' && j.ratio !== null) expect(Math.abs(j.ratio - 1)).toBeLessThan(0.02);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }, SLOW);
  });

  describe('--build writes the same bytes in any folder, and no path out of it', () => {
    test('two identical runs in two folders at different depths: byte-identical build, motion and report', () => {
      const root = tempDir();
      const runIn = (dir: string): string => {
        mkdirSync(dir, { recursive: true });
        writeRig(dir);
        writeFileSync(join(dir, 'map.json'), JSON.stringify(baseMap(), null, 2));
        writeFileSync(join(dir, 'pose.json'), JSON.stringify(cleanedDoc(poseDoc(BASE)), null, 2));
        const r = spawnSync(process.execPath, [CLI, 'retarget', '--rig', 'rig', '--map', 'map.json', '--pose', 'pose.json', '--out', 'motion.json', '--build', 'build', '--report', 'report.json'], { cwd: dir, encoding: 'utf8' });
        expect(r.status).toBe(0);
        return dir;
      };
      const a = runIn(join(root, 'a'));
      const b = runIn(join(root, 'deep', 'er', 'b'));
      for (const f of ['build/skeleton.model.json', 'build/skeleton.json', 'build/skeleton.atlas', 'motion.json', 'report.json']) {
        expect(readFileSync(join(b, f)).equals(readFileSync(join(a, f)))).toBe(true);
      }
      const model = readFileSync(join(a, 'build', 'skeleton.model.json'), 'utf8');
      expect(model).not.toContain(root);
      expect(model).not.toContain(tmpdir());
      const pages = (JSON.parse(model) as { images: Array<{ page: string }> }).images.map((i) => i.page);
      expect(pages.length).toBeGreaterThan(0);
      for (const p of pages) expect(p.startsWith('../rig/images/')).toBe(true);
    }, SLOW);
  });
}
