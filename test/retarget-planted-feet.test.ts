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
  poseRawAnimation,
  clean,
  readPoseSequence,
  writePoseSequence,
  walkCycle,
  walkDoc,
  ROOT,
  CLI,
  MUTANTS,
  ORIGIN_TOL,
  SLOW,
  type Pt,
  made,
  tempDir,
  type Motion,
  BASE,
  dir,
  add,
  positions,
  poseDoc,
  type Ran,
  cli,
  type Case,
  setup,
  retarget,
  fails,
  linesOf,
  loadBuild,
  byName,
  motionOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#251: --reduce-keep-planted keeps the supporting leg chain dense on its support frames', () => {
  /** One gait cycle, frames; the walk repeats it CYCLES times, at 24 fps. */
  const C = 24;
  const CYCLES = 3;
  const NN = C * CYCLES;
  const phase = (i: number): number => (2 * Math.PI * (i % C)) / C;
  /**
   * A walk that travels: the thighs swinging ±20° a cycle in opposition, the swinging foot lifted up to 10 px, and the
   * hips carried forward in the picture by exactly what keeps the supporting ankle's x still (the lower foot supports;
   * a change of support takes the new one's x). Under --plant-feet each supporting ankle is held where it planted: one
   * support span per foot per half cycle, the body travelling over it.
   */
  function walk(): Record<string, unknown> {
    const m: Motion = {
      ...BASE,
      n: NN,
      dt: 1 / 24,
      trunk: (i) => 90 + 4 * Math.sin(2 * phase(i)),
      ru: (i) => -100 - 15 * Math.sin(phase(i)),
      rf: (i) => -80 - 15 * Math.sin(phase(i)) + 5 * Math.sin(2 * phase(i)),
      lu: (i) => -80 + 15 * Math.sin(phase(i)),
      lf: (i) => -100 + 15 * Math.sin(phase(i)) - 5 * Math.sin(2 * phase(i)),
      rt: (i) => -90 + 20 * Math.sin(phase(i)),
      rs: (i) => -95 + 20 * Math.sin(phase(i)),
      lt: (i) => -90 - 20 * Math.sin(phase(i)),
      ls: (i) => -90 - 20 * Math.sin(phase(i)),
      hip: () => [0, 0],
    };
    const lift = (i: number) => ({ r: 10 * Math.max(0, Math.cos(phase(i))), l: 10 * Math.max(0, -Math.cos(phase(i))) });
    const support = (i: number): 'r' | 'l' => (lift(i).r <= lift(i).l ? 'r' : 'l');
    const ankleX = (i: number, s: 'r' | 'l') => positions(m, i)[`${s}_ankle`]![0];
    const dx: number[] = [0];
    for (let i = 1; i < NN; i++) dx.push(dx[i - 1]! + ankleX(i - 1, support(i)) - ankleX(i, support(i)));
    return poseDoc(m, (i, j) => {
      for (const [name, at] of Object.entries(j)) {
        const a = at.at as Pt;
        j[name] = { ...at, at: [a[0] + dx[i]!, a[1] - (name === 'r_ankle' ? lift(i).r : name === 'l_ankle' ? lift(i).l : 0)] };
      }
    });
  }
  const WALK_FLAGS = ['--plant-feet'];

  /** #94's gait (the #47 fixture): knees bending toward the camera, scaled legs, the hip planted over them, the free left ankle 0.03 leg lengths up on frames 8–15 and planted by --stance. */
  const THIGH = -95;
  const SHIN = -97;
  const GN = 24;
  const bendF = (i: number): number => (i < 6 || i > 18 ? 1 : 1 - 0.15 * Math.sin(((i - 6) / 12) * Math.PI));
  const V = add(dir(THIGH, 80), dir(SHIN, 70));
  function gait(): Record<string, unknown> {
    const still: Motion = { ...BASE, n: GN, dt: 1 / 24, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };
    const pic = Math.hypot(V[0], V[1]);
    return poseDoc(still, (i, j) => {
      const f = bendF(i);
      const drop: Pt = [(1 - f) * V[0], (1 - f) * V[1]];
      for (const [name, at] of Object.entries(j)) {
        const a = at.at as Pt;
        if (name.endsWith('_ankle') || name.endsWith('_knee')) continue;
        j[name] = { ...at, at: [a[0] + drop[0], a[1] + drop[1]] };
      }
      for (const s of ['r', 'l'] as const) {
        const hip = j[`${s}_hip`]!.at as Pt;
        const knee = add(hip, dir(THIGH, 80 * f));
        const ankle = add(knee, dir(SHIN, 70 * f));
        const lift = s === 'l' && i >= 8 && i <= 15 ? 0.03 * pic : 0;
        j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
        j[`${s}_ankle`] = { state: 'observed', at: [ankle[0], ankle[1] - lift], score: 0.9 };
      }
    });
  }
  const GAIT_FLAGS = ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07'];

  interface Rep {
    frameTimes: number[];
    landings: Array<{ bone: string; kind: string; worst: number; frame: number; tolerance: number; on?: 'support' | 'off-support' }>;
    feet: { rigLeg: { r: number; l: number }; supports: Array<{ side: 'r' | 'l'; frames: [number, number] }>; reading: { plants: Array<{ horizontalLegs: number; verticalLegs: number }> } };
    reduce: null | { ankleDrift: Array<{ bone: string; side: 'r' | 'l'; plant: number; reduce: number; units: number; legLengths: number; support?: { reduce: number; units: number; legLengths: number } | null }> };
  }
  interface Read {
    ran: Ran;
    rep: Rep;
    ankle: { r: Pt[]; l: Pt[] };
    /** Rotate (and scalex) key times on each leg bone, by frame index. */
    keyed: Map<string, Set<number>>;
  }
  /** One run: its report, and its gated build posed by rig-c, read independently — each shin's tip on every frame. */
  function run(c: Case, extra: string[], cliPath = CLI): Read {
    const report = join(c.dir, 'report.json');
    const ran = retarget(c, [...extra, '--report', report], cliPath);
    if (ran.status !== 0) return { ran, rep: null as unknown as Rep, ankle: { r: [], l: [] }, keyed: new Map() };
    const rep = JSON.parse(readFileSync(report, 'utf8')) as Rep;
    const doc = loadBuild(c.build);
    const steps = rep.frameTimes.slice(1).map((t, i) => t - rep.frameTimes[i]!);
    const ankle: Read['ankle'] = { r: [], l: [] };
    for (const p of poseRawAnimation(doc, 'dance', steps, {}, 'animation')) {
      const b = byName(p.bones);
      for (const s of ['r', 'l'] as const) {
        const shin = b.get(`leg_${s}1`)!;
        ankle[s].push([shin.worldX + shin.a * 70, shin.worldY + shin.c * 70]);
      }
    }
    const keyed = new Map<string, Set<number>>();
    const frameOf = new Map(rep.frameTimes.map((t, i) => [Number(t.toFixed(6)), i]));
    for (const tr of motionOf(c.out).animations.dance!.tracks) {
      if (!['leg_r0', 'leg_r1', 'leg_l0', 'leg_l1'].includes(tr.bone) || (tr.property !== 'rotate' && tr.property !== 'scalex')) continue;
      keyed.set(`${tr.bone} ${tr.property}`, new Set(tr.keys.map((k) => frameOf.get(Number(k.t.toFixed(6))) ?? -1)));
    }
    return { ran, rep, ankle, keyed };
  }
  interface Figures {
    /** The supporting ankle against the dense run's, over every support frame: units. */
    max: number;
    p95: number;
    /** The same, in that side's rig leg at setup. */
    maxLegs: number;
    /** The posed build's own slide figure: the worst horizontal drift of a supporting ankle over a support span (the FEET line), leg lengths. */
    slide: number;
    /** The supporting ankle's largest move between two consecutive frames of one support span, leg lengths. */
    step: number;
  }
  function figures(dense: Read, x: Read): Figures {
    const errs: number[] = [];
    let maxLegs = 0;
    let step = 0;
    for (const s of dense.rep.feet.supports) {
      const leg = dense.rep.feet.rigLeg[s.side];
      for (let i = s.frames[0]; i <= s.frames[1]; i++) {
        const a = x.ankle[s.side][i]!;
        const d = dense.ankle[s.side][i]!;
        const e = Math.hypot(a[0] - d[0], a[1] - d[1]);
        errs.push(e);
        maxLegs = Math.max(maxLegs, e / leg);
        if (i > s.frames[0]) {
          const p = x.ankle[s.side][i - 1]!;
          step = Math.max(step, Math.hypot(a[0] - p[0], a[1] - p[1]) / leg);
        }
      }
    }
    errs.sort((p, q) => p - q);
    return { max: errs.at(-1)!, p95: errs[Math.min(errs.length - 1, Math.ceil(0.95 * errs.length) - 1)]!, maxLegs, slide: Math.max(...x.rep.feet.reading.plants.map((p) => p.horizontalLegs)), step };
  }
  const row = (name: string, f: Figures) => `  #251 ${name}: support-frame ankle vs dense max ${f.max.toExponential(3)} units (${f.maxLegs.toExponential(3)} leg lengths), p95 ${f.p95.toExponential(3)}; slide (FEET worst horizontal drift) ${f.slide.toFixed(5)} leg lengths; largest one-frame step ${f.step.toFixed(5)} leg lengths`;

  /** The public example, as the README's #240 figure runs it. */
  const WAVE_FLAGS = ['--leg-scale', '0.8,1.05', '--plant-feet'];
  function wave(): Case {
    const ex = join(ROOT, 'examples', 'wave');
    const dir = tempDir();
    return { dir, rig: join(ex, 'rig'), map: join(ex, 'map.json'), pose: join(ex, 'pose.json'), out: join(dir, 'motion.out.json'), build: join(dir, 'build') };
  }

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
  /** The supporting side's ankle on its support frames: the report's support row, and the independent worst against the dense run. */
  function held(dense: Read, x: Read): { rows: Rep['landings']; worst: number } {
    const rows = x.rep.landings.filter((l) => l.kind === 'foot' && l.on === 'support');
    return { rows, worst: figures(dense, x).max };
  }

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
  const DROPS: Array<{ name: string; from: string; to: string }> = [
    { name: 'the support frames not added to keep', from: 'if (mapped.has(b)) add(b, ...frames);', to: 'if (mapped.has(b)) add(b);' },
    { name: 'the flag not passed to the reduction', from: 'reduceTracks(r, map, rest, a.reduce, a.reduceHip, a.reduceKeepPlanted === true)', to: 'reduceTracks(r, map, rest, a.reduce, a.reduceHip, false)' },
  ];
  for (const mu of DROPS) {
    test(`mutant: ${mu.name} — POSE_LANDS names the supporting ankle on its support frames`, () => {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', 'run.ts');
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

describe('#285: an in-place run under --plant-feet --leg-scale — the planted heights repeat with the cycle, and a hand-over stays within the blend', () => {
  /** One stride, frames, at 24 fps; the sequence repeats it CYCLES times. Odd, so the two halves differ by a frame. */
  const C = 19;
  const CYCLES = 10;
  const NN = C * CYCLES;
  const DT = 1 / 24;
  /** The issue's bars: cycle 1 against cycle CYCLES within the landing check's origin tolerance; every printed shift under 0.05 leg lengths. */
  const LOOP_UNITS = ORIGIN_TOL;
  const SHIFT_LEGS = 0.05;
  /** The blend's bounds (`STANCE_BOUNDS`): a shift between neighbouring spans the incoming leg can take as a stretch of at most 0.08. */
  const BOUNDS: [number, number] = [0.92, 1.08];
  const phase = (i: number): number => (2 * Math.PI * (i % C)) / C;
  /** A side's swing weight on frame i: 0 on its supporting half, rising at once off the floor (√sin) on its swinging half. */
  const swing = (i: number, s: 'r' | 'l'): number => {
    const u = ((i % C) / C + (s === 'l' ? 0.5 : 0)) % 1;
    return u < 0.5 ? 0 : Math.sqrt(Math.sin((Math.PI * (u - 0.5)) / 0.5));
  };
  /**
   * A run in place, `clean --loop`ed: the thighs swinging ±20° a stride in opposition, the pelvis bobbing 2 px twice a
   * stride, and the swinging thigh drawn foreshortened to 1 − 0.45·w of its length (w = `swing`, the shin carried with
   * the knee), so the foot leaving the floor rises 0.08–0.12 leg lengths in the picture on its first frame off it — the
   * frame the other foot first reads 0.02 leg lengths lower, so support passes on it. No flight.
   */
  function runInPlace(): Record<string, unknown> {
    const m: Motion = {
      ...BASE,
      n: NN,
      dt: DT,
      trunk: () => 90,
      ru: () => -100,
      rf: () => -95,
      lu: () => -80,
      lf: () => -85,
      rt: (i) => -90 + 20 * Math.sin(phase(i)),
      rs: (i) => -95 + 20 * Math.sin(phase(i)),
      lt: (i) => -90 - 20 * Math.sin(phase(i)),
      ls: (i) => -90 - 20 * Math.sin(phase(i)),
      hip: (i) => [0, 2 * Math.cos(2 * phase(i))],
    };
    const doc = poseDoc(m, (i, j) => {
      for (const s of ['r', 'l'] as const) {
        const h = j[`${s}_hip`]!.at as Pt;
        const k = j[`${s}_knee`]!.at as Pt;
        const a = j[`${s}_ankle`]!.at as Pt;
        const f = 1 - 0.45 * swing(i, s);
        const k2: Pt = [h[0] + (k[0] - h[0]) * f, h[1] + (k[1] - h[1]) * f];
        j[`${s}_knee`] = { ...j[`${s}_knee`], at: k2 };
        j[`${s}_ankle`] = { ...j[`${s}_ankle`], at: [a[0] + k2[0] - k[0], a[1] + k2[1] - k[1]] };
      }
    });
    const seq = readPoseSequence(JSON.stringify(doc), 'fixture');
    const c = clean(seq, { loop: true, legs: 1, rest: 1 }, undefined, 'fixture');
    expect(c.seq.travel).toBe('in-place');
    return JSON.parse(writePoseSequence(c.seq)) as Record<string, unknown>;
  }
  interface Span {
    side: 'r' | 'l';
    frames: [number, number];
  }
  interface Rep {
    feet: {
      supports: Span[];
      jumps: unknown[];
      floor: number;
      shifts: Array<Span & { shift: number }>;
      blend: { runs: Array<Span & { k: { min: number; max: number } }>; over: unknown[] };
    };
  }
  interface Figures {
    /** The largest |planted height, cycle 1 − cycle CYCLES| over the spans starting on frames 1…C, and how many were matched. */
    loop: number;
    pairs: number;
    /** The largest |shift| between neighbouring spans, in the mean rig leg at setup. */
    step: number;
    /** Every printed per-span shift and the printed range, in leg lengths, as the FEET floor line says them. */
    printed: number[];
    range: number;
    /** The blend's stretch over every run, and the runs past its bounds. */
    k: { min: number; max: number };
    over: number;
    /** The hip's world y range, as rig-c poses the build. */
    hip: number;
  }
  function read(c: Case, extra: string[], cliPath = CLI): { ran: Ran; rep: Rep; floor: string; f: Figures } {
    const report = join(c.dir, `report${extra.join('')}.json`);
    const ran = retarget(c, ['--plant-feet', '--report', report, ...extra], cliPath);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    const rep = JSON.parse(readFileSync(report, 'utf8')) as Rep;
    const floor = linesOf(ran, 'FEET').find((l) => l.startsWith('FEET   floor: '))!;
    const legs = /thigh origin → ankle, r (\d+\.\d), l (\d+\.\d) units/.exec(floor)!;
    const leg = (Number(legs[1]) + Number(legs[2])) / 2;
    const hs = rep.feet.shifts.map((s) => ({ ...s, h: rep.feet.floor - s.shift }));
    let loop = 0;
    let pairs = 0;
    for (const a of hs) {
      if (a.frames[0] < 1 || a.frames[0] > C) continue;
      const b = hs.find((x) => x.side === a.side && x.frames[0] === a.frames[0] + (CYCLES - 1) * C);
      if (b === undefined) continue;
      pairs++;
      loop = Math.max(loop, Math.abs(b.h - a.h));
    }
    let step = 0;
    for (let k = 0; k + 1 < hs.length; k++) step = Math.max(step, Math.abs(hs[k + 1]!.shift - hs[k]!.shift) / leg);
    const printed = [...floor.matchAll(/ \(([−+]\d+\.\d{4})\)/g)].map((m) => Math.abs(Number(m[1]!.replace('−', '-'))));
    const range = Number(/ = (\d+\.\d{4}) leg lengths$/.exec(floor)![1]);
    const ks = rep.feet.blend.runs.flatMap((x) => [x.k.min, x.k.max]);
    const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: NN - 1 }, () => DT), {}, 'animation');
    const hip = poses.map((p) => byName(p.bones).get('hip')!.worldY);
    return {
      ran,
      rep,
      floor,
      f: { loop, pairs, step, printed, range, k: { min: Math.min(...ks), max: Math.max(...ks) }, over: rep.feet.blend.over.length, hip: Math.max(...hip) - Math.min(...hip) },
    };
  }
  const show = (f: Figures): string =>
    `cycle 1 vs ${CYCLES} planted heights |Δ| ≤ ${f.loop.toFixed(4)} units (${f.pairs} spans); neighbouring shifts differ ≤ ${f.step.toFixed(4)} L; printed shifts ≤ ${Math.max(...f.printed).toFixed(4)} L, range ${f.range.toFixed(4)} L; blend k ${f.k.min.toFixed(4)}–${f.k.max.toFixed(4)}, ${f.over} past the bounds; hip y range ${f.hip.toFixed(2)} units`;
  /** Bars (1) and (2), against one run's figures. */
  function holds(f: Figures): boolean {
    return f.pairs === 2 && f.loop < LOOP_UNITS && f.step < BOUNDS[1] - 1 && f.over === 0 && f.k.min >= BOUNDS[0] && f.k.max <= BOUNDS[1] && f.printed.every((x) => x < SHIFT_LEGS) && f.range < SHIFT_LEGS;
  }

  test('the planted heights of cycle 1 are cycle 10\'s, every hand-over within the blend, every printed shift under 0.05 leg lengths — at the clamp 0.4 and 0.8 alike; control: without --leg-scale the same, and the hip\'s range is the control\'s', () => {
    const c = setup({ pose: runInPlace() });
    const plain = read(c, []);
    console.log(`  #285 run in place, no --leg-scale: ${show(plain.f)}`);
    expect(plain.rep.feet.jumps).toEqual([]);
    // One support span per foot per stride, alternating, plus the seam's: 2 × CYCLES + 1.
    expect(plain.rep.feet.supports).toHaveLength(2 * CYCLES + 1);
    expect(holds(plain.f)).toBe(true);
    for (const clamp of ['0.4,1.05', '0.8,1.05']) {
      const r = read(c, ['--leg-scale', clamp]);
      console.log(`  #285 run in place, --leg-scale ${clamp}: ${show(r.f)}`);
      expect(r.rep.feet.supports).toEqual(plain.rep.feet.supports);
      // Bar (1): periodic, and each hand-over's one-floor shift a stretch the blend can take.
      expect(r.f.pairs).toBe(2);
      expect(r.f.loop).toBeLessThan(LOOP_UNITS);
      expect(r.f.step).toBeLessThan(BOUNDS[1] - 1);
      expect(r.rep.feet.blend.over).toEqual([]);
      expect(r.f.k.min).toBeGreaterThanOrEqual(BOUNDS[0]);
      expect(r.f.k.max).toBeLessThanOrEqual(BOUNDS[1]);
      expect(linesOf(r.ran, 'FEET').filter((l) => l.startsWith('FEET   past the bounds'))).toEqual([]);
      // Bar (2): the FEET floor line prints every span's shift, and their range, under 0.05 leg lengths.
      expect(r.f.printed).toHaveLength(2 * CYCLES + 1);
      expect(Math.max(...r.f.printed)).toBeLessThan(SHIFT_LEGS);
      expect(r.f.range).toBeLessThan(SHIFT_LEGS);
      // The hip moves as the control's: the hand-over no longer bounces it.
      expect(Math.abs(r.f.hip - plain.f.hip)).toBeLessThan(0.01 * plain.f.hip);
    }
  }, SLOW);

  test('mutants: the outgoing plant posed at its hand-over frame\'s scale steps the floor every hand-over past the blend; the heights left unclosed drift by the cycle; each makes the test above red', () => {
    const muts: Array<{ name: string; file: string; from: string; to: string; extra: string[] }> = [
      {
        name: 'the outgoing leg at the hand-over frame\'s scale',
        file: 'retarget-plant.ts',
        from: 'const held = legScaleOn ? (i: number, s: Side, at: number) => tipOf(rest, poseLegsWith(i, askedScales, at), ankleBone(s)) : undefined;',
        to: 'const held = legScaleOn ? (i: number, s: Side) => tipOf(rest, poseLegsWith(i, askedScales), ankleBone(s)) : undefined;',
        extra: ['--leg-scale', '0.4,1.05'],
      },
      {
        name: 'the heights not closed',
        file: 'legs.ts',
        from: 'const heights = follow === undefined ? (read as number[]) : closeHeights(read as number[], feet.supports);',
        to: 'const heights = read as number[];',
        extra: [],
      },
    ];
    mkdirSync(MUTANTS, { recursive: true });
    for (const mu of muts) {
      const d = mkdtempSync(join(MUTANTS, 'm285-'));
      try {
        cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
        cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
        cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
        const path = join(d, 'src', mu.file);
        const src = readFileSync(path, 'utf8');
        expect(src.split(mu.from)).toHaveLength(2);
        writeFileSync(path, src.replace(mu.from, mu.to));
        const c = setup({ pose: runInPlace() });
        const m = read(c, mu.extra, join(d, 'cli.ts'));
        console.log(`  #285 mutant "${mu.name}": ${show(m.f)}`);
        if (holds(m.f)) throw new Error(`mutant "${mu.name}" survived: ${show(m.f)}`);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }
  }, SLOW);
});

describe('#283: a per-chain --reduce holds the legs against slide while the trunk is smoothed', () => {
  /**
   * The public walk (examples/walk) made to travel: its cycle three times (72 frames at 24 fps), each swinging ankle
   * 12 px fore and aft (its knee half that), and every joint carried by what keeps the lower ankle's x still. Cleaned
   * with legs 5, rest 7, the hold off, no loop. On the wave's rig with the walk's map, its trunk given `reach` — which
   * carries 2.00× the pair's jitter (#236) — one global tolerance cannot pass slide ≤ 0.005 and jitter ≤ 1.1 together.
   */
  function travellingWalk(): Record<string, unknown> {
    const base = walkCycle();
    const P = base.length;
    const frames = Array.from({ length: 3 * P }, (_, i) => {
      const j = { ...base[i % P]!.joints };
      const fwd = 12 * Math.cos((2 * Math.PI * (i % P)) / P);
      j.r_ankle = [j.r_ankle![0] + fwd, j.r_ankle![1]];
      j.l_ankle = [j.l_ankle![0] - fwd, j.l_ankle![1]];
      j.r_knee = [j.r_knee![0] + fwd / 2, j.r_knee![1]];
      j.l_knee = [j.l_knee![0] - fwd / 2, j.l_knee![1]];
      return { ...base[i % P]!, joints: j };
    });
    const lower = (i: number): 'r' | 'l' => (frames[i]!.joints.r_ankle![1] >= frames[i]!.joints.l_ankle![1] ? 'r' : 'l');
    const dx: number[] = [0];
    for (let i = 1; i < frames.length; i++) dx.push(dx[i - 1]! + frames[i - 1]!.joints[`${lower(i)}_ankle`]![0] - frames[i]!.joints[`${lower(i)}_ankle`]![0]);
    for (let i = 0; i < frames.length; i++) {
      const j = frames[i]!.joints;
      for (const n of Object.keys(j)) j[n] = [j[n]![0] + dx[i]!, j[n]![1]];
    }
    const doc = walkDoc(frames, 'synthetic: examples/walk travelling, test/retarget.test.ts #283');
    const c = clean(readPoseSequence(JSON.stringify(doc), 'fixture'), { loop: false, legs: 5, rest: 7, hold: 'off' }, undefined, 'fixture');
    return JSON.parse(writePoseSequence(c.seq)) as Record<string, unknown>;
  }
  function walkCase(): Case {
    const dir = tempDir();
    const map = JSON.parse(readFileSync(join(ROOT, 'examples', 'walk', 'map.json'), 'utf8')) as { chains: Array<Record<string, unknown>> };
    map.chains.find((c) => c.name === 'trunk')!.reach = true;
    writeFileSync(join(dir, 'map.json'), JSON.stringify(map, null, 2));
    writeFileSync(join(dir, 'pose.json'), JSON.stringify(travellingWalk()));
    return { dir, rig: join(ROOT, 'examples', 'wave', 'rig'), map: join(dir, 'map.json'), pose: join(dir, 'pose.json'), out: join(dir, 'motion.out.json'), build: join(dir, 'build') };
  }
  const FLAGS = ['--plant-feet', '--leg-scale', '0.8,1.05'];
  const PER_CHAIN = ['--reduce', '3,leg_r=0.2,leg_l=0.2'];
  interface Rep {
    options: Record<string, unknown>;
    landings: Array<{ bone: string; kind: string; worst: number; tolerance: number }>;
    jitter: Array<{ bone: string; ratio: number | null }>;
    feet: { reading: { plants: Array<{ horizontalLegs: number }> } };
    reduce: null | { tolerance: number; chains?: Record<string, number>; ankleDrift: Array<{ bone: string; legTolerance?: number }> };
  }
  function run(c: Case, extra: string[], cliPath = CLI): { ran: Ran; rep: Rep; slide: number; jitter: number } {
    const report = join(c.dir, 'report.json');
    const ran = retarget(c, [...FLAGS, ...extra, '--report', report], cliPath);
    if (ran.status !== 0) return { ran, rep: null as unknown as Rep, slide: NaN, jitter: NaN };
    const rep = JSON.parse(readFileSync(report, 'utf8')) as Rep;
    return { ran, rep, slide: Math.max(...rep.feet.reading.plants.map((p) => p.horizontalLegs)), jitter: Math.max(...rep.jitter.map((j) => j.ratio ?? 0)) };
  }
  const passes = (x: { slide: number; jitter: number }) => x.slide <= 0.005 && x.jitter <= 1.1;

  test('the trade: no global tolerance passes both bars, with or without --reduce-keep-planted; the per-chain one does', () => {
    const c = walkCase();
    const rows: Array<[string, string[]]> = [
      ['global 0.2', ['--reduce', '0.2']],
      ['global 3', ['--reduce', '3']],
      ['keep-planted 0.2', ['--reduce', '0.2', '--reduce-keep-planted']],
      ['keep-planted 3', ['--reduce', '3', '--reduce-keep-planted']],
      ['per-chain 3,leg_r=0.2,leg_l=0.2', PER_CHAIN],
    ];
    const got = new Map<string, { slide: number; jitter: number }>();
    for (const [name, extra] of rows) {
      const x = run(c, extra);
      expect(x.ran.status).toBe(0);
      got.set(name, x);
      console.log(`  #283 ${name}: slide (FEET worst horizontal drift) ${x.slide.toFixed(4)} leg lengths, jitter (worst JITTER ratio) ${x.jitter.toFixed(2)}`);
    }
    // Global: the tight tolerance holds the ankle but leaves the reach trunk's jitter; the loose one smooths it and slides.
    expect(got.get('global 0.2')!.slide).toBeLessThanOrEqual(0.005);
    expect(got.get('global 0.2')!.jitter).toBeGreaterThan(1.1);
    expect(got.get('global 3')!.jitter).toBeLessThanOrEqual(1.1);
    expect(got.get('global 3')!.slide).toBeGreaterThan(0.005);
    // #251 holds the ankle at every tolerance but cannot smooth the trunk without seaming the supporting leg.
    expect(got.get('keep-planted 0.2')!.jitter).toBeGreaterThan(1.1);
    expect(got.get('keep-planted 3')!.jitter).toBeGreaterThan(1.1);
    for (const name of ['global 0.2', 'global 3', 'keep-planted 0.2', 'keep-planted 3']) expect(passes(got.get(name)!)).toBe(false);
    expect(passes(got.get('per-chain 3,leg_r=0.2,leg_l=0.2')!)).toBe(true);
  }, SLOW);

  test('the run names each chain held tighter, and its LAND lines and ankle allowance follow that chain', () => {
    const c = walkCase();
    const x = run(c, PER_CHAIN);
    expect(x.ran.status).toBe(0);
    expect(x.ran.stdout).toContain('reduce 3° (chain "leg_r" 0.2°, chain "leg_l" 0.2°)');
    expect(linesOf(x.ran, 'REDUCE').filter((l) => l.startsWith('REDUCE rotate keys'))[0]).toContain('within 3° (chain "leg_r" 0.2°, chain "leg_l" 0.2°)');
    for (const b of ['leg_r0', 'leg_r1', 'leg_l0', 'leg_l1']) {
      expect(linesOf(x.ran, 'REDUCE').some((l) => l.startsWith(`REDUCE bone "${b}" rotate:`) && l.endsWith(`— within its chain's 0.2°`))).toBe(true);
      const land = x.rep.landings.find((l) => l.bone === b && l.kind === 'angle')!;
      expect(land.tolerance).toBe(0.21);
      expect(land.worst).toBeLessThanOrEqual(0.21);
    }
    for (const b of ['chest', 'head', 'sleeve_r0']) expect(x.rep.landings.find((l) => l.bone === b && l.kind === 'angle')!.tolerance).toBe(3.01);
    expect(linesOf(x.ran, 'REDUCE').filter((l) => l.includes('its leg reduced within 0.2°'))).toHaveLength(2);
    expect(x.rep.reduce!.ankleDrift.map((d) => d.legTolerance)).toEqual([0.2, 0.2]);
    expect(x.rep.reduce!.chains).toEqual({ leg_r: 0.2, leg_l: 0.2 });
    expect(x.rep.options.reduceChains).toEqual({ leg_r: 0.2, leg_l: 0.2 });
    // Without it, neither key is written, and a chain at the run's own tolerance writes the run's keys.
    const g = run(c, ['--reduce', '3']);
    expect(g.ran.status).toBe(0);
    expect('chains' in g.rep.reduce!).toBe(false);
    expect('reduceChains' in g.rep.options).toBe(false);
    expect(g.rep.reduce!.ankleDrift.some((d) => 'legTolerance' in d)).toBe(false);
    const motion = readFileSync(c.out);
    const same = run(c, ['--reduce', '3,leg_r=3']);
    expect(same.ran.status).toBe(0);
    expect(readFileSync(c.out).equals(motion)).toBe(true);
  }, SLOW);

  test('refused by name: a chain the map lacks, a malformed item, a tolerance out of range, a chain twice', () => {
    const c = walkCase();
    const r = retarget(c, [...FLAGS, '--reduce', '3,legs=0.2']);
    expect(r.status).toBe(1);
    expect(fails(r).some((l) => l.includes('POSE_REDUCE: --reduce names chain "legs"') && l.includes('its chains are "trunk", "head", "arm_r", "arm_l", "leg_r", "leg_l"'))).toBe(true);
    for (const [v, text] of [
      ['3,leg_r', '"leg_r" is not <chain>=<deg>'],
      ['3,leg_r=0', 'chain "leg_r" is "0", and it must be degrees in (0, 180)'],
      ['3,leg_r=180', 'chain "leg_r" is "180"'],
      ['x,leg_r=1', 'its first item "x" must be degrees in (0, 180)'],
      ['3,leg_r=1,leg_r=2', 'chain "leg_r" is given twice'],
    ] as const) {
      const u = retarget(c, [...FLAGS, '--reduce', v]);
      expect(u.status).toBe(2);
      expect(u.stderr).toContain(text);
    }
    expect(existsSync(c.out)).toBe(false);
  }, SLOW);

  // The chains' tolerances parsed and printed but not handed to the reduction: the legs thinned within 3° must miss their 0.21° LAND, by name.
  test('mutant: the chain tolerance not passed to the reduction — POSE_LANDS names a leg bone against its chain\'s tolerance', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'run.ts');
      const from = 'const own = (b: string): { tolerance?: number } => (tolOf(b) === tolerance ? {} : { tolerance: tolOf(b) });';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const own = (_b: string): { tolerance?: number } => ({});'));
      const c = walkCase();
      expect(run(c, PER_CHAIN).ran.status).toBe(0);
      const m = run(c, PER_CHAIN, join(d, 'cli.ts'));
      expect(m.ran.status).toBe(1);
      const miss = fails(m.ran).filter((l) => l.includes('POSE_LANDS') && /bone "leg_[rl][01]" aim .* the tolerance is 0\.21°/.test(l));
      expect(miss.length).toBeGreaterThan(0);
      console.log(`  mutant "#283 chain tolerance dropped": ${miss[0]!.slice(0, 200)}`);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
