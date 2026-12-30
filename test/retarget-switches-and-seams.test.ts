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
  join,
  poseRawAnimation,
  Plate,
  clean,
  readPoseSequence,
  writePoseSequence,
  readMap,
  overFloor,
  projectSeams,
  readSeamPairs,
  writeReport,
  type RenderDomain,
  type ReportInputs,
  firstFrames,
  keysOnFrameTimes,
  type MotionDoc,
  ROOT,
  CLI,
  MUTANTS,
  RAD,
  SLOW,
  type Pt,
  made,
  type RigOpts,
  baseChains,
  baseMap,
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
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#334: the face and body yaw sets\' attachment keys sit half a frame before the frame they show on', () => {
  // A head turn at 24 fps: the face yaw at 50° (T1 enters at ≥ 45°) on frames 13–21, 26–47, 55–59 and 70–78, 0° elsewhere;
  // the body turned 75° (T8) on frames 31–41. --switch-min 0.1 s (3 frames) keeps every span and gap.
  const N = 96;
  const FPS = 24;
  const FACE: Array<[number, number]> = [[13, 21], [26, 47], [55, 59], [70, 78]];
  const BODY: Array<[number, number]> = [[31, 41]];
  const inAny = (spans: Array<[number, number]>, i: number) => spans.some(([a, b]) => i >= a && i <= b);
  const m: Motion = { ...BASE, n: N, dt: 1 / FPS, hip: () => [0, 0], trunk: () => 90, ru: () => 120, rf: () => 128, lu: () => 60, lf: () => 50, rt: () => -90, rs: () => -95, lt: () => -90, ls: () => -90 };
  const pose = poseDoc(m, (i, j) => {
    const neck = (j.neck as { at: Pt }).at;
    const midEye: Pt = [neck[0], neck[1] - 35];
    j.r_eye = { state: 'observed', at: [midEye[0] - 6, midEye[1]], score: 0.95 };
    j.l_eye = { state: 'observed', at: [midEye[0] + 6, midEye[1]], score: 0.95 };
    j.r_ear = { state: 'observed', at: [midEye[0] - 12, midEye[1] + 5], score: 0.95 };
    j.l_ear = { state: 'observed', at: [midEye[0] + 12, midEye[1] + 5], score: 0.95 };
    const ty = Math.tan((inAny(FACE, i) ? 50 : 0) * RAD);
    j.nose = { state: 'observed', at: [midEye[0] - (ty * 12) / 1.25, midEye[1] + 5], score: 0.95 };
    const c = Math.cos((inAny(BODY, i) ? 75 : 0) * RAD);
    for (const [r, l] of [['r_shoulder', 'l_shoulder'], ['r_hip', 'l_hip']] as const) {
      const a = j[r]!.at as Pt;
      const b = j[l]!.at as Pt;
      const mx = (a[0] + b[0]) / 2;
      const half = ((b[0] - a[0]) / 2) * c;
      j[r] = { ...j[r]!, at: [mx - half, a[1]] };
      j[l] = { ...j[l]!, at: [mx + half, b[1]] };
    }
  });
  const rigOpts: RigOpts = {
    bones: (bs) => [...bs, { name: 'yaw_dial', parent: 'root' }],
    extraSlots: [
      { name: 'head_slot', bone: 'neck', attachment: 'head_base' },
      { name: 'body_slot', bone: 'chest', attachment: 'body_base' },
    ],
    extra: {
      head_slot: { head_base: { image: 'seg.png', x: 0, y: 0 }, T1_head: { image: 'seg.png', x: 0, y: 0 } },
      body_slot: { body_base: { image: 'seg.png', x: 0, y: 0 }, T8_body: { image: 'seg.png', x: 0, y: 0 } },
    },
    sets: { spec: 'rig-parts-sets/1', sets: { T1: { slots: { head_slot: 'T1_head' }, hides: [] }, T8: { slots: { body_slot: 'T8_body' }, hides: [] } } },
  };
  const map = { ...baseMap(), face: { yaw: { bone: 'yaw_dial', range: [-15, 15], sets: [{ set: 'T1', above: 45 }] } }, body: { sets: [{ set: 'T8', above: 45 }] } };
  type Out = { motion: MotionDoc & { animations: { dance: { tracks: Array<{ slot?: string; property: string; keys: Array<{ t: number; v: string | null }> }> } } }; frameTimes: number[]; face: Array<[number, number]>; body: Array<[number, number]> };
  const run = (cliPath = CLI): Out => {
    const c = setup({ rig: rigOpts, map, pose });
    const rep = join(c.dir, 'report.json');
    const r = retarget(c, ['--bends', 'clamp', '--switch-min', '0.1', '--report', rep], cliPath);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const report = JSON.parse(readFileSync(rep, 'utf8')) as { frameTimes: number[]; face: { sets: Array<{ spans: Array<[number, number]> }> }; body: { sets: Array<{ spans: Array<[number, number]> }> } };
    return { motion: JSON.parse(readFileSync(c.out, 'utf8')) as Out['motion'], frameTimes: report.frameTimes, face: report.face.sets[0]!.spans, body: report.body.sets[0]!.spans };
  };
  /** Per swap, `slot frame f: shows on g` where the render's reading shows the key on another frame than its span says. */
  const late = (o: Out): string[] => {
    const rows: string[] = [];
    for (const [slot, spans] of [['head_slot', o.face], ['body_slot', o.body]] as const) {
      const want = spans.flatMap(([lo, hi]) => (hi + 1 < N ? [lo, hi + 1] : [lo]));
      const keys = o.motion.animations.dance.tracks.find((tr) => tr.slot === slot && tr.property === 'attachment')!.keys;
      expect(keys).toHaveLength(want.length);
      firstFrames(keys, N, FPS).forEach((g, k) => {
        if (g !== want[k]) rows.push(`${slot} frame ${want[k]} (t=${keys[k]!.t}): shows on ${g}`);
      });
    }
    return rows;
  };

  test('every yaw swap first shows on the frame its span starts or ends on, read as the render reads it; no discrete key is on a frame time', () => {
    const o = run();
    expect(o.face).toEqual(FACE);
    expect(o.body).toEqual(BODY);
    expect(keysOnFrameTimes(o.motion, o.frameTimes)).toEqual([]);
    expect(late(o)).toEqual([]);
  }, SLOW);

  test('mutant: the yaw keys written on their frames\' exact times sit on frame times, and 7 of the 10 swaps show a frame late', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm334-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-yaw.ts');
      const from = 'keys.push({ t: keyAtFrame(keyTimes, i), v });';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'keys.push({ t: keyTimes[i]!, v });'));
      const o = run(join(d, 'cli.ts'));
      expect(keysOnFrameTimes(o.motion, o.frameTimes)).toHaveLength(10);
      expect(late(o)).toEqual([
        'head_slot frame 13 (t=0.541667): shows on 14',
        'head_slot frame 22 (t=0.916667): shows on 23',
        'head_slot frame 55 (t=2.291667): shows on 56',
        'head_slot frame 60 (t=2.5): shows on 61',
        'head_slot frame 70 (t=2.916667): shows on 71',
        'head_slot frame 79 (t=3.291667): shows on 80',
        'body_slot frame 31 (t=1.291667): shows on 32',
      ]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#286: a set with a "phase" switches on the support hand-over — exactly the frames of its side\'s support spans', () => {
  /** #242's gait cycle: frames a cycle, cycles, 24 fps. */
  const C = 24;
  const CYCLES = 7;
  const NN = C * CYCLES;
  const DT = 1 / 24;
  const phase = (i: number): number => (2 * Math.PI * (i % C)) / C;
  /** #242's walk in place (the thighs swinging ±20° in opposition, the swinging foot lifted up to 10 px), `clean --loop`ed. */
  const motion: Motion = {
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
    hip: () => [0, 0],
  };
  function walk(): Record<string, unknown> {
    const doc = poseDoc(motion, (i, j) => {
      const lift = { r: 10 * Math.max(0, Math.cos(phase(i))), l: 10 * Math.max(0, -Math.cos(phase(i))) };
      for (const s of ['r', 'l'] as const) {
        const a = j[`${s}_ankle`]!.at as Pt;
        j[`${s}_ankle`] = { ...j[`${s}_ankle`], at: [a[0], a[1] - lift[s]] };
      }
    });
    const seq = readPoseSequence(JSON.stringify(doc), 'fixture');
    const c = clean(seq, { loop: true, legs: 1, rest: 1 }, undefined, 'fixture');
    expect(c.seq.travel).toBe('in-place');
    return JSON.parse(writePoseSequence(c.seq)) as Record<string, unknown>;
  }
  const LEG_SLOTS = ['leg_r0', 'leg_r1', 'leg_l0', 'leg_l1'];
  const att = { image: 'seg.png', x: 30, y: 0, rotation: 90 };
  /** Each leg slot carries a left-step and a right-step drawing beside its setup one. */
  const RIG: RigOpts = { extra: Object.fromEntries(LEG_SLOTS.map((s) => [s, { step_l: att, step_r: att }])) };
  const legJoints = ['r_hip', 'r_knee', 'r_ankle', 'l_hip', 'l_knee', 'l_ankle'];
  /** A gait set drawing both legs: its key skeleton is the walk's own legs on frame `at`. */
  const stepSet = (name: string, at: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    name,
    slots: Object.fromEntries(LEG_SLOTS.map((s) => [s, name])),
    chains: ['leg_r', 'leg_l'],
    pose: Object.fromEntries(Object.entries(positions(motion, at)).filter(([j]) => legJoints.includes(j))),
    ...extra,
  });
  const mapOf = (...sets: Array<Record<string, unknown>>): Record<string, unknown> => ({ ...baseMap(), alternates: sets });
  interface Rep {
    feet: { supports: Array<{ side: 'r' | 'l'; frames: [number, number] }> };
    switches: Array<{ set: string; frames: [number, number]; phase?: Record<string, unknown> }>;
  }
  /** What rig-c's own poser shows in a slot on every frame of the gated build. */
  const shows = (build: string, slot: string): Array<string | null> =>
    poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: NN - 1 }, () => DT)).map((p) => p.slots.find((row) => row[0] === slot)![1]);
  /**
   * The bar, read off the gated build: per frame, the drawing the leg slots show (all four must agree) against the side
   * the report's `feet.supports` names. `wrong`: a frame showing a step drawing other than its support side's (or one
   * where no foot supports, or none where one does); `flicker`: a frame whose drawing differs from the frame before
   * while the support side does not.
   */
  function bar(c: Case, rep: Rep, sideOf: Record<string, 'r' | 'l'>): { wrong: number; flicker: number; shown: Record<string, number> } {
    const rows = LEG_SLOTS.map((s) => shows(c.build, s));
    const support: Array<'r' | 'l' | null> = Array.from({ length: NN }, () => null);
    for (const sp of rep.feet.supports) for (let i = sp.frames[0]; i <= sp.frames[1]; i++) support[i] = sp.side;
    let wrong = 0;
    let flicker = 0;
    const shown: Record<string, number> = {};
    for (let i = 0; i < NN; i++) {
      const v = rows[0]![i]!;
      for (const r of rows) expect(r[i]).toBe(v);
      const want = support[i] === null ? 'seg' : (Object.keys(sideOf).find((k) => sideOf[k] === support[i]) ?? 'seg');
      if (v !== want) wrong++;
      if (i > 0 && v !== rows[0]![i - 1] && support[i] === support[i - 1]) flicker++;
      shown[v] = (shown[v] ?? 0) + 1;
    }
    return { wrong, flicker, shown };
  }
  function run(c: Case, extra: string[]): { ran: Ran; rep: Rep } {
    const report = join(c.dir, `report${extra.length}.json`);
    const ran = retarget(c, ['--report', report, ...extra]);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    return { ran, rep: JSON.parse(readFileSync(report, 'utf8')) as Rep };
  }
  /** The supporting foot each set shows on: left-step — the left foot is stepping — while the right foot supports. */
  const SIDES_OF = { step_l: 'r', step_r: 'l' } as const;

  test('two phase sets show exactly on their side\'s support spans (0 wrong-side frames, 0 flicker), with and without --plant-feet; PHASE names every span and its hand-overs; control: the same sets without "phase" go by angle', () => {
    // The key skeletons are deliberately off-phase (a quarter cycle from either support's middle): a phase set does not read them.
    const phased = mapOf(stepSet('step_l', 0, { phase: 'left-step' }), stepSet('step_r', 12, { phase: 'right-step' }));
    const c = setup({ rig: RIG, map: phased, pose: walk() });
    for (const extra of [[], ['--plant-feet']]) {
      const { ran, rep } = run(c, extra);
      const b = bar(c, rep, SIDES_OF);
      const lines = linesOf(ran, 'PHASE');
      console.log(`  #286 phase sets${extra.length > 0 ? ' --plant-feet' : ''}: ${rep.feet.supports.length} support span(s); wrong-side ${b.wrong}, flicker ${b.flicker}; shown ${JSON.stringify(b.shown)}`);
      for (const l of lines) console.log(`    ${l}`);
      expect(rep.feet.supports.length).toBe(2 * CYCLES + 1);
      expect(b.wrong).toBe(0);
      expect(b.flicker).toBe(0);
      // Every support span is one switch of its side's set, frame for frame, and the report carries the hand-overs.
      expect(rep.switches.map((s) => [s.set, s.frames])).toEqual(rep.feet.supports.map((sp) => [sp.side === 'r' ? 'step_l' : 'step_r', sp.frames]));
      rep.switches.forEach((s, k) => {
        const prev = rep.feet.supports[k - 1];
        const next = rep.feet.supports[k + 1];
        expect(s.phase).toMatchObject({
          step: s.set === 'step_l' ? 'left-step' : 'right-step',
          side: SIDES_OF[s.set as keyof typeof SIDES_OF],
          on: s.frames[0] === 0 ? null : { frame: s.frames[0], from: prev!.side },
          off: s.frames[1] === NN - 1 ? null : { frame: s.frames[1] + 1, to: next!.side },
        });
      });
      // One PHASE line per set: its spans, each with the hand-over it was switched on and off at.
      expect(lines).toHaveLength(2);
      for (const [name, step, side] of [['step_l', 'left-step', 'r'], ['step_r', 'right-step', 'l']] as const) {
        const own = rep.feet.supports.filter((sp) => sp.side === side);
        const other = side === 'l' ? 'r' : 'l';
        const text = own.map((sp) => `${sp.frames[0]}–${sp.frames[1]} (${sp.frames[0] === 0 ? 'on the first frame' : `on frame ${sp.frames[0]} ${other} → ${side}`}, ${sp.frames[1] === NN - 1 ? 'off at the end' : `off frame ${sp.frames[1] + 1} ${side} → ${other}`})`);
        const count = own.reduce((t, sp) => t + sp.frames[1] - sp.frames[0] + 1, 0);
        const word = (x: 'r' | 'l') => (x === 'l' ? 'left' : 'right');
        expect(lines).toContain(`PHASE  set "${name}" "${step}" — the ${word(other)} foot is stepping; shown while the ${word(side)} foot supports (feet.supports): ${own.length} span(s), ${count} frame(s): ${text.join(', ')}`);
      }
    }
    // Control: the same two sets without "phase", their key skeletons on the middle of each side's support, go by the
    // angle rule (#279, #180) — measured and printed, not held to the bar.
    const { rep: first } = run(c, []);
    const mid = (side: 'r' | 'l') => {
      const sp = first.feet.supports.slice(1, -1).find((x) => x.side === side)!;
      return (sp.frames[0] + sp.frames[1]) >> 1;
    };
    const angle = setup({ rig: RIG, map: mapOf(stepSet('step_l', mid('r')), stepSet('step_r', mid('l'))), pose: walk() });
    const a = run(angle, []);
    const ab = bar(angle, a.rep, SIDES_OF);
    console.log(`  #286 control, the same sets by angle (keys on frames ${mid('r')} and ${mid('l')}): wrong-side ${ab.wrong}, flicker ${ab.flicker}; shown ${JSON.stringify(ab.shown)}`);
    expect(linesOf(a.ran, 'PHASE')).toEqual([]);
  }, SLOW);

  test('refusals by name: a phase that is not a step side, "phase" with "frames", a phase set competing with an angle set or with another of its side, and a run that reads no feet; controls run', () => {
    const pose = walk();
    const refused = (map: Record<string, unknown>, extra: string[] = []): string[] => {
      const c = setup({ rig: RIG, map, pose });
      const r = retarget(c, extra);
      expect(r.status).not.toBe(0);
      return fails(r);
    };
    expect(refused(mapOf(stepSet('step_l', 0, { phase: 'left' })))).toEqual(['FAIL  MAP_ALT_PHASE: set "step_l" "phase" is "left"; it is the stepping foot the set is drawn for, one of "left-step", "right-step" (left-step: the left foot is stepping; shown while the right foot supports)']);
    expect(refused(mapOf(stepSet('step_l', 0, { phase: 'left-step', frames: [[0, 10]] })))).toEqual(['FAIL  MAP_ALT_PHASE: set "step_l" names both "phase" and "frames"; a phase set shows on its supporting foot\'s spans, and a window would cut them — drop one']);
    expect(refused(mapOf(stepSet('step_l', 0, { phase: 'left-step' }), stepSet('step_r', 12)))).toEqual(['FAIL  PHASE_GROUP: set(s) "step_l" declare "phase" and compete with set(s) "step_r", which declare none (they switch a common slot or offset bone); a phase set shows on its supporting foot\'s spans and an angle set on its distance, and nothing decides between them — give every set of the group a "phase", or none']);
    expect(refused(mapOf(stepSet('step_l', 0, { phase: 'left-step' }), stepSet('step_r', 12, { phase: 'left-step' })))).toEqual(['FAIL  PHASE_GROUP: set(s) "step_l", "step_r" all declare "phase": "left-step" and compete (they switch a common slot or offset bone); one drawing shows per support span — keep one "left-step" set per group']);
    // No feet: a map whose chains end at no ankle reads no supports. The set draws an arm here (a leg chain would read the feet).
    const armSet = { name: 'arms', slots: { sleeve_r0: 'seg' }, chains: ['arm_r'], pose: { r_shoulder: [0, 0], r_elbow: [0, 10], r_wrist: [0, 20] }, phase: 'right-step' };
    const noLegs = { ...baseMap(), chains: baseChains().filter((x) => !x.name.startsWith('leg_')), alternates: [armSet] };
    const f = refused(noLegs);
    expect(f).toHaveLength(1);
    expect(f[0]).toStartWith('FAIL  PHASE_FEET: set(s) "arms" ("phase": "right-step") show by the supporting foot (left-step while the right foot supports), and this run reads no supports: reading the feet needs one chain ending at "r_ankle"');
    // Control: a phase pair beside an angle set that shares nothing with it runs.
    const c = setup({ rig: { ...RIG, extra: { ...RIG.extra, sleeve_r0: { up: att } } }, map: mapOf(stepSet('step_l', 0, { phase: 'left-step' }), stepSet('step_r', 12, { phase: 'right-step' }), { name: 'up', slots: { sleeve_r0: 'up' }, chains: ['arm_r'], pose: { r_shoulder: [0, 0], r_elbow: [0, -10], r_wrist: [0, -20] } }), pose });
    const ok = retarget(c);
    expect(ok.stderr).toBe('');
    expect(ok.status).toBe(0);
  }, SLOW);

  test('mutant: phase sets sent through the angle rule (the phase group\'s branch cut) miss the bar, and the first test is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm286-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'switch.ts');
      const src = readFileSync(path, 'utf8');
      const from = '    if (group.some((a) => a.phase !== undefined)) {\n      const pick =';
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(path, src.replace(from, '    if (group.length < 0) {\n      const pick ='));
      const c = setup({ rig: RIG, map: mapOf(stepSet('step_l', 0, { phase: 'left-step' }), stepSet('step_r', 12, { phase: 'right-step' })), pose: walk() });
      const report = join(c.dir, 'report.json');
      const ran = retarget(c, ['--report', report], join(d, 'cli.ts'));
      expect(ran.status).toBe(0);
      const b = bar(c, JSON.parse(readFileSync(report, 'utf8')) as Rep, SIDES_OF);
      console.log(`  #286 mutant "no phase branch": wrong-side ${b.wrong}, flicker ${b.flicker}; shown ${JSON.stringify(b.shown)}`);
      if (b.wrong === 0 && b.flicker === 0) throw new Error('mutant "no phase branch" survived: the angle rule met the phase bar');
      expect(b.wrong + b.flicker).toBeGreaterThan(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#216: the seam reading over the declared neighbour pairs, a reading and never a gate', () => {
  /**
   * A cut arm: `upperarm_r` on the upper arm drawn 90 units long so it runs
   * 20 units past the elbow over `forearm_r` — the overlap @rig-c/parts paints
   * at a cut joint — and `parts.json` beside `rig/`, as @rig-c/parts writes it,
   * declaring the two as one limb's consecutive segments. BASE bends the right
   * elbow from 5° to 50°, so the overlap swings clear of its partner.
   */
  const CUT: RigOpts = {
    extraSlots: [
      { name: 'upperarm_r', bone: 'sleeve_r0', attachment: 'long' },
      { name: 'forearm_r', bone: 'sleeve_r1', attachment: 'seg' },
    ],
    extra: { upperarm_r: { long: { image: 'long.png', x: 45, y: 0, rotation: 90 } }, forearm_r: { seg: { image: 'seg.png', x: 30, y: 0, rotation: 90 } } },
  };
  const limbParts = (parts: Array<Record<string, unknown>>) => ({ rig_size: [400, 600], parts });
  const ARM = [
    { name: 'upperarm_r', limb: { name: 'arm_r', segment: 0, of: 'handwear_r', bone: 'sleeve_r0' } },
    { name: 'forearm_r', limb: { name: 'arm_r', segment: 1, of: 'handwear_r', bone: 'sleeve_r1', joint: 'elbow' } },
    { name: 'torso' },
  ];
  const cutCase = (parts: unknown = limbParts(ARM)): Case => {
    const c = setup({ rig: CUT });
    const long = new Plate(20, 90);
    long.rect(0, 0, 20, 90, [80, 80, 200, 255]);
    long.writePng(join(c.rig, 'images', 'long.png'));
    if (parts !== null) writeFileSync(join(c.dir, 'parts.json'), JSON.stringify(parts, null, 2));
    return c;
  };
  type SeamRow = { pair: string; kind: string; frames: [number, number]; times: [number, number]; maxPx: number; domain: string };
  type PairRow = { pair: string; declared: string[]; status: string; opens: number[]; maxPx: number; underFloor: number[]; reason?: string };
  const reportOf = (c: Case): Record<string, unknown> => JSON.parse(readFileSync(c.out.replace(/\.json$/, '.report.json'), 'utf8')) as Record<string, unknown>;

  test('bar 1: --parts on a cut rig — seams present, every entry a span with frames and times, counted; held to rigc\'s own seam.json by the floor written again here', () => {
    const c = cutCase();
    const r = retarget(c, ['--parts', c.dir]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const rep = reportOf(c);
    const seams = rep.seams as SeamRow[];
    const pairs = rep.seamPairs as PairRow[];
    expect(pairs.map((p) => [p.pair, p.status, p.declared])).toEqual([['upperarm_r|forearm_r', 'read', ['config.limbs.arm_r segment 1, joint "elbow"']]]);
    expect(seams.length).toBeGreaterThan(0);
    for (const s of seams) {
      expect(Object.keys(s).sort()).toEqual(['domain', 'frames', 'kind', 'maxPx', 'pair', 'times']);
      expect(s.domain).toBe('render');
      expect(['gap', 'ghost']).toContain(s.kind);
      expect(s.frames[1]).toBeGreaterThanOrEqual(s.frames[0]);
      expect(s.times[1]).toBeGreaterThanOrEqual(s.times[0]);
    }
    // The independent reading: rigc's own render --seam over the kept build, at the run's rate, with the
    // floor written out a second time here (more cells than the box's long side, in cells) and the spans
    // grouped by hand — not the code under test.
    const fps = (rep.render as { fps: number }).fps;
    const out = join(c.dir, 'seam-check');
    const g = spawnSync(process.execPath, [join(ROOT, 'node_modules', '@rig-c', 'core', 'bin', 'rigc'), 'render', '--candidate', c.build, '--animation', 'dance', '--seam', 'upperarm_r:forearm_r', '--fps', String(fps), '--out', out], { encoding: 'utf8' });
    expect(g.status).toBe(0);
    type Hit = { index: number; time: number; px: number; cell: number; box: number[] };
    const setDir = (JSON.parse(readFileSync(join(out, 'frames.json'), 'utf8')) as { sets: Array<{ dir: string; animation: string }> }).sets.find((x) => x.animation === 'dance')!.dir;
    const doc = JSON.parse(readFileSync(join(out, setDir, 'seam.json'), 'utf8')) as { pairs: Array<Record<'gap' | 'ghost', { frames: Hit[] }> & { opens: number[] }> };
    const want: Array<Omit<SeamRow, 'domain'>> = [];
    for (const kind of ['gap', 'ghost'] as const) {
      const over = doc.pairs[0]![kind].frames.filter((h) => h.px > Math.round(Math.max(h.box[2]! - h.box[0]!, h.box[3]! - h.box[1]!) / h.cell));
      for (const h of over) {
        const last = want[want.length - 1];
        if (last !== undefined && last.kind === kind && last.frames[1] === h.index - 1) {
          last.frames[1] = h.index;
          last.times[1] = h.time;
          last.maxPx = Math.max(last.maxPx, h.px);
        } else want.push({ pair: 'upperarm_r|forearm_r', kind, frames: [h.index, h.index], times: [h.time, h.time], maxPx: h.px });
      }
    }
    expect(seams.map(({ domain: _d, ...s }) => s)).toEqual(want);
    // The printed lines: one per span, then the count.
    const lines = linesOf(r, 'SEAM');
    expect(lines.filter((l) => l.startsWith('SEAM   pair "upperarm_r|forearm_r" ') && l.includes('over the one-cell floor'))).toHaveLength(seams.length);
    expect(lines[lines.length - 1]).toBe(`SEAM   ${seams.length} span(s) over 1 pair(s) at ${fps} fps — 1 of 1 declared pair(s) read; a reading, not a gate`);
    // Under the floor: the frames rigc names that no span reports, on the pair's row and its line.
    const named = doc.pairs[0]!.opens;
    expect(pairs[0]!.underFloor).toEqual(named.filter((f) => !pairs[0]!.opens.includes(f)));
    expect([...pairs[0]!.opens, ...pairs[0]!.underFloor].sort((x, y) => x - y)).toEqual(named);
  }, SLOW);

  test('the reading moves no byte: the motion and the build are the same with --parts as without, and only the report\'s seam rows differ', () => {
    const a = cutCase();
    const b = cutCase();
    expect(retarget(a, ['--parts', a.dir]).status).toBe(0);
    const rb = retarget(b);
    expect(rb.status).toBe(0);
    expect(readFileSync(a.out).equals(readFileSync(b.out))).toBe(true);
    expect(readFileSync(join(a.build, 'skeleton.json')).equals(readFileSync(join(b.build, 'skeleton.json')))).toBe(true);
    // Without --parts, no pair is declared, and the line says where the pairs are.
    expect(linesOf(rb, 'SEAM')).toEqual([`SEAM   no neighbour pair declared — a rig spec carries none and no --parts was named (${b.dir} holds parts.json: --parts ${b.dir} reads its limbs); seams: []`]);
    const [ra, rbRep] = [reportOf(a), reportOf(b)];
    expect(rbRep.seams).toEqual([]);
    expect(rbRep.seamPairs).toEqual([]);
    const strip = (x: Record<string, unknown>) => {
      const { seams: _s, seamPairs: _p, inputs: _i, ...rest } = x;
      return rest;
    };
    expect(strip(ra)).toEqual(strip(rbRep));
  }, SLOW);

  test('a pair whose part has no slot is not read and says so; parts.json without limbs declares none; neither changes the exit', () => {
    const c = cutCase(limbParts([ARM[0]!, { name: 'cuff_r', limb: { name: 'arm_r', segment: 1, joint: 'elbow' } }]));
    const r = retarget(c, ['--parts', join(c.dir, 'parts.json')]);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SEAM')).toEqual([
      'SEAM   pair "upperarm_r|cuff_r": not read — part "cuff_r" has no slot of its name in the rig (a part is drawn by the slot of its name)',
      'SEAM   0 span(s) over 0 pair(s) at 8 fps — 0 of 1 declared pair(s) read; a reading, not a gate',
    ]);
    expect((reportOf(c).seamPairs as PairRow[])[0]).toMatchObject({ pair: 'upperarm_r|cuff_r', status: 'unread' });
    const none = cutCase(limbParts([{ name: 'torso' }]));
    const rn = retarget(none, ['--parts', none.dir]);
    expect(rn.status).toBe(0);
    expect(linesOf(rn, 'SEAM')).toEqual([`SEAM   no neighbour pair declared — ${join(none.dir, 'parts.json')} holds no limb segment below another (a part's "limb" record), so it declares no pair; seams: []`]);
  }, SLOW);

  test('--parts is an input: a missing path or a record that is not a limb is refused by name before any work', () => {
    const c = cutCase(limbParts([{ name: 'upperarm_r', limb: { name: 'arm_r', segment: -1 } }]));
    const r = retarget(c, ['--parts', c.dir]);
    expect(r.status).not.toBe(0);
    expect(fails(r)).toEqual([`FAIL  PARTS_JSON: ${join(c.dir, 'parts.json')} parts[0] ("upperarm_r") limb: expected { name: string, segment: integer ≥ 0, joint?: string }, found {"name":"arm_r","segment":-1}`]);
    const m = retarget(c, ['--parts', join(c.dir, 'nope')]);
    expect(fails(m)).toEqual([`FAIL  ARG_PATH: --parts ${join(c.dir, 'nope')} does not exist`]);
    expect(existsSync(c.out)).toBe(false);
  }, SLOW);

  test('bar 3, the mutant: the reading disabled — a report with no seams, or no seamPairs — is refused by the writer by name', () => {
    const c = cutCase();
    expect(retarget(c, ['--parts', c.dir]).status).toBe(0);
    const rep = reportOf(c);
    const map = readMap(readFileSync(c.map, 'utf8'), c.map);
    const clock = { frameTimes: rep.frameTimes as number[] };
    const inputs = rep.inputs as ReportInputs;
    const { seams: _s, ...noSeams } = rep;
    expect(() => writeReport(noSeams, map, clock, rep.render as RenderDomain, inputs)).toThrow('REPORT_SEAMS: seams: found no field');
    const { seamPairs: _p, ...noPairs } = rep;
    expect(() => writeReport(noPairs, map, clock, rep.render as RenderDomain, inputs)).toThrow('REPORT_SEAMS: seamPairs: found no field');
    // A row without its times is refused too: every entry carries frame and t.
    const rows = rep.seams as SeamRow[];
    const { times: _t, ...noTimes } = rows[0]!;
    expect(() => writeReport({ ...rep, seams: [noTimes] }, map, clock, rep.render as RenderDomain, inputs)).toThrow('REPORT_SEAMS: seams[0]');
    // The control: the run's own report, written again, passes the same writer.
    expect(() => writeReport(rep, map, clock, rep.render as RenderDomain, inputs)).not.toThrow();
  }, SLOW);
});

describe('#216: the one-cell floor, @rig-c/parts\' rule (rig-c/parts#503), by hand', () => {
  const hit = (px: number, w: number, h: number, cell = 1) => ({ px, cell, box: [0, 0, w * cell, h * cell] });
  test('a cell, a line and a scattered line are under it; a block and a thick cluster are over it', () => {
    expect(overFloor(hit(1, 1, 1))).toBe(false);
    expect(overFloor(hit(5, 5, 1))).toBe(false);
    expect(overFloor(hit(5, 15, 15))).toBe(false);
    expect(overFloor(hit(4, 2, 2))).toBe(true);
    expect(overFloor(hit(3, 2, 2, 0.5))).toBe(true);
  });
  test('the mutant: the floor removed reports every frame rigc names, so a one-cell crack becomes a span', () => {
    const doc = [{ a: 'x', b: 'y', status: 'read' as const, opens: [0, 1], gap: { frames: [{ index: 0, time: 0, ...hit(1, 1, 1) }, { index: 1, time: 0.1, ...hit(4, 2, 2) }] }, ghost: { frames: [] } }];
    const pairs = [{ pair: 'x|y', a: 'x', b: 'y', declared: ['d'] }];
    const floored = projectSeams(pairs, doc, new Map());
    expect(floored.seams).toEqual([{ pair: 'x|y', kind: 'gap', frames: [1, 1], times: [0.1, 0.1], maxPx: 4 }]);
    expect(floored.seamPairs[0]).toMatchObject({ opens: [1], underFloor: [0] });
    const floorless = projectSeams(pairs, doc.map((d) => ({ ...d, gap: { frames: d.gap.frames.map((h) => ({ ...h, px: 99 })) } })), new Map());
    expect(floorless.seams).toEqual([{ pair: 'x|y', kind: 'gap', frames: [0, 1], times: [0, 0.1], maxPx: 99 }]);
  });
  test('pairs: each limb\'s consecutive segments by segment, in either order once, a part with no limb declaring none', () => {
    const text = JSON.stringify({ parts: [
      { name: 'shin', limb: { name: 'leg', segment: 1, joint: 'knee' } },
      { name: 'foot', limb: { name: 'leg', segment: 2, joint: 'ankle' } },
      { name: 'thigh', limb: { name: 'leg', segment: 0 } },
      { name: 'hat' },
    ] });
    expect(readSeamPairs(text, 'p.json')).toEqual([
      { pair: 'thigh|shin', a: 'thigh', b: 'shin', declared: ['config.limbs.leg segment 1, joint "knee"'] },
      { pair: 'shin|foot', a: 'shin', b: 'foot', declared: ['config.limbs.leg segment 2, joint "ankle"'] },
    ]);
    expect(() => readSeamPairs(JSON.stringify({ parts: [{ name: 'a', limb: { name: 'l', segment: 0 } }, { name: 'b', limb: { name: 'l', segment: 0 } }] }), 'p.json')).toThrow('PARTS_JSON: p.json parts[1] ("b"): limb "l" segment 0 is already part "a"');
    expect(() => readSeamPairs('{}', 'p.json')).toThrow('PARTS_JSON');
  });
});

describe('#279: the runs --switch-min suppressed are reported, per set, with their frames and lengths', () => {
  /** 30 fps: two sets whose key skeletons the right arm meets for 4 frames each (0.133 s), under the default 0.25 s. */
  const FPS30 = 30;
  const KEY_UP: [number, number] = [150, 170];
  const KEY_OUT: [number, number] = [60, 80];
  const UP_ON: [number, number] = [8, 11];
  const OUT_ON: [number, number] = [24, 27];
  const inRun = (i: number, r: [number, number]) => i >= r[0] && i <= r[1];
  const motion: Motion = {
    ...BASE,
    n: 40,
    dt: 1 / FPS30,
    trunk: () => 90,
    hip: () => [0, 0],
    ru: (i) => (inRun(i, UP_ON) ? KEY_UP[0] : inRun(i, OUT_ON) ? KEY_OUT[0] : 30),
    rf: (i) => (inRun(i, UP_ON) ? KEY_UP[1] : inRun(i, OUT_ON) ? KEY_OUT[1] : 50),
  };
  const keySkeleton = ([ru, rf]: [number, number]): Record<string, Pt> => {
    const sh: Pt = [1000, 1000];
    const el = add(sh, dir(ru, 300));
    return { r_shoulder: sh, r_elbow: el, r_wrist: add(el, dir(rf, 250)) };
  };
  const RIG: RigOpts = { extra: { sleeve_r0: { seg_up: { image: 'seg.png', x: 30, y: 0, rotation: -90 }, seg_out: { image: 'seg.png', x: 30, y: 0, rotation: 0 } } } };
  const map = (): Record<string, unknown> => ({
    ...baseMap(),
    alternates: [
      { name: 'up', slots: { sleeve_r0: 'seg_up' }, chains: ['arm_r'], pose: keySkeleton(KEY_UP) },
      { name: 'out', slots: { sleeve_r0: 'seg_out' }, chains: ['arm_r'], pose: keySkeleton(KEY_OUT) },
    ],
  });
  interface RunsRow { set: string; nearest: Array<Record<string, unknown>>; suppressed: Array<Record<string, unknown>> }
  const reportOf = (path: string): { options: { switchMin: number }; switches: Array<{ set: string; frames: number[] }>; switchRuns: RunsRow[] } => JSON.parse(readFileSync(path, 'utf8'));
  // The report's times are the motion's key times (rounded to 1e-6 s at the writer).
  const run4 = (r: [number, number]) => ({ frames: r, count: 4, seconds: 0.133 });

  test('at the default 0.25 s: neither set shows, and SWITCH-MIN and switchRuns name both sets\' 4-frame runs (0.133 s)', () => {
    const c = setup({ rig: RIG, map: map(), pose: poseDoc(motion) });
    try {
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH')).toEqual(['SWITCH none — no set within 25° of the pose for 0.25s']);
      expect(linesOf(r, 'SWITCH-MIN')).toEqual([
        'SWITCH-MIN set "up": 1 run(s) shorter than --switch-min 0.25s not shown: frames 8–11 (4 frames, 0.133s); nearest on 1 run(s), the longest frames 8–11 (4 frames, 0.133s)',
        'SWITCH-MIN set "out": 1 run(s) shorter than --switch-min 0.25s not shown: frames 24–27 (4 frames, 0.133s); nearest on 1 run(s), the longest frames 24–27 (4 frames, 0.133s)',
      ]);
      const rep = reportOf(report);
      expect(rep.options.switchMin).toBe(0.25);
      expect(rep.switches).toEqual([]);
      expect(rep.switchRuns.map((s) => s.set)).toEqual(['up', 'out']);
      expect(rep.switchRuns[0]!.nearest).toEqual([{ ...run4(UP_ON), times: [0.266667, 0.366667], spanSeconds: 0.133 }]);
      expect(rep.switchRuns[0]!.suppressed).toEqual([{ ...run4(UP_ON), times: [0.266667, 0.366667], spanSeconds: 0.133 }]);
      expect(rep.switchRuns[1]!.nearest).toEqual([{ ...run4(OUT_ON), times: [0.8, 0.9], spanSeconds: 0.133 }]);
      expect(rep.switchRuns[1]!.suppressed).toEqual([{ ...run4(OUT_ON), times: [0.8, 0.9], spanSeconds: 0.133 }]);
    } finally {
      rmSync(c.dir, { recursive: true, force: true });
    }
  }, SLOW);

  test('control: at --switch-min 0.1 both sets show on those frames, nothing is suppressed and no SWITCH-MIN line prints', () => {
    const c = setup({ rig: RIG, map: map(), pose: poseDoc(motion) });
    try {
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report, '--switch-min', '0.1']);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH').map((l) => l.split(';').slice(0, 3).join(';'))).toEqual([
        'SWITCH set "up" — shows "sleeve_r0" = "seg_up"; chains arm_r; frames 8–11 (t=0.267s until 0.400s) — distance max 0.0°, median 0.0°',
        'SWITCH set "out" — shows "sleeve_r0" = "seg_out"; chains arm_r; frames 24–27 (t=0.800s until 0.933s) — distance max 0.0°, median 0.0°',
      ]);
      expect(linesOf(r, 'SWITCH-MIN')).toEqual([]);
      const rep = reportOf(report);
      expect(rep.options.switchMin).toBe(0.1);
      expect(rep.switches.map((s) => [s.set, s.frames])).toEqual([['up', UP_ON], ['out', OUT_ON]]);
      expect(rep.switchRuns.map((s) => [s.set, s.nearest.map((x) => x.frames), s.suppressed])).toEqual([['up', [UP_ON], []], ['out', [OUT_ON], []]]);
    } finally {
      rmSync(c.dir, { recursive: true, force: true });
    }
  }, SLOW);
});
