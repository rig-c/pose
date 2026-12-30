import {
  afterEach,
  describe,
  expect,
  test,
  spawnSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  tmpdir,
  join,
  poseRawAnimation,
  ROOT,
  CLI,
  RIGC,
  MUTANTS,
  DEG,
  ANGLE_TOL,
  SLOW,
  type Pt,
  wrap,
  made,
  tempDir,
  type BoneSpec,
  writeRig,
  baseChains,
  baseMap,
  BASE,
  dir,
  type JointsDoc,
  poseDoc,
  cleanedDoc,
  cli,
  setup,
  retarget,
  fails,
  linesOf,
  loadBuild,
  byName,
  misses,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the command line', () => {
  test('an unknown flag is exit 2, naming it', () => {
    const c = setup();
    const r = retarget(c, ['--wobble', '1']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('unknown flag --wobble');
  });
  test('a missing --rig is exit 2', () => {
    const r = cli(['retarget', '--map', 'm.json', '--pose', 'p.json', '--out', 'o.json']);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('--rig is required');
  });
  test('POSE_NOT_CLEANED (#67): a sequence clean did not write is refused by name, with the command to run; control: the cleaned one runs and prints CLEAN', () => {
    const c = setup();
    const raw = join(c.dir, 'scan.json');
    writeFileSync(raw, JSON.stringify(poseDoc(BASE), null, 2));
    const r = cli(['retarget', '--rig', c.rig, '--map', c.map, '--pose', raw, '--out', c.out, '--build', c.build]);
    expect(r.status).toBe(1);
    const cleanOut = join(c.dir, 'scan.clean.json');
    expect(fails(r)).toEqual([`FAIL  POSE_NOT_CLEANED: ${raw} has no "cleaned" record; retarget reads a sequence rig-pose clean wrote (spikes, occlusion, smoothing; there is no flag to skip it). Run \`rig-pose clean --pose ${raw} --out ${cleanOut}\` (add --loop for one cycle of a gait) and retarget --pose ${cleanOut}`]);
    expect(existsSync(c.out)).toBe(false);
    // Running the named command makes the same file pass.
    expect(cli(['clean', '--pose', raw, '--out', cleanOut]).status).toBe(0);
    const ran = cli(['retarget', '--rig', c.rig, '--map', c.map, '--pose', cleanOut, '--out', c.out, '--build', c.build]);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    expect(linesOf(ran, 'CLEAN')).toHaveLength(1);
    expect(linesOf(ran, 'CLEAN')[0]).toStartWith('CLEAN  rig-pose-clean/1: legs 5, rest 7, no loop; no spike, frames 0, 1, 14, 15 untested (a clip end cuts the 5-frame window); jitter (mean |second difference| of y) ');
    // The fixture's own record (windows of 1) says so on the line.
    const r1 = retarget(c);
    expect(r1.status).toBe(0);
    expect(linesOf(r1, 'CLEAN')).toEqual([expect.stringContaining('CLEAN  rig-pose-clean/1: legs 1, rest 1 — no smoothing, no loop; no spike')]);
  }, SLOW);

  test('--smooth is an alias (#67): it prints so, and --smooth 7 lands byte-identical to --smooth 1', () => {
    const c = setup();
    const r7 = retarget(c, ['--smooth', '7', '--report', join(c.dir, 'r7.json')]);
    expect(r7.stderr).toBe('');
    expect(r7.status).toBe(0);
    const out7 = readFileSync(c.out);
    const build7 = readFileSync(join(c.build, 'skeleton.model.json'));
    expect(linesOf(r7, 'SMOOTH')).toEqual(['SMOOTH --smooth is carried by clean; ignored (given 7; this sequence was cleaned with legs 1, rest 1)']);
    rmSync(c.out);
    const r1 = retarget(c, ['--smooth', '1', '--report', join(c.dir, 'r1.json')]);
    expect(r1.status).toBe(0);
    expect(linesOf(r1, 'SMOOTH')).toEqual(['SMOOTH --smooth is carried by clean; ignored (given 1; this sequence was cleaned with legs 1, rest 1)']);
    expect(readFileSync(c.out).equals(out7)).toBe(true);
    expect(readFileSync(join(c.build, 'skeleton.model.json')).equals(build7)).toBe(true);
    expect(readFileSync(join(c.dir, 'r1.json')).equals(readFileSync(join(c.dir, 'r7.json')))).toBe(true);
    // Control: without --smooth, no alias line, and the same bytes again.
    rmSync(c.out);
    const r0 = retarget(c);
    expect(r0.status).toBe(0);
    expect(linesOf(r0, 'SMOOTH')).toEqual([]);
    expect(readFileSync(c.out).equals(out7)).toBe(true);
    // The known angles still land under the alias.
    expect(misses(c.build, BASE)).toEqual([]);
  }, SLOW);

  test('--out into a directory that does not exist (#239): made once the run is green, and a line says so', () => {
    const c = setup();
    const out = join(c.dir, 'no', 'such', 'motion.json');
    const r = cli(['retarget', '--rig', c.rig, '--map', c.map, '--pose', c.pose, '--out', out, '--build', c.build]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout.split('\n')).toContain(`  made directory ${join(c.dir, 'no', 'such')} — it did not exist; --out ${out} and --report ${join(c.dir, 'no', 'such', 'motion.report.json')} are written into it`);
    expect(existsSync(out)).toBe(true);
  });
  test('ARG_PATH: --out under a file is refused up front; nothing written', () => {
    const c = setup();
    writeFileSync(join(c.dir, 'no'), '');
    const out = join(c.dir, 'no', 'such', 'motion.json');
    const r = cli(['retarget', '--rig', c.rig, '--map', c.map, '--pose', c.pose, '--out', out, '--build', c.build, '--report', join(c.dir, 'report.json')]);
    expect(r.status).toBe(1);
    expect(fails(r)).toEqual([`FAIL  ARG_PATH: --out ${out} — ${join(c.dir, 'no')} is a file, so directory ${join(c.dir, 'no', 'such')} cannot be made under it`]);
    expect(r.stdout).toBe('');
    expect(existsSync(c.build)).toBe(false);
  });
  test('ARG_PATH: --report under a file, the same', () => {
    const c = setup();
    writeFileSync(join(c.dir, 'gone'), '');
    const report = join(c.dir, 'gone', 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.status).toBe(1);
    expect(fails(r)).toEqual([`FAIL  ARG_PATH: --report ${report} — ${join(c.dir, 'gone')} is not a directory`]);
    expect(existsSync(c.out)).toBe(false);
    expect(existsSync(c.build)).toBe(false);
  });
  test('control: --build and --render into directories not there yet are made', () => {
    const c = setup();
    const build = join(c.dir, 'deep', 'er', 'build');
    const render = join(c.dir, 'deep', 'est', 'render');
    const r = cli(['retarget', '--rig', c.rig, '--map', c.map, '--pose', c.pose, '--out', c.out, '--build', build, '--render', render]);
    expect(r.status).toBe(0);
    expect(existsSync(join(build, 'skeleton.model.json'))).toBe(true);
    expect(existsSync(render)).toBe(true);
  }, SLOW);
});

describe('an aim between two points ("eye_r>eye_l") turns the head by its eye line', () => {
  const headBones = (b: BoneSpec[]): BoneSpec[] => [
    ...b,
    { name: 'head', parent: 'neck', x: 0, y: 20 },
    { name: 'eye_r', parent: 'head', x: -6, y: 10 },
    { name: 'eye_l', parent: 'head', x: 6, y: 10 },
  ];
  const tilt = (i: number): number => 25 * Math.sin(i * 0.6) + (i === 0 ? 30 : 0);
  /** The eyes tilted by tilt(i), Spine degrees, about their midpoint. */
  const eyes = (i: number, j: JointsDoc): void => {
    const r = j.r_eye!.at as Pt;
    const l = j.l_eye!.at as Pt;
    const mid: Pt = [(r[0] + l[0]) / 2, (r[1] + l[1]) / 2];
    const d = dir(tilt(i), 6);
    j.r_eye = { state: 'observed', at: [mid[0] - d[0], mid[1] - d[1]], score: 0.9 };
    j.l_eye = { state: 'observed', at: [mid[0] + d[0], mid[1] + d[1]], score: 0.9 };
  };
  const mapWith = (aim: string): Record<string, unknown> => ({
    ...baseMap(),
    chains: [...baseChains(), { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: [aim] }],
  });

  test('the eye line lands on the pose\'s, read back by rig-c\'s poser', () => {
    const c = setup({ rig: { bones: headBones }, map: mapWith('eye_r>eye_l'), pose: poseDoc(BASE, eyes) });
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'LAND').some((l) => l.startsWith('LAND   bone "head" aim'))).toBe(true);
    const doc = loadBuild(c.build);
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: BASE.n - 1 }, () => BASE.dt));
    const off: string[] = [];
    poses.forEach((p, i) => {
      const b = byName(p.bones);
      const er = b.get('eye_r')!;
      const el = b.get('eye_l')!;
      const got = Math.atan2(el.worldY - er.worldY, el.worldX - er.worldX) * DEG;
      if (Math.abs(wrap(got - tilt(i))) > ANGLE_TOL) off.push(`frame ${i}: eye line ${got.toFixed(4)}° want ${tilt(i).toFixed(4)}°`);
    });
    expect(off).toEqual([]);
  }, SLOW);

  test('an end that does not turn with the bone is refused by name', () => {
    const c = setup({ rig: { bones: headBones }, map: mapWith('eye_r>neck'), pose: poseDoc(BASE, eyes) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.includes('MAP_AIM_DESCENDS') && l.includes('"neck"') && l.includes('bone "head"'))).toBe(true);
    expect(existsSync(c.out)).toBe(false);
  }, SLOW);

  test('two ends at one point are refused: the direction is undefined', () => {
    const c = setup({ rig: { bones: headBones }, map: mapWith('eye_r>eye_r'), pose: poseDoc(BASE, eyes) });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.includes('MAP_AIM_LENGTH') && l.includes('"eye_r"'))).toBe(true);
  }, SLOW);
});

describe('--build keeps a build rigc can draw where it was copied', () => {
  test('rigc render reads the kept build (its pages travel with it)', () => {
    const c = setup();
    const r = retarget(c);
    expect(r.status).toBe(0);
    const out = join(c.dir, 'render');
    const rr = spawnSync(process.execPath, [RIGC, 'render', '--candidate', c.build, '--animation', 'dance', '--out', out], { encoding: 'utf8' });
    expect(`${rr.stdout}${rr.stderr}`).not.toContain('nothing at');
    expect(rr.status).toBe(0);
    expect(existsSync(join(out, 'dance', 'contact.png'))).toBe(true);
  }, SLOW);
});

describe('a rig point may be the midpoint of two ("a+b")', () => {
  const midMap = (): Record<string, unknown> => ({
    ...baseMap(),
    chains: baseChains().map((c) => (c.name === 'trunk' ? { ...c, aim: ['sleeve_r0+sleeve_l0'] } : c)),
    translate: { bone: 'hip', joint: 'mid_hip', scale: { pose: ['mid_hip', 'neck'], rig: ['leg_r0+leg_l0', 'neck'] } },
  });

  test('the trunk aimed at the shoulders\' midpoint, and the scale from the legs\' midpoint: the card\'s pose lands', () => {
    // The stick rig's shoulders' midpoint is on the chest's y axis, as its neck is, and the legs' midpoint is the hip.
    const c = setup({ map: midMap() });
    const r = retarget(c);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SCALE')[0]).toContain('1.50000 rig units per picture px (rig 150.00 / pose median 100.00)');
    expect(misses(c.build, BASE)).toEqual([]);
  }, SLOW);

  test('each half of a midpoint aim must turn with the bone', () => {
    const map = midMap();
    map.chains = baseChains().map((ch) => (ch.name === 'trunk' ? { ...ch, aim: ['sleeve_r0+hip'] } : ch));
    const c = setup({ map });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r)).toContain('FAIL  MAP_AIM_DESCENDS: chain "trunk" — bone "chest" aims at "hip", which does not descend from it; turning "chest" would not turn that direction');
    expect(existsSync(c.out)).toBe(false);
  }, SLOW);

  test('a missing half is named, in an aim and in the scale; three halves are not a point', () => {
    const map = midMap();
    map.chains = baseChains().map((ch) => (ch.name === 'trunk' ? { ...ch, aim: ['sleeve_r0+sleeve_x9'] } : ch));
    map.translate = { bone: 'hip', joint: 'mid_hip', scale: { pose: ['mid_hip', 'neck'], rig: ['leg_r0+leg_x9', 'neck'] } };
    const c = setup({ map });
    const r = retarget(c);
    expect(r.status).toBe(1);
    expect(fails(r)).toContain('FAIL  MAP_AIM_EXISTS: chain "trunk" — bone "chest" aims at "sleeve_x9" (of "sleeve_r0+sleeve_x9"), which is not in the rig');
    expect(fails(r)).toContain('FAIL  MAP_BONE_EXISTS: "translate" "scale.rig" — "leg_r0+leg_x9" reads "leg_x9", which is not a bone in the rig (a point is a bone name, name:tip, or a+b)');
    const map3 = midMap();
    map3.chains = baseChains().map((ch) => (ch.name === 'trunk' ? { ...ch, aim: ['sleeve_r0+sleeve_l0+neck'] } : ch));
    const c3 = setup({ map: map3 });
    const r3 = retarget(c3);
    expect(r3.status).toBe(1);
    expect(fails(r3)).toEqual([`FAIL  MAP_POINT: chain "trunk" names the point "sleeve_r0+sleeve_l0+neck"; a point is a bone name, name:tip (the end of its x axis), or a+b (the midpoint of two of those)`]);
  }, SLOW);
});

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
