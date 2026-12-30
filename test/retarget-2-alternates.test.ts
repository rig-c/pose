import {
  afterEach,
  describe,
  expect,
  test,
  spawnSync,
  createHash,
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
  poseRawSetup,
  holdShort,
  isAcross,
  mergeRuns,
  spreadFlips,
  clean,
  loopTrack,
  type RigcTrack,
  readPoseSequence,
  writePoseSequence,
  keysOnFrameTimes,
  type MotionDoc,
  ROOT,
  CLI,
  RIGC,
  MUTANTS,
  DEG,
  RAD,
  ANGLE_TOL,
  ORIGIN_TOL,
  SLOW,
  type Pt,
  wrap,
  legacyReportRows,
  made,
  tempDir,
  type BoneSpec,
  type RigOpts,
  writeRig,
  type ChainSpec,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  POSE_TRUNK,
  SCALE,
  BONE_ANGLE,
  angleOf,
  dir,
  add,
  positions,
  type JointsDoc,
  poseDoc,
  cleanedDoc,
  type Ran,
  cli,
  type Case,
  setup,
  retarget,
  fails,
  linesOf,
  stanceRuns,
  documentedReport,
  loadBuild,
  byName,
  worldAngle,
  misses,
  motionOf,
  cardTest,
  MUTATIONS,
  cocoDoc,
  type ReadSeq,
  SMOOTH,
  REDUCE_MUTANT,
  worstErrors,
  keysOf,
} from './retarget-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('alternates (#6): sets of attachments switched beside the bone keys', () => {
  /** The right arm away from its key skeleton except on frames `on`, where it is exactly it. */
  const KEY_RU = 150;
  const KEY_RF = 170;
  /**
   * Since #67 the trunk stands still here (the hip in place, the chest upright): with BASE's travel the
   * shoulder moves up to 9 px a frame, and on the first frame of a held pose the per-coordinate 5-frame
   * median mixes two frames' coordinates far enough (> 0.2 trunk) for clean to take it as a spike.
   */
  const armed = (on: (i: number) => boolean): Motion => ({ ...BASE, trunk: () => 90, hip: () => [0, 0], ru: (i) => (on(i) ? KEY_RU : 30), rf: (i) => (on(i) ? KEY_RF : 50) });
  /** A key skeleton of the right arm at another scale and place than the pose's. */
  const keySkeleton = (ru = KEY_RU, rf = KEY_RF): Record<string, Pt> => {
    const sh: Pt = [1000, 1000];
    const el = add(sh, dir(ru, 300));
    return { r_shoulder: sh, r_elbow: el, r_wrist: add(el, dir(rf, 250)) };
  };
  /** The rig's alternates: the upper arm drawn raised and drawn out, and a shoulder cap only the raised set shows (an extra slot, empty at setup). */
  const ALT_RIG: RigOpts = {
    extra: {
      sleeve_r0: { seg_up: { image: 'seg.png', x: 30, y: 0, rotation: -90 }, seg_out: { image: 'seg.png', x: 30, y: 0, rotation: 0 } },
      cap_r: { cap_up: { image: 'seg.png', x: 0, y: 0, rotation: 0 } },
    },
    extraSlots: [{ name: 'cap_r', bone: 'sleeve_r0', attachment: null }],
  };
  const up = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'up', slots: { sleeve_r0: 'seg_up', cap_r: 'cap_up' }, hides: ['sleeve_r1'], chains: ['arm_r'], pose: keySkeleton(), ...o });
  const out = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'out', slots: { sleeve_r0: 'seg_out' }, chains: ['arm_r'], pose: keySkeleton(60, 80), ...o });
  const altMap = (...sets: Array<Record<string, unknown>>): Record<string, unknown> => ({ ...baseMap(), alternates: sets });
  type SlotTrackOut = { slot: string; property: string; keys: Array<{ t: number; v: string | null }> };
  const slotTracks = (path: string): SlotTrackOut[] => (motionOf(path).animations.dance!.tracks as unknown as SlotTrackOut[]).filter((t) => 'slot' in t);
  /** What rig-c's own poser shows in a slot on every frame of the gated build. */
  const shows = (build: string, slot: string, n = BASE.n, dt = BASE.dt): Array<string | null> =>
    poseRawAnimation(loadBuild(build), 'dance', Array.from({ length: n - 1 }, () => dt)).map((p) => p.slots.find((row) => row[0] === slot)![1]);
  const each = <T>(f: (i: number) => T, n = BASE.n): T[] => Array.from({ length: n }, (_, i) => f(i));
  interface ReportOut {
    options: Record<string, unknown>;
    switches: Array<Record<string, unknown>>;
    uncovered: Array<{ slot: string; attachment: string; chains: string[]; times: number[] }> | null;
    turns: Array<Record<string, unknown>>;
    range: Array<Record<string, unknown>>;
    artRange: Array<Record<string, unknown>>;
    endOn: unknown[];
  }
  const reportOf = (path: string): ReportOut => JSON.parse(readFileSync(path, 'utf8')) as ReportOut;

  test('a set shows on the span where the pose is its key skeleton: every slot of it, keyed, gated and read back by rig-c\'s poser', () => {
    const on = (i: number) => i >= 5 && i <= 10;
    const c = setup({ rig: ALT_RIG, map: altMap(up(), out()), pose: poseDoc(armed(on)) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SWITCH')).toEqual([
      'SWITCH set "up" — shows "sleeve_r0" = "seg_up", "cap_r" = "cap_up", hides "sleeve_r1"; chains arm_r; frames 5–10 (t=0.625s until 1.375s) — distance max 0.0°, median 0.0°; moved on frame 5 stays (60.0°/frame; window frames 4–6), off frame 11 stays (60.0°/frame; window frames 10–12)',
    ]);
    // Keyed half a frame before the frame each change shows on; back to the setup attachment the model states (nothing, for the cap).
    expect(slotTracks(c.out)).toEqual([
      { slot: 'sleeve_r0', property: 'attachment', keys: [{ t: 0.5625, v: 'seg_up' }, { t: 1.3125, v: 'seg' }] },
      { slot: 'cap_r', property: 'attachment', keys: [{ t: 0.5625, v: 'cap_up' }, { t: 1.3125, v: null }] },
      { slot: 'sleeve_r1', property: 'attachment', keys: [{ t: 0.5625, v: null }, { t: 1.3125, v: 'seg' }] },
    ]);
    const rep = reportOf(report);
    expect(rep.options.switchTolerance).toBe(25);
    expect(rep.options.switchMin).toBe(0.25);
    expect(rep.options.switchAt).toBe('first');
    // `first` is the default (#31 round 2): each boundary is reported where the selection put it, with its window and its speed.
    const stay = (f: number) => ({ frame: [f, f], frames: 0, seconds: 0, window: [f - 1, f + 1], speed: { old: 60, new: 60 } });
    expect(legacyReportRows(rep.switches, ['times'])).toEqual([{ set: 'up', chains: ['arm_r'], slots: { sleeve_r0: 'seg_up', cap_r: 'cap_up' }, hides: ['sleeve_r1'], offsets: {}, from: 0.625, to: 1.375, frames: [5, 10], distance: { max: 0, median: 0 }, artTurn: {}, moved: { on: stay(5), off: stay(11) } }]);
    // The bones still land: a switch adds tracks, it moves no key.
    expect(misses(c.build, armed(on))).toEqual([]);
    expect(shows(c.build, 'sleeve_r0')).toEqual(each((i) => (on(i) ? 'seg_up' : 'seg')));
    expect(shows(c.build, 'cap_r')).toEqual(each((i) => (on(i) ? 'cap_up' : null)));
    expect(shows(c.build, 'sleeve_r1')).toEqual(each((i) => (on(i) ? null : 'seg')));
    // The written motion builds green on its own.
    const b = spawnSync(process.execPath, [RIGC, 'build', '--rig', join(c.rig, 'rig.json'), '--motion', c.out, '--out', join(c.dir, 'rebuild')], { encoding: 'utf8' });
    expect(b.status).toBe(0);
  }, SLOW);

  test('control: a pose never within the tolerance switches nothing and adds no track', () => {
    const c = setup({ rig: ALT_RIG, map: altMap(up(), out()), pose: poseDoc(armed(() => false)) });
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SWITCH')).toEqual(['SWITCH none — no set within 25° of the pose for 0.25s']);
    expect(slotTracks(c.out)).toEqual([]);
  }, SLOW);

  describe('#355: a set is shown only where its drawing is within the tolerance of the pose', () => {
    /** A copy of the package with the #355 rules taken out (today's rule): no key/drawn refusal, every art turn shows, no end-on hold. */
    function before355(): { cli: string; done: () => void } {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const edit = (file: string, from: string, to: string) => {
        const path = join(d, 'src', file);
        const src = readFileSync(path, 'utf8');
        expect(src.split(from)).toHaveLength(2);
        writeFileSync(path, src.replace(from, to));
      };
      edit('switch.ts', 'export function artShows(a: AlternateSet, targets: ReadonlyMap<string, readonly number[]>, i: number, tolerance: number, shortInfo?: ShortSwitchInfo, map?: JointMap, raisedByHead = false): boolean {', 'export function artShows(a: AlternateSet, targets: ReadonlyMap<string, readonly number[]>, i: number, tolerance: number, shortInfo?: ShortSwitchInfo, map?: JointMap, raisedByHead = false): boolean {\n  if (a !== null) return true;');
      edit('retarget-alternates.ts', "for (const x of keyDrawnProblems(map, opts.switchTolerance, opts.raisedByHead === true)) p.add('SET_KEY_DRAWN', x);", '');
      edit('retarget-alternates.ts', '  if (shortInfo !== undefined) {\n    for (const s of sw.switches) {', '  if (shortInfo !== undefined && shortInfo === null) {\n    for (const s of sw.switches) {');
      return { cli: join(d, 'cli.ts'), done: () => rmSync(d, { recursive: true, force: true }) };
    }
    const TOL = 25;
    /** The right arm on its key skeleton on frames 2–13 (the upper arm `du` off it on frames 8–13), away from it elsewhere. */
    const onKey = (du = 0): Motion => ({ ...BASE, trunk: () => 90, hip: () => [0, 0], ru: (i) => (i >= 2 && i <= 13 ? KEY_RU + (i >= 8 ? du : 0) : 30), rf: (i) => (i >= 2 && i <= 13 ? KEY_RF : 50) });

    test('a key that disagrees with its drawn angle by more than --switch-tolerance is refused by name; control: a wider tolerance takes it', () => {
      const c = setup({ rig: ALT_RIG, map: altMap(up({ drawn: { sleeve_r0: KEY_RU + 40, sleeve_r1: KEY_RF } })), pose: poseDoc(onKey()) });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r)).toEqual([
        'FAIL  SET_KEY_DRAWN: set "up" bone "sleeve_r0": its key skeleton r_shoulder → r_elbow points at +150.00° and its "drawn" angle is +190.00°, 40.00° apart, more than --switch-tolerance 25°; the set is chosen by its key and shown at its drawn angle, so it would show this drawing turned that far from its pose — make the key skeleton the drawing\'s, or correct "drawn"',
      ]);
      expect(existsSync(c.out)).toBe(false);
      const wide = retarget(c, ['--switch-tolerance', '45']);
      expect(wide.stderr).toBe('');
      expect(wide.status).toBe(0);
    }, SLOW);

    test('no frame shows a drawing turned past the tolerance (N/N); today\'s rule showed six at 35°, and SWITCH-TURN and switchRuns name them', () => {
      // Drawn 20° from its key (within the tolerance, so taken), the pose on the key on 2–7 (art turn 20°) and 15° off it
      // the other way on 8–13: the key's distance 15° chooses the set, and its art would turn 35°.
      const drawnU = KEY_RU + 20;
      const m = onKey(-15);
      const c = setup({ rig: ALT_RIG, map: altMap(up({ drawn: { sleeve_r0: drawnU, sleeve_r1: KEY_RF } })), pose: poseDoc(m) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const turnOf = (i: number) => Math.abs(wrap(m.ru(i) - drawnU));
      const shown = shows(c.build, 'sleeve_r0').flatMap((v, i) => (v === 'seg_up' ? [i] : []));
      const within = shown.filter((i) => turnOf(i) <= TOL);
      console.log(`  #355: ${within.length}/${shown.length} frame(s) shown within ${TOL}° of the drawing`);
      expect(shown).toEqual([2, 3, 4, 5, 6, 7]);
      expect(within).toEqual(shown);
      expect(linesOf(r, 'SWITCH-TURN')).toEqual([
        'SWITCH-TURN set "up": not shown on 6 frame(s) in 1 run(s) where a bone it draws turned more than --switch-tolerance 25° from its drawn angle (end-on segments held at it): frames 8–13 (6 frames, 0.750s); the nearest other set within the tolerance, or the base art, shows there',
      ]);
      const runs = (JSON.parse(readFileSync(report, 'utf8')) as { switchRuns: Array<{ set: string; turned: Array<{ frames: number[] }> }> }).switchRuns;
      expect(runs.map((x) => [x.set, x.turned.map((t) => t.frames)])).toEqual([['up', [[8, 13]]]]);
      expect(misses(c.build, m)).toEqual([]);
      // Today's rule: the key's distance alone shows it on 2–13, six frames with the drawing 35° from the pose.
      const old = before355();
      try {
        const o = setup({ rig: ALT_RIG, map: altMap(up({ drawn: { sleeve_r0: drawnU, sleeve_r1: KEY_RF } })), pose: poseDoc(m) });
        expect(retarget(o, [], old.cli).status).toBe(0);
        const oldShown = shows(o.build, 'sleeve_r0').flatMap((v, i) => (v === 'seg_up' ? [i] : []));
        console.log(`  #355 today's rule: ${oldShown.filter((i) => turnOf(i) <= TOL).length}/${oldShown.length} frame(s) within ${TOL}°, up to ${Math.max(...oldShown.map(turnOf)).toFixed(1)}°`);
        expect(oldShown).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
      } finally {
        old.done();
      }
    }, SLOW);

    test('control: where no drawing turns past the tolerance, the motion is the bytes today\'s rule writes', () => {
      const old = before355();
      try {
        for (const [name, m, drawn, extra] of [
          ['on its key', onKey(), { sleeve_r0: KEY_RU, sleeve_r1: KEY_RF }, []],
          ['10° off its key, drawn 10° the other way', onKey(-10), { sleeve_r0: KEY_RU + 10, sleeve_r1: KEY_RF }, []],
          ['no drawn angle', onKey(-20), {}, []],
          ['--short on, nothing end-on', onKey(), { sleeve_r0: KEY_RU, sleeve_r1: KEY_RF }, ['--short', '0.35']],
        ] as Array<[string, Motion, Record<string, number>, string[]]>) {
          const a = setup({ rig: ALT_RIG, map: altMap(up({ drawn })), pose: poseDoc(m) });
          const b = setup({ rig: ALT_RIG, map: altMap(up({ drawn })), pose: poseDoc(m) });
          expect(retarget(a, extra).status).toBe(0);
          expect(retarget(b, extra, old.cli).status).toBe(0);
          const ha = createHash('sha256').update(readFileSync(a.out)).digest('hex');
          const hb = createHash('sha256').update(readFileSync(b.out)).digest('hex');
          console.log(`  #355 ${name}: ${ha.slice(0, 12)} / today's ${hb.slice(0, 12)}`);
          expect(ha).toBe(hb);
        }
      } finally {
        old.done();
      }
    }, SLOW);

    test('an end-on segment (under --short) is held at the drawn angle while the set shows; today\'s rule followed the short hold', () => {
      // The forearm drawn 20° from its key; on frames 6–8 the wrist sits 5 px from the elbow, 90° off: a tenth of its median length.
      const drawnF = KEY_RF + 20;
      const m = onKey();
      const endOn = (i: number) => i >= 6 && i <= 8;
      const doc = poseDoc(m, (i, j) => {
        if (!endOn(i)) return;
        const el = j.r_elbow!.at as Pt;
        j.r_wrist = { state: 'observed', at: add(el, dir(KEY_RF + 90, 5)), score: 0.9 };
      });
      const map = altMap(up({ drawn: { sleeve_r0: KEY_RU, sleeve_r1: drawnF } }));
      const c = setup({ rig: ALT_RIG, map, pose: doc });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--short', '0.35', '--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const sw = (JSON.parse(readFileSync(report, 'utf8')) as { switches: Array<{ set: string; frames: number[]; endOnHeld?: Record<string, number[][]> }> }).switches;
      expect(sw.map((x) => [x.set, x.frames, x.endOnHeld])).toEqual([['up', [2, 13], { sleeve_r1: [[6, 8]] }]]);
      expect(linesOf(r, 'SWITCH')[0]).toContain('end-on, held at drawn: "sleeve_r1" frames 6–8');
      // The forearm lands on its drawn angle on the end-on frames, on the pose everywhere else.
      expect(misses(c.build, m, (b, i) => (b === 'sleeve_r1' && endOn(i) ? drawnF : angleOf(m, b, i)))).toEqual([]);
      const old = before355();
      try {
        const o = setup({ rig: ALT_RIG, map, pose: doc });
        expect(retarget(o, ['--short', '0.35'], old.cli).status).toBe(0);
        // Today: the short hold's interpolation, the key's angle (20° from the drawing).
        expect(misses(o.build, m)).toEqual([]);
      } finally {
        old.done();
      }
    }, SLOW);
  });

  describe('#360: a set bound to frames shows on exactly them — no key, no tolerance, no switch-min', () => {
    /** A copy of the package without the bind path: the bind read as a window the angle rule picks inside, and nothing overlaid. */
    function withoutBind(): { cli: string; done: () => void } {
      mkdirSync(MUTANTS, { recursive: true });
      const d = mkdtempSync(join(MUTANTS, 'm-'));
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'switch.ts');
      let src = readFileSync(path, 'utf8');
      for (const [from, to] of [
        ['        if (a.bind !== undefined) continue;\n        if (a.frames', '        if (a.bind !== undefined && !bound.get(a.name)![i]) continue;\n        if (a.frames'],
        ['      for (let i = 0; i < n; i++) if (m[i]) pick[i] = a;\n', ''],
        ['  const groups = competing(map.alternates.filter((a) => a.bind === undefined));', '  const groups = competing(map.alternates);'],
        ["  for (const b of boundSets) spans(bound.get(b.name)!.map((v) => (v ? b : null)), { ...opts, switchAt: 'first' }, true);\n", ''],
        ['(a.bind !== undefined && !own)', 'own'],
        ['      if (a.bind !== undefined) continue;\n      nearestOn.set', '      nearestOn.set'],
        ['      if (a.bind !== undefined) continue;\n      const dropped = droppedOn', '      const dropped = droppedOn'],
      ] as Array<[string, string]>) {
        expect(src.split(from)).toHaveLength(2);
        src = src.replace(from, to);
      }
      writeFileSync(path, src);
      return { cli: join(d, 'cli.ts'), done: () => rmSync(d, { recursive: true, force: true }) };
    }
    /** The pose never near the key skeleton (the right arm at 30°/50°, the key at 150°/170°: 120° apart, past the 25° tolerance), and the drawing 120° from its key. */
    const FAR = armed(() => false);
    const farSet = (bind: unknown) => up({ bind, drawn: { sleeve_r0: KEY_RU - 120, sleeve_r1: KEY_RF - 120 } });
    // One one-frame bind (frame 3, 0.125 s, under the 0.25 s --switch-min) and one run (7–10).
    const BOUND = [3, 7, 8, 9, 10];
    const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

    test('N/N bound frames with the key 120° off, a one-frame bind kept, keyed half a frame before each change, read back by rig-c\'s poser', () => {
      const c = setup({ rig: ALT_RIG, map: altMap(farSet([[3, 3], [7, 10]])), pose: poseDoc(FAR) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      const shown = shows(c.build, 'sleeve_r0').flatMap((v, i) => (v === 'seg_up' ? [i] : []));
      console.log(`  #360: bound set shown on ${shown.filter((i) => BOUND.includes(i)).length}/${BOUND.length} bound frames by rig-c's poser, ${shown.filter((i) => !BOUND.includes(i)).length} outside`);
      expect(shown).toEqual(BOUND);
      expect(shows(c.build, 'cap_r')).toEqual(each((i) => (BOUND.includes(i) ? 'cap_up' : null)));
      expect(shows(c.build, 'sleeve_r1')).toEqual(each((i) => (BOUND.includes(i) ? null : 'seg')));
      // Each change keyed at the midpoint of the frame before and the frame it shows on (0.125 s frames).
      expect(slotTracks(c.out)[0]).toEqual({ slot: 'sleeve_r0', property: 'attachment', keys: [{ t: 0.3125, v: 'seg_up' }, { t: 0.4375, v: 'seg' }, { t: 0.8125, v: 'seg_up' }, { t: 1.3125, v: 'seg' }] });
      expect(linesOf(r, 'SWITCH-BIND')).toEqual(['SWITCH-BIND set "up": bound on 5 frame(s) in 2 run(s), 3, 7–10 (from "bind" [[3,3],[7,10]]); shown on 5/5 — no key distance, art-turn gate, --switch-min, bridging or hysteresis, and nowhere else']);
      expect(linesOf(r, 'SWITCH').map((l) => l.split('; moved')[0])).toEqual([
        'SWITCH set "up" — shows "sleeve_r0" = "seg_up", "cap_r" = "cap_up", hides "sleeve_r1"; chains arm_r; frame 3 (t=0.375s until 0.500s) — bound (its key not used); art turn "sleeve_r0" max 0.0°, median 0.0°; "sleeve_r1" max 0.0°, median 0.0°',
        'SWITCH set "up" — shows "sleeve_r0" = "seg_up", "cap_r" = "cap_up", hides "sleeve_r1"; chains arm_r; frames 7–10 (t=0.875s until 1.375s) — bound (its key not used); art turn "sleeve_r0" max 0.0°, median 0.0°; "sleeve_r1" max 0.0°, median 0.0°',
      ]);
      const rep = JSON.parse(readFileSync(report, 'utf8')) as { switchBinds: unknown; switchRuns: unknown[]; switches: Array<{ bound?: boolean; frames: number[] }> };
      expect(rep.switchBinds).toEqual([{ set: 'up', frames: [[3, 3], [7, 10]] }]);
      expect(rep.switchRuns).toEqual([]);
      expect(rep.switches.map((x) => [x.frames, x.bound])).toEqual([[[3, 3], true], [[7, 10], true]]);
      // A switch adds tracks; it moves no key.
      expect(misses(c.build, FAR)).toEqual([]);
    }, SLOW);

    test('the cycle form writes the bytes of the explicit list it expands to', () => {
      // A 6-frame cycle, [3, 4] over 16 frames: 3–4, 9–10, 15 (cut at the end).
      const a = setup({ rig: ALT_RIG, map: altMap(farSet({ cycle: 6, at: [[3, 4]] })), pose: poseDoc(FAR) });
      const b = setup({ rig: ALT_RIG, map: altMap(farSet([[3, 4], [9, 10], [15, 15]])), pose: poseDoc(FAR) });
      const ra = retarget(a, ['--report', join(a.dir, 'report.json')]);
      const rb = retarget(b, ['--report', join(b.dir, 'report.json')]);
      expect(ra.status).toBe(0);
      expect(rb.status).toBe(0);
      const ha = hash(a.out);
      const hb = hash(b.out);
      console.log(`  #360 cycle ${ha.slice(0, 12)} / explicit ${hb.slice(0, 12)}`);
      expect(ha).toBe(hb);
      const binds = (p: string) => (JSON.parse(readFileSync(p, 'utf8')) as { switchBinds: unknown }).switchBinds;
      expect(binds(join(a.dir, 'report.json'))).toEqual(binds(join(b.dir, 'report.json')));
      expect(shows(a.build, 'sleeve_r0').flatMap((v, i) => (v === 'seg_up' ? [i] : []))).toEqual([3, 4, 9, 10, 15]);
    }, SLOW);

    test('refused by name: overlapping binds, a range past the end, a malformed bind; nothing written', () => {
      const c = setup({ rig: ALT_RIG, map: altMap(farSet([[2, 5]]), out({ bind: { cycle: 8, at: [[5, 6]] } })), pose: poseDoc(FAR) });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r)).toEqual(['FAIL  SET_BIND_OVERLAP: sets "up" and "out" are both bound on 1 frame(s), 5, and both draw bone "sleeve_r0"; one drawing shows per bone and slot on a frame, and nothing decides between two bound sets — bind them on different frames']);
      expect(existsSync(c.out)).toBe(false);
      const end = setup({ rig: ALT_RIG, map: altMap(farSet([[14, 16]])), pose: poseDoc(FAR) });
      const re = retarget(end);
      expect(re.status).toBe(1);
      expect(fails(re)).toEqual(['FAIL  SET_BIND_FRAMES: set "up" "bind" range(s) [14,16] end(s) past the sequence\'s last frame 15 (16 frames); an explicit bound range lies inside the sequence — a cycle-relative bind { "cycle", "at" } is clipped at its end instead']);
      const bad = setup({ rig: ALT_RIG, map: altMap(farSet([[5, 3]])), pose: poseDoc(FAR) });
      const rbad = retarget(bad);
      expect(rbad.status).toBe(1);
      expect(fails(rbad).some((l) => l.startsWith('FAIL  MAP_ALT_BIND: set "up" "bind" is [[5,3]]'))).toBe(true);
      // Control: the same two sets on disjoint frames.
      const ok = setup({ rig: ALT_RIG, map: altMap(farSet([[2, 4]]), out({ bind: { cycle: 8, at: [[5, 6]] } })), pose: poseDoc(FAR) });
      expect(retarget(ok).status).toBe(0);
      expect(shows(ok.build, 'sleeve_r0')).toEqual(each((i) => ([2, 3, 4].includes(i) ? 'seg_up' : [5, 6, 13, 14].includes(i) ? 'seg_out' : 'seg')));
    }, SLOW);

    test('mutant: without the bind path, the far-key bind and the one-frame bind do not show', () => {
      const old = withoutBind();
      try {
        const far = setup({ rig: ALT_RIG, map: altMap(farSet([[3, 3], [7, 10]])), pose: poseDoc(FAR) });
        expect(retarget(far, [], old.cli).status).toBe(0);
        const farShown = shows(far.build, 'sleeve_r0').filter((v) => v === 'seg_up').length;
        // The key on the pose (frames 2–4, three frames so clean keeps them), bound on frame 3 alone: one frame, under --switch-min.
        const near = armed((i) => i >= 2 && i <= 4);
        const one = setup({ rig: ALT_RIG, map: altMap(up({ bind: [[3, 3]] })), pose: poseDoc(near) });
        const ro = retarget(one, [], old.cli);
        expect(ro.stderr).toBe('');
        expect(ro.status).toBe(0);
        // Read as a window, frame 3 is picked and then dropped by the minimum span.
        expect(linesOf(ro, 'SWITCH-MIN')).toEqual(['SWITCH-MIN set "up": 1 run(s) shorter than --switch-min 0.25s not shown: frame 3 (1 frame, 0.125s); nearest on 1 run(s), the longest frame 3 (1 frame, 0.125s)']);
        const oneShown = shows(one.build, 'sleeve_r0').filter((v) => v === 'seg_up').length;
        console.log(`  #360 mutant: far-key bind shown on ${farShown}/${BOUND.length}, one-frame bind on ${oneShown}/1`);
        expect(farShown).toBe(0);
        expect(oneShown).toBe(0);
        // The same under the bind path.
        const real = setup({ rig: ALT_RIG, map: altMap(up({ bind: [[3, 3]] })), pose: poseDoc(near) });
        expect(retarget(real).status).toBe(0);
        expect(shows(real.build, 'sleeve_r0').flatMap((v, i) => (v === 'seg_up' ? [i] : []))).toEqual([3]);
      } finally {
        old.done();
      }
    }, SLOW);
  });

  test('set → set directly: the second set\'s frame puts the first set\'s slots back to setup (its extra slot empty)', () => {
    const pose = poseDoc({ ...BASE, ru: (i) => (i <= 7 ? KEY_RU : 60), rf: (i) => (i <= 7 ? KEY_RF : 80) });
    const c = setup({ rig: ALT_RIG, map: altMap(up(), out()), pose });
    const r = retarget(c);
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SWITCH').map((l) => l.split(' — ')[0])).toEqual(['SWITCH set "up"', 'SWITCH set "out"']);
    expect(slotTracks(c.out)).toEqual([
      { slot: 'sleeve_r0', property: 'attachment', keys: [{ t: 0, v: 'seg_up' }, { t: 0.9375, v: 'seg_out' }] },
      { slot: 'cap_r', property: 'attachment', keys: [{ t: 0, v: 'cap_up' }, { t: 0.9375, v: null }] },
      { slot: 'sleeve_r1', property: 'attachment', keys: [{ t: 0, v: null }, { t: 0.9375, v: 'seg' }] },
    ]);
    expect(shows(c.build, 'sleeve_r0')).toEqual(each((i) => (i <= 7 ? 'seg_up' : 'seg_out')));
    expect(shows(c.build, 'cap_r')).toEqual(each((i) => (i <= 7 ? 'cap_up' : null)));
    expect(shows(c.build, 'sleeve_r1')).toEqual(each((i) => (i <= 7 ? null : 'seg')));
  }, SLOW);

  // Since #67 every run and gap here is ≥ 3 frames: clean's 5-frame median takes a 1- or 2-frame pose out as a spike,
  // so the minimum is raised to 0.5 s (4 frames) to keep a run, and a gap, shorter than it.
  test('a run shorter than --switch-min is dropped (the base art shows there); control: under a smaller one it stays', () => {
    const c = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(armed((i) => (i >= 2 && i <= 4) || (i >= 9 && i <= 12))) });
    const r = retarget(c, ['--switch-min', '0.5']);
    expect(r.status).toBe(0);
    // Frames 2–4 are 0.375 s; frames 9–12 are 0.5 s, which is the minimum and stays (the gap, 0.5 s, is not bridged).
    expect(linesOf(r, 'SWITCH').map((l) => /frames? [\d–]+/.exec(l)![0])).toEqual(['frames 9–12']);
    expect(slotTracks(c.out)[0]!.keys).toEqual([{ t: 1.0625, v: 'seg_up' }, { t: 1.5625, v: 'seg' }]);
    const r2 = retarget(c, ['--switch-min', '0.25']);
    expect(r2.status).toBe(0);
    expect(linesOf(r2, 'SWITCH').map((l) => /frames? [\d–]+/.exec(l)![0])).toEqual(['frames 2–4', 'frames 9–12']);
  }, SLOW);

  test('a gap shorter than --switch-min between two runs of one set is bridged (no flash of the base art); control: a gap as long as it is not', () => {
    const c = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(armed((i) => (i >= 2 && i <= 5) || (i >= 9 && i <= 12))) });
    const r = retarget(c, ['--switch-min', '0.5']);
    expect(r.status).toBe(0);
    // Frames 6–8 are 0.375 s off the key skeleton: bridged, one span 2–12.
    expect(linesOf(r, 'SWITCH').map((l) => /frames? [\d–]+/.exec(l)![0])).toEqual(['frames 2–12']);
    expect(shows(c.build, 'sleeve_r0')).toEqual(each((i) => (i >= 2 && i <= 12 ? 'seg_up' : 'seg')));
    const c2 = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(armed((i) => (i >= 2 && i <= 5) || (i >= 10 && i <= 13))) });
    const r2 = retarget(c2, ['--switch-min', '0.5']);
    expect(r2.status).toBe(0);
    // Frames 6–9 are 0.5 s, the minimum itself: two spans.
    expect(linesOf(r2, 'SWITCH').map((l) => /frames? [\d–]+/.exec(l)![0])).toEqual(['frames 2–5', 'frames 10–13']);
  }, SLOW);

  test('frames (a stopgap): a set shows only inside its window, and there it is chosen over an equal set without one', () => {
    const on = (i: number) => i >= 2 && i <= 12;
    const twin = (o: Record<string, unknown> = {}) => ({ ...up(), name: 'twin', slots: { sleeve_r0: 'seg_out' }, ...o });
    const c = setup({ rig: ALT_RIG, map: altMap(up(), twin({ frames: [[4, 5], [6, 7]] })), pose: poseDoc(armed(on)) });
    const r = retarget(c);
    expect(r.status).toBe(0);
    // Both sets match frames 2–12 exactly: "twin" takes its window 4–7, "up" the rest.
    expect(linesOf(r, 'SWITCH').map((l) => /set "(\w+)".*?frames? ([\d–]+)/.exec(l)!.slice(1).join(' '))).toEqual(['up 2–3', 'twin 4–7', 'up 8–12']);
    expect(shows(c.build, 'sleeve_r0')).toEqual(each((i) => (i >= 4 && i <= 7 ? 'seg_out' : on(i) ? 'seg_up' : 'seg')));
    const bad = setup({ rig: ALT_RIG, map: altMap(up(), twin({ frames: [[7, 4]] })), pose: poseDoc(armed(on)) });
    const rb = retarget(bad);
    expect(rb.status).toBe(1);
    expect(fails(rb).some((l) => l.includes('MAP_ALT_FRAMES'))).toBe(true);
  }, SLOW);

  test('FRAMES: a window that does not switch says why, frame by frame (#43)', () => {
    const on = (i: number) => i >= 6 && i <= 9;
    const c = setup({ rig: ALT_RIG, map: altMap(up({ frames: [[3, 12]] })), pose: poseDoc(armed(on)) });
    const r = retarget(c);
    expect(r.status).toBe(0);
    const l = linesOf(r, 'FRAMES');
    expect(l).toHaveLength(1);
    expect(l[0]).toContain('set "up" window 3–12: frames 3–5 outside the tolerance');
    expect(l[0]).toContain('frames 10–12 outside the tolerance');
    expect(l[0]).toContain('a window restricts a set, it never forces one');
  }, SLOW);

  test('offsets: a stepped translate on the bone, the offset over the span and 0 outside, read back by rig-c\'s poser', () => {
    const on = (i: number) => i >= 5 && i <= 10;
    const c = setup({ rig: ALT_RIG, map: altMap(up({ offsets: { sleeve_r1: [3, -2] } })), pose: poseDoc(armed(on)) });
    const report = join(c.dir, 'report.json');
    const r = retarget(c, ['--report', report]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(linesOf(r, 'SWITCH')[0]).toContain('; offsets "sleeve_r1" (3, -2); moved on ');
    const tracks = motionOf(c.out).animations.dance!.tracks as unknown as Array<{ bone?: string; slot?: string; property: string; keys: unknown[] }>;
    expect(tracks.map((t) => `${t.bone ?? t.slot}.${t.property}`).slice(-5)).toEqual(['hip.translate', 'sleeve_r1.translate', 'sleeve_r0.attachment', 'cap_r.attachment', 'sleeve_r1.attachment']);
    expect(tracks.find((t) => t.bone === 'sleeve_r1' && t.property === 'translate')!.keys).toEqual([
      { t: 0, v: [0, 0], ease: 'stepped' },
      { t: 0.5625, v: [3, -2], ease: 'stepped' },
      { t: 1.3125, v: [0, 0] },
    ]);
    // #334: no attachment or stepped key sits on a frame time.
    const frameTimes = (JSON.parse(readFileSync(report, 'utf8')) as { frameTimes: number[] }).frameTimes;
    expect(keysOnFrameTimes(motionOf(c.out) as unknown as MotionDoc, frameTimes)).toEqual([]);
    // The forearm's origin in its parent's axes: setup (70, 0), plus the offset over the span — on every frame and halfway between.
    const doc = loadBuild(c.build);
    const poses = poseRawAnimation(doc, 'dance', Array.from({ length: 2 * (BASE.n - 1) }, () => BASE.dt / 2));
    const local = poses.map((p) => {
      const b = byName(p.bones);
      const pa = b.get('sleeve_r0')!;
      const ch = b.get('sleeve_r1')!;
      const dx = ch.worldX - pa.worldX;
      const dy = ch.worldY - pa.worldY;
      const det = pa.a * pa.d - pa.b * pa.c;
      return [Math.round(((pa.d * dx - pa.b * dy) / det) * 1000) / 1000 + 0, Math.round(((-pa.c * dx + pa.a * dy) / det) * 1000) / 1000 + 0];
    });
    expect(local).toEqual(Array.from({ length: 2 * BASE.n - 1 }, (_, k) => (k >= 9 && k <= 20 ? [73, -2] : [70, 0])));
    // An origin moved under an x aim turns nothing: every bone lands.
    expect(misses(c.build, armed(on))).toEqual([]);
    expect(reportOf(report).switches[0]!.offsets).toEqual({ sleeve_r1: [3, -2] });
  }, SLOW);

  describe('where a switch is keyed (#31): with --switch-at peak, each boundary at the fastest qualifying frame within ±switch-min/2', () => {
    /** 24 fps, 2 s: the right arm by its upper arm's world angle per frame, the forearm 20° past it (the key skeleton's elbow). */
    const N = 48;
    const DT = 1 / 24;
    const at24 = (ru: (i: number) => number): Motion => ({ ...BASE, n: N, dt: DT, ru, rf: (i) => ru(i) + 20 });
    interface MoveOut { frame: [number, number]; frames: number; seconds: number; window: [number, number]; speed: { old: number; new: number } }
    const movesOf = (path: string) => reportOf(path).switches.map((s) => ({ set: s.set as string, frames: s.frames as [number, number], moved: s.moved as { on: MoveOut | null; off: MoveOut | null } }));
    /** The run's times, rounded to the microsecond as the retarget reads them; a key half a frame before frame i; the seconds from frame a to b. */
    const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
    const tOf = (i: number) => r6(i * DT);
    const keyAt = (i: number) => r6((tOf(i - 1) + tOf(i)) / 2);
    const secs = (a: number, b: number) => r6(tOf(b) - tOf(a));

    /**
     * The arm drifts onto the key skeleton at 1°/frame — within 25° from frame 12
     * (24.5° off), still slow there — then swings the last 23° in: the central
     * difference is 4.75°/frame on 13, 11.75 on 14, 7.5 on 15. It holds the key
     * pose to frame 30 and steps off to 100° on 31 (25°/frame on 30 and 31).
     */
    const DRIFT = at24((i) => (i <= 13 ? 113.5 + i : i === 14 ? 135 : i <= 30 ? 150 : 100));

    test('the pose reaches the key skeleton on a slow frame: the on-key moves to the speed peak 2 frames later, read back by rig-c\'s poser; the default (first) keeps it', () => {
      const c = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(DRIFT) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report, '--switch-at', 'peak']);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(movesOf(report)).toEqual([{
        set: 'up',
        frames: [14, 30],
        moved: {
          on: { frame: [12, 14], frames: 2, seconds: secs(12, 14), window: [9, 15], speed: { old: 1, new: 11.75 } },
          // A tie on 30 and 31 (the step): the nearest, where it was.
          off: { frame: [31, 31], frames: 0, seconds: 0, window: [28, 34], speed: { old: 25, new: 25 } },
        },
      }]);
      expect(linesOf(r, 'SWITCH')[0]).toEndWith('; moved on frame 12 → 14 (+2 frames, +0.083s; 1.0°/frame → 11.8°/frame; window frames 9–15), off frame 31 stays (25.0°/frame; window frames 28–34)');
      // Keyed half a frame before the frame it now shows on.
      expect(slotTracks(c.out)[0]).toEqual({ slot: 'sleeve_r0', property: 'attachment', keys: [{ t: keyAt(14), v: 'seg_up' }, { t: keyAt(31), v: 'seg' }] });
      expect(shows(c.build, 'sleeve_r0', N, DT)).toEqual(each((i) => (i >= 14 && i <= 30 ? 'seg_up' : 'seg'), N));
      expect(misses(c.build, DRIFT)).toEqual([]);

      const first = join(c.dir, 'first.json');
      // The default keeps it.
      const f = retarget(c, ['--report', first]);
      expect(f.status).toBe(0);
      expect(reportOf(first).options.switchAt).toBe('first');
      expect(movesOf(first)).toEqual([{
        set: 'up',
        frames: [12, 30],
        moved: {
          on: { frame: [12, 12], frames: 0, seconds: 0, window: [9, 15], speed: { old: 1, new: 1 } },
          off: { frame: [31, 31], frames: 0, seconds: 0, window: [28, 34], speed: { old: 25, new: 25 } },
        },
      }]);
      expect(shows(c.build, 'sleeve_r0', N, DT)).toEqual(each((i) => (i >= 12 && i <= 30 ? 'seg_up' : 'seg'), N));
    }, SLOW);

    test('a window clipped by the minimum span: a span of exactly --switch-min cannot shrink to reach its peak; control: the same approach in a longer span moves', () => {
      // Within 25° from frame 10 at 1°/frame; the swing in peaks on 12 (11.75°/frame); the span ends where the arm steps off.
      const approach = (leave: number) => at24((i) => (i <= 11 ? 115.5 + i : i === 12 ? 140 : i < leave ? 150 : 100));
      const short = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(approach(16)) });
      const report = join(short.dir, 'report.json');
      expect(retarget(short, ['--report', report, '--switch-at', 'peak']).status).toBe(0);
      // Frames 10–15 are 0.25 s: the on-key may only move earlier (frames 7–10, all 1°/frame), the off-key only later.
      expect(movesOf(report)).toEqual([{
        set: 'up',
        frames: [10, 15],
        moved: {
          on: { frame: [10, 10], frames: 0, seconds: 0, window: [7, 10], speed: { old: 1, new: 1 } },
          off: { frame: [16, 16], frames: 0, seconds: 0, window: [16, 19], speed: { old: 25, new: 25 } },
        },
      }]);
      const long = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(approach(20)) });
      const report2 = join(long.dir, 'report.json');
      expect(retarget(long, ['--report', report2, '--switch-at', 'peak']).status).toBe(0);
      expect(movesOf(report2)[0]!.frames).toEqual([12, 19]);
      expect(movesOf(report2)[0]!.moved.on).toEqual({ frame: [10, 12], frames: 2, seconds: secs(10, 12), window: [7, 13], speed: { old: 1, new: 11.75 } });
    }, SLOW);

    test('set → set: the boundary between two sets moves once, one key per slot, no frame of base art between them', () => {
      // "up" (150°) eases toward "near" (110°): nearer "near" from frame 20 (129.5°), then the last 18° fast — 8°/frame on 22.
      const near = (o: Record<string, unknown> = {}) => out({ name: 'near', pose: keySkeleton(110, 130), ...o });
      const RU: Record<number, number> = { 16: 145, 17: 140, 18: 135, 19: 131, 20: 129.5, 21: 128, 22: 120, 23: 112 };
      const m = at24((i) => (i <= 15 ? 150 : RU[i] ?? 110));
      const c = setup({ rig: ALT_RIG, map: altMap(up(), near()), pose: poseDoc(m) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report, '--switch-at', 'peak']);
      expect(r.status).toBe(0);
      const mv = movesOf(report);
      expect(mv.map((s) => `${s.set} ${s.frames.join('–')}`)).toEqual(['up 0–21', 'near 22–47']);
      const boundary: MoveOut = { frame: [20, 22], frames: 2, seconds: secs(20, 22), window: [17, 23], speed: { old: 1.5, new: 8 } };
      expect(mv[0]!.moved).toEqual({ on: null, off: boundary });
      expect(mv[1]!.moved).toEqual({ on: boundary, off: null });
      expect(slotTracks(c.out)[0]).toEqual({ slot: 'sleeve_r0', property: 'attachment', keys: [{ t: 0, v: 'seg_up' }, { t: keyAt(22), v: 'seg_out' }] });
      expect(shows(c.build, 'sleeve_r0', N, DT)).toEqual(each((i) => (i <= 21 ? 'seg_up' : 'seg_out'), N));
    }, SLOW);

    test('a tie goes to the frame nearest the original', () => {
      // Within 25° from frame 12 (125.5°); 6°/frame on 10 and on 13 both, the window's fastest: 13 is one frame away, 10 two.
      const RU: Record<number, number> = { 10: 118, 11: 124, 12: 125.5, 13: 126, 14: 137.5, 15: 136 };
      const m = at24((i) => (i <= 9 ? 112 : i <= 15 ? RU[i]! : i <= 30 ? 137.5 : 100));
      const c = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(m) });
      const report = join(c.dir, 'report.json');
      expect(retarget(c, ['--report', report, '--switch-at', 'peak']).status).toBe(0);
      expect(movesOf(report)[0]!.moved.on).toEqual({ frame: [12, 13], frames: 1, seconds: secs(12, 13), window: [9, 15], speed: { old: 1, new: 6 } });
    }, SLOW);

    test('the bound: the window\'s peak would newly show the set 55° from its key skeleton (over 2 × 25°), so it is passed over for a slower frame that is within it', () => {
      // Within 25° from frame 12 (125.5°). Frame 10 is the window's fastest (25°/frame) but 55° off; frame 11 (40° off) is 15.25°/frame.
      const RU: Record<number, number> = { 10: 95, 11: 110, 12: 125.5, 13: 126.5, 14: 127.5, 15: 128.5 };
      const m = at24((i) => (i <= 9 ? 60 : i <= 15 ? RU[i]! : i <= 30 ? 150 : 60));
      const c = setup({ rig: ALT_RIG, map: altMap(up()), pose: poseDoc(m) });
      const report = join(c.dir, 'report.json');
      expect(retarget(c, ['--report', report, '--switch-at', 'peak']).status).toBe(0);
      const mv = movesOf(report)[0]!;
      expect(mv.frames).toEqual([11, 30]);
      expect(mv.moved.on).toEqual({ frame: [12, 11], frames: -1, seconds: secs(12, 11), window: [9, 15], speed: { old: 8.25, new: 15.25 } });
      expect(reportOf(report).switches[0]!.distance).toEqual({ max: 40, median: expect.any(Number) });
      // Control: under a tolerance of 30° (bound 60°) frame 10 qualifies and the boundary goes to the peak.
      const r2 = join(c.dir, 'report2.json');
      expect(retarget(c, ['--report', r2, '--switch-at', 'peak', '--switch-tolerance', '30']).status).toBe(0);
      expect(movesOf(r2)[0]!.moved.on!.frame).toEqual([12, 10]);
    }, SLOW);

    test('--switch-at takes peak or first, nothing else', () => {
      const c = setup({ rig: ALT_RIG, map: altMap(up()) });
      const r = retarget(c, ['--switch-at', 'last']);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('--switch-at is "last"; it must be peak or first');
    });
  });

  /** One planted map per case; the control is the first test above. */
  const withChain = (name: string, extra: Record<string, unknown>) => ({ ...altMap(up()), chains: baseChains().map((ch) => (ch.name === name ? { ...ch, ...extra } : ch)) });
  const altCases: Array<{ code: string; map: () => Record<string, unknown>; resolves: boolean; want: string }> = [
    { code: 'MAP_ALT_SLOT', map: () => altMap(up({ slots: { sleeve_r9: 'seg_up' } })), resolves: true, want: 'MAP_ALT_SLOT: set "up" — slot "sleeve_r9" is not in the rig; its slots are sleeve_r0, sleeve_r1, sleeve_l0, sleeve_l1, leg_r0, leg_r1, leg_l0, leg_l1, cap_r' },
    { code: 'MAP_ALT_ATTACHMENT', map: () => altMap(up({ slots: { sleeve_r0: 'seg_down', cap_r: 'cap_up' } })), resolves: true, want: 'MAP_ALT_ATTACHMENT: set "up" — slot "sleeve_r0" has no attachment "seg_down" under any skin; it has seg, seg_up, seg_out' },
    { code: 'MAP_ALT_HIDES', map: () => altMap(up({ hides: ['sleeve_r1', 'cuff_r'] })), resolves: true, want: 'MAP_ALT_HIDES: set "up" hides slot "cuff_r", which is not in the rig; its slots are sleeve_r0, sleeve_r1, sleeve_l0, sleeve_l1, leg_r0, leg_r1, leg_l0, leg_l1, cap_r' },
    { code: 'MAP_ALT_HIDES', map: () => altMap(up({ hides: ['sleeve_r0'] })), resolves: false, want: 'MAP_ALT_HIDES: set "up" hides slot "sleeve_r0", which "slots" shows "seg_up" in; a slot of a set either shows or hides' },
    { code: 'MAP_ALT_CHAIN', map: () => altMap(up({ chains: ['arm_x'] })), resolves: false, want: 'MAP_ALT_CHAIN: set "up" names chain "arm_x", which the map does not have; its chains are trunk, arm_r, arm_l, leg_r, leg_l' },
    { code: 'MAP_ALT_JOINT', map: () => altMap(up({ pose: { r_shoulder: [0, 0], r_elbow: [10, 0] } })), resolves: false, want: 'MAP_ALT_JOINT: set "up" "pose" has no "r_wrist"; chain "arm_r" uses r_shoulder, r_elbow, r_wrist, and every one of them must be in the key skeleton' },
    { code: 'MAP_ALT_DRAWN', map: () => altMap(up({ drawn: { sleeve_l0: 10 } })), resolves: false, want: 'MAP_ALT_DRAWN: set "up" "drawn" names bone "sleeve_l0", which is not a bone of its chains (arm_r: sleeve_r0, sleeve_r1)' },
    { code: 'MAP_ALT_OFFSET', map: () => altMap(up({ offsets: { leg_r0: [1, 1] } })), resolves: false, want: 'MAP_ALT_OFFSET: set "up" "offsets" names bone "leg_r0", which is not a bone of its chains (arm_r: sleeve_r0, sleeve_r1)' },
    { code: 'MAP_ALT_OFFSET', map: () => altMap(up({ offsets: { hip: [1, 1] } })), resolves: false, want: 'MAP_ALT_OFFSET: set "up" "offsets" names bone "hip", which "translate" already keys; a bone carries one translate track' },
    { code: 'MAP_RANGE', map: () => withChain('arm_r', { range: { sleeve_l0: [-10, 10] } }), resolves: false, want: 'MAP_RANGE: chain "arm_r" "range" names bone "sleeve_l0", which is not a bone of the chain; its bones are sleeve_r0, sleeve_r1' },
    { code: 'MAP_RANGE', map: () => withChain('arm_r', { range: { sleeve_r0: [10, -10] } }), resolves: false, want: 'MAP_RANGE: chain "arm_r" "range" bone "sleeve_r0" is [10,-10]; it must be [min, max], two finite numbers of degrees with min ≤ max' },
  ];
  altCases.forEach((ac, k) => {
    test(`map: ${ac.code} (${k + 1} of ${altCases.length}) — ${ac.resolves ? 'against the built rig' : 'as read'}`, () => {
      const c = setup({ rig: ALT_RIG, map: ac.map() });
      const r = retarget(c);
      expect(r.status).toBe(1);
      const f = fails(r);
      if (ac.resolves) expect(f).toEqual([`FAIL  MAP_RESOLVES: ${c.map} does not resolve against the rig`, `FAIL  ${ac.want}`]);
      else expect(f).toEqual([`FAIL  ${ac.want}`]);
      expect(existsSync(c.out)).toBe(false);
    }, SLOW);
  });

  describe('range: a rotate key past its range is clamped outside a set\'s span, and listed', () => {
    /** The chest still at 90°, so the right upper arm's key is its turn from rest (−100°): 10° everywhere, 50° on frames 4–7. */
    const lifted = (i: number) => i >= 4 && i <= 7;
    const RANGED: Motion = { ...BASE, trunk: () => 90, ru: (i) => -100 + (lifted(i) ? 50 : 10), rf: (i) => -100 + (lifted(i) ? 50 : 10) + 25 };
    const rangedMap = (limits: [number, number], ...sets: Array<Record<string, unknown>>) => ({ ...altMap(...sets), chains: baseChains().map((ch) => (ch.name === 'arm_r' ? { ...ch, range: { sleeve_r0: limits } } : ch)) });
    /** A set painted at the lifted arm (its key skeleton is frames 4–7's pose). */
    const lift = (o: Record<string, unknown> = {}) => ({ name: 'lift', slots: { sleeve_r0: 'seg_up' }, chains: ['arm_r'], pose: keySkeleton(-50, -25), ...o });

    test('frames 4–7 clamped at +30: the upper arm stops there, the forearm still lands on its pose angle, RANGE listed', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-30, 30]), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'RANGE')).toEqual([
        'RANGE  chain "arm_r" bone "sleeve_r0" frames 4–7 (t=0.500–0.875s): 0.500s the pose asks its rotate key past its range [-30, 30] (+50.0°, up to 20.0° past); clamped at the limit — demand for an alternate',
      ]);
      // Landing is measured against the clamped targets, and holds.
      expect(linesOf(r, 'LAND')).toHaveLength(10);
      // Read back by rig-c: the upper arm at −100 + 30 on the clamped frames, every other bone (the forearm below it too) on the pose.
      expect(misses(c.build, RANGED, (b, i) => (b === 'sleeve_r0' && lifted(i) ? -70 : angleOf(RANGED, b, i)))).toEqual([]);
      expect(misses(c.build, RANGED).every((m) => m.startsWith('sleeve_r0 '))).toBe(true);
      expect(legacyReportRows(reportOf(report).range, ['times', 'spanSeconds'])).toEqual([{ chain: 'arm_r', bone: 'sleeve_r0', frames: [4, 7], seconds: 0.5, maxOverflow: 20, key: 50, limits: [-30, 30] }]);
    }, SLOW);

    test('control: without a range the same pose is keyed as given, and nothing is listed', () => {
      const c = setup({ rig: ALT_RIG, map: altMap(), pose: poseDoc(RANGED) });
      const r = retarget(c);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'RANGE')).toEqual([]);
      expect(misses(c.build, RANGED)).toEqual([]);
    }, SLOW);

    test('inside a span of a set depicting the chain nothing is clamped; at the drawn angle the bone is posed exactly there (criterion 3)', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-30, 30], lift({ drawn: { sleeve_r0: -50, sleeve_r1: -25 } })), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH')).toEqual([
        'SWITCH set "lift" — shows "sleeve_r0" = "seg_up"; chains arm_r; frames 4–7 (t=0.500s until 1.000s) — distance max 0.0°, median 0.0°; art turn "sleeve_r0" max 0.0°, median 0.0°; "sleeve_r1" max 0.0°, median 0.0°; moved on frame 4 stays (20.0°/frame; window frames 3–5), off frame 8 stays (20.0°/frame; window frames 7–9)',
      ]);
      expect(linesOf(r, 'RANGE')).toEqual([]);
      expect(linesOf(r, 'ART-RANGE')).toEqual([]);
      expect(misses(c.build, RANGED)).toEqual([]);
      // The reference equals `drawn` on the switched frames: rig-c's poser puts each bone at its drawn world angle.
      const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: BASE.n - 1 }, () => BASE.dt));
      for (let i = 4; i <= 7; i++) {
        const b = byName(poses[i]!.bones);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r0') - -50))).toBeLessThanOrEqual(ANGLE_TOL);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r1') - -25))).toBeLessThanOrEqual(ANGLE_TOL);
      }
      const rep = reportOf(report);
      expect(rep.switches[0]!.artTurn).toEqual({ sleeve_r0: { max: 0, median: 0 }, sleeve_r1: { max: 0, median: 0 } });
      expect(rep.range).toEqual([]);
    }, SLOW);

    // Changed by #355: a key 30° from its drawing (past --switch-tolerance) chose a drawing for a pose it is not of, so it is
    // now refused; the ART-RANGE reading is held on a drawing 20° from its key, within the tolerance.
    test('ART-RANGE: inside the span the reference sits 20° off drawn, range ±10 — 10° past it, listed, and the bone not clamped; a drawing 30° off is refused (#355)', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -70 } })), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'ART-RANGE')).toEqual([
        'ART-RANGE set "lift" chain "arm_r" bone "sleeve_r0" turned +20.0° from drawn (range [-10, 10]) frames 4–7 (t=0.500–0.875s): 0.500s, up to 10.0° past it; the bone follows the pose — demand for another drawing of the set',
      ]);
      // Outside the span the key is 10°, at the limit: nothing clamped there either.
      expect(linesOf(r, 'RANGE')).toEqual([]);
      expect(misses(c.build, RANGED)).toEqual([]);
      const rep = reportOf(report);
      expect(legacyReportRows(rep.artRange, ['times', 'spanSeconds'])).toEqual([{ set: 'lift', chain: 'arm_r', bone: 'sleeve_r0', frames: [4, 7], seconds: 0.5, maxOverflow: 10, turn: 20, limits: [-10, 10], clamped: false }]);
      expect(rep.switches[0]!.artTurn).toEqual({ sleeve_r0: { max: 20, median: 20 } });
      // The old fixture: drawn −80°, its key −50°, 30° apart — refused by name, nothing written.
      const off = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -80 } })), pose: poseDoc(RANGED) });
      const refused = retarget(off);
      expect(refused.status).toBe(1);
      expect(fails(refused)).toEqual([
        'FAIL  SET_KEY_DRAWN: set "lift" bone "sleeve_r0": its key skeleton r_shoulder → r_elbow points at −50.00° and its "drawn" angle is −80.00°, 30.00° apart, more than --switch-tolerance 25°; the set is chosen by its key and shown at its drawn angle, so it would show this drawing turned that far from its pose — make the key skeleton the drawing\'s, or correct "drawn"',
      ]);
      expect(existsSync(off.out)).toBe(false);
    }, SLOW);

    test('the set\'s turn holds the art: drawn −80°, turn ±10, reference 30° past drawn — clamped at drawn +10°, listed, and the forearm keeps its own angle', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -80 }, turn: { sleeve_r0: [-10, 10] } })), pose: poseDoc(RANGED) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'ART-RANGE')).toEqual([
        'ART-RANGE set "lift" chain "arm_r" bone "sleeve_r0" turned +30.0° from drawn (range [-10, 10]) frames 4–7 (t=0.500–0.875s): 0.500s, up to 20.0° past it; held at the limit — demand for another drawing of the set',
      ]);
      expect(reportOf(report).artRange[0]!.clamped).toBe(true);
      const poses = poseRawAnimation(loadBuild(c.build), 'dance', Array.from({ length: BASE.n - 1 }, () => BASE.dt));
      for (let i = 4; i <= 7; i++) {
        const b = byName(poses[i]!.bones);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r0') - -70))).toBeLessThanOrEqual(ANGLE_TOL);
        expect(Math.abs(wrap(worldAngle(b, 'sleeve_r1') - angleOf(RANGED, 'sleeve_r1', i)))).toBeLessThanOrEqual(ANGLE_TOL);
      }
      // Every frame and half-frame: the pose's own angles, the upper arm held at drawn +10° on the span.
      expect(misses(c.build, RANGED, (b, i) => (b === 'sleeve_r0' && i >= 4 && i <= 7 ? -70 : angleOf(RANGED, b, i)))).toEqual([]);
    }, SLOW);

    test('MAP_ALT_TURN: a turn on a bone the set has no drawn angle for is refused by name', () => {
      const c = setup({ rig: ALT_RIG, map: rangedMap([-10, 10], lift({ drawn: { sleeve_r0: -80 }, turn: { sleeve_r1: [-10, 10] } })), pose: poseDoc(RANGED) });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r).some((l) => l.includes('MAP_ALT_TURN') && l.includes('"sleeve_r1"'))).toBe(true);
    }, SLOW);
  });

  describe('TURN: a line across the body short or reversed for ≥ 0.15 s', () => {
    /** 30 fps, so 6 frames are 0.2 s and 2 are 0.067 s. */
    const T: Motion = { ...BASE, dt: 1 / 30 };
    /** The hips moved to `r` and `l` about their midpoint on `len` frames from `from`, each leg moved with its hip (every segment the map aims keeps its angle). */
    const hips = (from: number, len: number, r: Pt, l: Pt): Record<string, unknown> => poseDoc(T, (i, j) => {
      if (i < from || i >= from + len) return;
      const rh = j.r_hip!.at as Pt;
      const lh = j.l_hip!.at as Pt;
      const mid: Pt = [(rh[0] + lh[0]) / 2, (rh[1] + lh[1]) / 2];
      const move = (names: string[], from: Pt, to: Pt) => {
        for (const nm of names) {
          const a = j[nm]!.at as Pt;
          j[nm] = { state: 'observed', at: [a[0] + to[0] - from[0], a[1] + to[1] - from[1]], score: 0.9 };
        }
      };
      move(['r_knee', 'r_ankle', 'r_hip'], rh, add(mid, r));
      move(['l_knee', 'l_ankle', 'l_hip'], lh, add(mid, l));
    });

    test('the hip line at 0.3 of its length for 6 frames: TURN, and no key moves', () => {
      const c = setup({ pose: hips(5, 6, [-4.5, 0], [4.5, 0]) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([
        'TURN   line "hip" (r_hip → l_hip) frames 5–10 (t=0.167–0.333s): 0.200s picture length down to 0.30 of its median, under 0.5, ≥ 0.15s — the body or head turned, a pose the rig cannot draw',
      ]);
      expect(legacyReportRows(reportOf(report).turns, ['times', 'spanSeconds', 'bones'])).toEqual([{ line: 'hip', joints: ['r_hip', 'l_hip'], frames: [5, 10], seconds: 0.2, minFraction: expect.closeTo(0.3, 9), reversed: false }]);
      expect(misses(c.build, T)).toEqual([]);
    }, SLOW);

    test('control: 2 frames (0.067 s) is no TURN', () => {
      const c = setup({ pose: hips(7, 2, [-4.5, 0], [4.5, 0]) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([]);
      expect(reportOf(report).turns).toEqual([]);
    }, SLOW);

    test('the hips swapped for 6 frames (full length, pointing the other way): TURN, reversed', () => {
      const c = setup({ pose: hips(5, 6, [15, 0], [-15, 0]) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([
        'TURN   line "hip" (r_hip → l_hip) frames 5–10 (t=0.167–0.333s): 0.200s reversed (pointing more than 90° from r_hip → l_hip\'s own way), picture length down to 1.00 of its median, ≥ 0.15s — the body or head turned, a pose the rig cannot draw',
      ]);
      expect(legacyReportRows(reportOf(report).turns, ['times', 'spanSeconds', 'bones'])).toEqual([{ line: 'hip', joints: ['r_hip', 'l_hip'], frames: [5, 10], seconds: 0.2, minFraction: expect.closeTo(1, 9), reversed: true }]);
    }, SLOW);

    test('a line the map does not use is read too: the eye line at 0.3 for 6 frames', () => {
      const pose = poseDoc(T, (i, j) => {
        if (i < 5 || i > 10) return;
        const nose = j.nose!.at as Pt;
        j.r_eye = { state: 'observed', at: add(nose, [-1.8, -5]), score: 0.9 };
        j.l_eye = { state: 'observed', at: add(nose, [1.8, -5]), score: 0.9 };
      });
      const c = setup({ pose });
      const r = retarget(c);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'TURN')).toEqual([
        'TURN   line "eye" (r_eye → l_eye) frames 5–10 (t=0.167–0.333s): 0.200s picture length down to 0.30 of its median, under 0.5, ≥ 0.15s — the body or head turned, a pose the rig cannot draw',
      ]);
    }, SLOW);
  });

  describe('uncovered folds', () => {
    /** The right forearm folded back on frames 6–9, as in the fold test above. */
    const HARD: Motion = { ...BASE, rf: (i) => (i >= 6 && i <= 9 ? BASE.ru(i) + 170 : BASE.rf(i)) };
    /** A key skeleton within 10° of frames 6 and 7 only (frame 8 is 12° off, 9 is 20°). */
    const folded = keySkeleton(172, 342);
    const MESH_RIG: RigOpts = { mesh: true, extra: { ...ALT_RIG.extra, arm_mesh: { arm_mesh_up: { image: 'seg.png', x: 30, y: 0, rotation: 90 } } }, extraSlots: ALT_RIG.extraSlots };
    const foldTimes = (r: Ran): number[] => {
      const l = linesOf(r, 'FOLD').find((x) => x.includes('"arm_mesh"'));
      return l === undefined ? [] : l.split('t=')[1]!.split(', ').flatMap((s) => {
        const [a, b] = s.split('–').map(Number);
        const ts: number[] = [];
        for (let t = a!; t <= (b ?? a!) + 1e-9; t += 0.125) ts.push(Math.round(t * 1000) / 1000);
        return ts;
      });
    };

    test('control: with no switch the mesh folds on frames 6–9, and every fold is uncovered', () => {
      const c = setup({ rig: MESH_RIG, pose: poseDoc(HARD) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report]);
      expect(r.status).toBe(0);
      expect(foldTimes(r)).toEqual([0.75, 0.875, 1, 1.125]);
      expect(legacyReportRows(reportOf(report).uncovered, ['domain'])).toEqual([{ slot: 'arm_mesh', attachment: 'arm_mesh', chains: ['arm_r'], times: [0.75, 0.875, 1, 1.125] }]);
      // No map alternates, no UNCOVERED lines.
      expect(linesOf(r, 'UNCOVERED')).toEqual([]);
    }, SLOW);

    test('the folding mesh replaced on frames 6–7: rigc reads no fold there, and the folds on 8–9 are uncovered', () => {
      const set = { name: 'folded', slots: { arm_mesh: 'arm_mesh_up' }, chains: ['arm_r'], pose: folded };
      const c = setup({ rig: MESH_RIG, map: altMap(set), pose: poseDoc(HARD) });
      const report = join(c.dir, 'report.json');
      // Kept where the selection puts it (--switch-at first): what is read here is the coverage, not the timing.
      const r = retarget(c, ['--report', report, '--switch-tolerance', '10', '--switch-at', 'first']);
      expect(r.status).toBe(0);
      expect(linesOf(r, 'SWITCH')[0]).toContain('frames 6–7');
      expect(foldTimes(r)).toEqual([1, 1.125]);
      expect(legacyReportRows(reportOf(report).uncovered, ['domain'])).toEqual([{ slot: 'arm_mesh', attachment: 'arm_mesh', chains: ['arm_r'], times: [1, 1.125] }]);
      expect(linesOf(r, 'UNCOVERED')).toEqual(['UNCOVERED mesh "arm_mesh" (slot "arm_mesh"; chains arm_r) folds with no switch covering it on 2 frame(s): t=1.000–1.125']);
    }, SLOW);

    test('the folding mesh hidden by a set that shows another slot: no fold read on its span either', () => {
      const c = setup({ rig: MESH_RIG, map: altMap(up({ hides: ['arm_mesh'], pose: folded })), pose: poseDoc(HARD) });
      const report = join(c.dir, 'report.json');
      const r = retarget(c, ['--report', report, '--switch-tolerance', '10', '--switch-at', 'first']);
      expect(r.status).toBe(0);
      expect(slotTracks(c.out).map((t) => t.slot)).toEqual(['sleeve_r0', 'cap_r', 'arm_mesh']);
      expect(foldTimes(r)).toEqual([1, 1.125]);
      expect(legacyReportRows(reportOf(report).uncovered, ['domain'])).toEqual([{ slot: 'arm_mesh', attachment: 'arm_mesh', chains: ['arm_r'], times: [1, 1.125] }]);
    }, SLOW);
  });
});
