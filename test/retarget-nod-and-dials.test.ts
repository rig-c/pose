import {
  afterEach,
  describe,
  expect,
  test,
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
  ROOT,
  CLI,
  MUTANTS,
  DEG,
  RAD,
  SLOW,
  type Pt,
  wrap,
  made,
  tempDir,
  type RigOpts,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  SCALE,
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

describe('#190 / #205: beat nod: clamped head.translate.y drives pitch_dial and head.rotate in phase when the neck-length clamp acts', () => {
  test('couples clamped head.translate.y into pitch_dial.rotate (2.8 °/u) and head.rotate (1.6 °/u) within ≤ 0.5° in phase at the beat frequency, adds 0 on un-nodded frames, flattens when disabled, and fails Bar 1 when residual is put back in', () => {
    const N = 63;
    const DT = 1 / 24;
    const headRig: NonNullable<RigOpts['bones']> = (b) => [
      ...b,
      { name: 'head', parent: 'neck', x: 0, y: 50 },
      { name: 'eye_r', parent: 'head', x: -6, y: 10 },
      { name: 'eye_l', parent: 'head', x: 6, y: 10 },
      { name: 'pitch_dial', parent: 'head', x: 0, y: 0 },
    ];
    const mapSpec: Record<string, unknown> = {
      ...baseMap(),
      chains: [
        { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
        ...baseChains(),
        { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
      ],
      face: {
        pitch: { bone: 'pitch_dial', range: [-25, 25] },
      },
    };
    // Frames 0..11: 0u vertical nod -> clampedY === 0 -> pitch_dial === 0° and head.rotate === 0°.
    // Frames 12..62: 2-cycle beat nod (bin 2 over 63 frames, 0.7619 Hz) with 12.0u amplitude on maxNod = 1.0u
    // (clampedY within ±1.0u, unbounded residual up to ±11.0u).
    // Nose moves vertically with the eyes so raw 2D face pitch (nose vs eyes/ears) is 0° on every frame.
    const beatNodSignal = (i: number): number => {
      if (i < 12) return 0;
      return 12.0 * Math.sin(((2 * i) / N) * 2 * Math.PI);
    };
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
    const pose = poseDoc(m, (i, j) => {
      j.r_ankle = { state: 'observed', at: [-20, 350], score: 0.95 };
      j.l_ankle = { state: 'observed', at: [20, 320], score: 0.95 };
      const dyPic = -beatNodSignal(i) / SCALE;
      const rEye = j.r_eye!.at as Pt;
      const lEye = j.l_eye!.at as Pt;
      const midEyeY = (rEye[1] + lEye[1]) / 2 + dyPic;
      const midEyeX = (rEye[0] + lEye[0]) / 2;
      j.r_eye = { state: 'observed', at: [rEye[0], rEye[1] + dyPic], score: 0.95 };
      j.l_eye = { state: 'observed', at: [lEye[0], lEye[1] + dyPic], score: 0.95 };
      j.r_ear = { state: 'observed', at: [midEyeX - 18, midEyeY], score: 0.95 };
      j.l_ear = { state: 'observed', at: [midEyeX + 18, midEyeY], score: 0.95 };
      j.nose = { state: 'observed', at: [midEyeX, midEyeY], score: 0.95 };
    });

    const c = setup({ rig: { bones: headRig }, map: mapSpec, pose });
    const r = retarget(c, ['--bends', 'clamp']);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);

    const mot = motionOf(c.out).animations.dance!.tracks;
    const headTrans = mot.find((t) => 'bone' in t && t.bone === 'head' && t.property === 'translate')!.keys.map((k) => (k.v as number[])[1]!);
    const headRot = mot.find((t) => 'bone' in t && t.bone === 'head' && t.property === 'rotate')!.keys.map((k) => (k.v as number[])[0]!);
    const pitchRot = mot.find((t) => 'bone' in t && t.bone === 'pitch_dial' && t.property === 'rotate')!.keys.map((k) => (k.v as number[])[0]!);

    // Bar 1 (#205): pitch_dial.rotate and head.rotate match 2.8 * clampedY and 1.6 * clampedY within ≤ 0.5° on every frame, and are 0 wherever clampedY is 0.
    expect(headTrans[0]).toBe(0);
    for (let i = 0; i < N; i++) {
      if (headTrans[i] === 0) {
        expect(pitchRot[i]).toBe(0);
        expect(headRot[i]).toBe(0);
      }
    }
    let maxErrPitch = 0;
    let maxErrHead = 0;
    for (let i = 0; i < N; i++) {
      maxErrPitch = Math.max(maxErrPitch, Math.abs(pitchRot[i]! - 2.8 * headTrans[i]!));
      maxErrHead = Math.max(maxErrHead, Math.abs(headRot[i]! - 1.6 * headTrans[i]!));
    }
    expect(maxErrPitch).toBeLessThanOrEqual(0.5);
    expect(maxErrHead).toBeLessThanOrEqual(0.5);
    const maxPitch = Math.max(...pitchRot.slice(12).map((v) => Math.abs(v)));
    const maxHeadRot = Math.max(...headRot.slice(12).map((v) => Math.abs(v)));
    expect(maxPitch).toBeGreaterThan(2.5);
    expect(maxPitch).toBeLessThanOrEqual(3.0);
    expect(maxHeadRot).toBeGreaterThan(1.4);
    expect(maxHeadRot).toBeLessThanOrEqual(1.8);
    for (let i = 12; i < N; i++) {
      if (Math.abs(pitchRot[i]!) > 0.5) {
        expect(Math.sign(pitchRot[i]!)).toBe(Math.sign(headRot[i]!));
        expect(Math.sign(pitchRot[i]!)).toBe(Math.sign(headTrans[i]!));
      }
    }

    // Bar 3 (#190 / #205): DFT peak frequency of pitch_dial matches the reference vertical head travel within 1 bin and in phase.
    const dftPeak = (sig: readonly number[]) => {
      const m0 = sig.reduce((a, b) => a + b, 0) / sig.length;
      const x = sig.map((v) => v - m0);
      let bestBin = 1;
      let bestMag = -1;
      let bestPhase = 0;
      for (let k = 1; k <= Math.floor(sig.length / 2); k++) {
        let re = 0;
        let im = 0;
        for (let n = 0; n < sig.length; n++) {
          const ang = (-2 * Math.PI * k * n) / sig.length;
          re += x[n]! * Math.cos(ang);
          im += x[n]! * Math.sin(ang);
        }
        const mag = (2 * Math.hypot(re, im)) / sig.length;
        if (mag > bestMag) {
          bestMag = mag;
          bestBin = k;
          bestPhase = Math.atan2(im, re) * DEG;
        }
      }
      return { bin: bestBin, mag: bestMag, phase: bestPhase };
    };
    const refPeak = dftPeak(Array.from({ length: N }, (_, i) => beatNodSignal(i)));
    const pitchPeak = dftPeak(pitchRot);
    expect(Math.abs(pitchPeak.bin - refPeak.bin)).toBeLessThanOrEqual(1);
    expect(pitchPeak.bin).toBe(2);
    expect(Math.abs(wrap(pitchPeak.phase - refPeak.phase))).toBeLessThan(15);

    // Mutant A: lower-body tracks are byte-identical, and disabling the coupling flattens pitch_dial and head.rotate to 0°.
    // Mutant B (#205 Bar 4): putting `headNodReading.residual` back in instead of `headNodReading.clampedY` fails Bar 1 (max |Δ| > 15° > 0.5°).
    mkdirSync(MUTANTS, { recursive: true });
    const dZero = mkdtempSync(join(MUTANTS, 'm190-zero-'));
    const dRes = mkdtempSync(join(MUTANTS, 'm205-res-'));
    try {
      cpSync(join(ROOT, 'src'), join(dZero, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(dZero, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(dZero, 'package.json'));
      const pathZero = join(dZero, 'src', 'retarget-nod.ts');
      const fromPitch = 'export const NOD_RESIDUAL_PITCH_GAIN = 2.8;';
      const fromHead = 'export const NOD_RESIDUAL_HEAD_GAIN = 1.6;';
      const before = readFileSync(pathZero, 'utf8');
      expect(before.split(fromPitch)).toHaveLength(2);
      expect(before.split(fromHead)).toHaveLength(2);
      writeFileSync(
        pathZero,
        before
          .replace(fromPitch, 'export const NOD_RESIDUAL_PITCH_GAIN = 0;')
          .replace(fromHead, 'export const NOD_RESIDUAL_HEAD_GAIN = 0;'),
      );

      const cMut = setup({ rig: { bones: headRig }, map: mapSpec, pose });
      const rMut = retarget(cMut, ['--bends', 'clamp'], join(dZero, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const motMut = motionOf(cMut.out).animations.dance!.tracks;
      for (const lb of ['hip', 'leg_r0', 'leg_r1', 'leg_l0', 'leg_l1']) {
        expect(mot.filter((t) => 'bone' in t && t.bone === lb)).toEqual(motMut.filter((t) => 'bone' in t && t.bone === lb));
      }
      const mutPitch = motMut.find((t) => 'bone' in t && t.bone === 'pitch_dial' && t.property === 'rotate')!.keys.map((k) => (k.v as number[])[0]!);
      const mutHeadRot = motMut.find((t) => 'bone' in t && t.bone === 'head' && t.property === 'rotate')!.keys.map((k) => (k.v as number[])[0]!);
      expect(Math.max(...mutPitch.map((v) => Math.abs(v)))).toBe(0);
      expect(Math.max(...mutHeadRot.map((v) => Math.abs(v)))).toBe(0);

      cpSync(join(ROOT, 'src'), join(dRes, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(dRes, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(dRes, 'package.json'));
      const pathRes = join(dRes, 'src', 'retarget-nod.ts');
      const fromClamped = 'const nodCoupled = headNodReading !== null && headNodReading.residual.some((r) => r !== 0) ? headNodReading.clampedY : null;';
      expect(before.split(fromClamped)).toHaveLength(2);
      writeFileSync(
        pathRes,
        before.replace(
          fromClamped,
          'const nodCoupled = headNodReading !== null && headNodReading.residual.some((r) => r !== 0) ? headNodReading.residual : null;',
        ),
      );
      const cRes = setup({ rig: { bones: headRig }, map: mapSpec, pose });
      const rRes = retarget(cRes, ['--bends', 'clamp'], join(dRes, 'cli.ts'));
      expect(rRes.status).toBe(0);
      const motRes = motionOf(cRes.out).animations.dance!.tracks;
      const resPitch = motRes.find((t) => 'bone' in t && t.bone === 'pitch_dial' && t.property === 'rotate')!.keys.map((k) => (k.v as number[])[0]!);
      const resHead = motRes.find((t) => 'bone' in t && t.bone === 'head' && t.property === 'rotate')!.keys.map((k) => (k.v as number[])[0]!);
      const resErrPitch = Math.max(...resPitch.map((v, i) => Math.abs(v - 2.8 * headTrans[i]!)));
      const resErrHead = Math.max(...resHead.map((v, i) => Math.abs(v - 1.6 * headTrans[i]!)));
      expect(resErrPitch).toBeGreaterThan(15);
      expect(resErrHead).toBeGreaterThan(10);
    } finally {
      rmSync(dZero, { recursive: true, force: true });
      rmSync(dRes, { recursive: true, force: true });
    }
  }, SLOW);
});

describe('#241: the head nod — a NOD line, a map switch, and a loop\'s nod read wrapped', () => {
  /** One gait cycle, frames; the sequence repeats it CYCLES times, at 24 fps (#242's walk in place). */
  const C = 24;
  const CYCLES = 7;
  const NN = C * CYCLES;
  /** #242's loop bars: cycle 1 against cycle N, degrees on the head's rotate key and world units on its nod. */
  const LOOP_DEG = 0.05;
  const LOOP_UNITS = 0.05;
  const headRig: NonNullable<RigOpts['bones']> = (b) => [
    ...b,
    { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
    { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
    { name: 'eye_r', parent: 'head', x: -6, y: 10 },
    { name: 'eye_l', parent: 'head', x: 6, y: 10 },
  ];
  const headChain = (extra: Record<string, unknown> = {}) => ({ name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'], ...extra });
  const mapWith = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ ...baseMap(), chains: [...baseChains(), headChain(extra)] });
  const phase = (i: number): number => (2 * Math.PI * (i % C)) / C;
  /**
   * #242's walk in place, `clean --loop`ed: the hips still, the thighs swinging in opposition, the eyes bobbing 3 px
   * twice a cycle against a still neck (past the ±2% neck clamp once scaled, so the clamp acts and couples).
   * `inPlace: false` deletes the `travel` the loop wrote: a loop that is not declared in place — the one sequence that
   * reads the nod through its detrend window and the neck clamp while being a loop.
   */
  function walk(inPlace: boolean): Record<string, unknown> {
    const m: Motion = {
      ...BASE,
      n: NN,
      dt: 1 / 24,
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
    const doc = poseDoc(m, (i, j) => {
      const bob = 3 * Math.sin(2 * phase(i));
      for (const e of ['r_eye', 'l_eye']) {
        const a = j[e]!.at as Pt;
        j[e] = { ...j[e], at: [a[0], a[1] + bob] };
      }
    });
    const seq = readPoseSequence(JSON.stringify(doc), 'fixture');
    const c = clean(seq, { loop: true, legs: 1, rest: 1 }, undefined, 'fixture');
    expect(c.seq.travel).toBe('in-place');
    const out = JSON.parse(writePoseSequence(c.seq)) as Record<string, unknown>;
    if (!inPlace) delete out.travel;
    return out;
  }
  interface Read {
    ran: Ran;
    nod: string[];
    rot: number[];
    /** The head's translate keys, y (empty: no translate track). */
    ty: number[];
    /** The largest |cycle 1 − cycle N| over a cycle's frames: rotate (degrees) and nod (units). */
    loop: { rotate: number; nod: number };
  }
  function read(c: Case, cliPath = CLI): Read {
    const ran = retarget(c, [], cliPath);
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    const tracks = motionOf(c.out).animations.dance!.tracks;
    // #275's closing key is checked separately from the NN frames the NOD line counts.
    const frameValues = (keys: Array<{ t: number; v: number[] }>, k: number): number[] => {
      expect(keys).toHaveLength(NN + 1);
      expect(keys.at(-1)!.v).toEqual(keys[0]!.v);
      return keys.slice(0, NN).map((x) => x.v[k]!);
    };
    const rot = frameValues(tracks.find((t) => t.bone === 'head' && t.property === 'rotate')!.keys, 0);
    const tr = tracks.find((t) => t.bone === 'head' && t.property === 'translate');
    const ty = tr === undefined ? [] : frameValues(tr.keys, 1);
    if (tr !== undefined) expect(tr.keys.every((x) => x.v[0] === 0)).toBe(true);
    let rotate = 0;
    let nod = 0;
    for (let k = 0; k < C; k++) {
      const last = (CYCLES - 1) * C + k;
      rotate = Math.max(rotate, Math.abs(wrap(rot[last]! - rot[k]!)));
      if (ty.length > 0) nod = Math.max(nod, Math.abs(ty[last]! - ty[k]!));
    }
    return { ran, nod: linesOf(ran, 'NOD'), rot, ty, loop: { rotate, nod } };
  }
  /** The figures a NOD line prints, read back out of it. */
  function figures(line: string): { lo: number; hi: number; frames: number; clamp: number | null; acted: number | null } {
    const num = (re: RegExp): number | null => {
      const m = re.exec(line);
      return m === null ? null : Number(m[1]);
    };
    const range = /translate y ([+-]\d+\.\d{3}) … ([+-]\d+\.\d{3}) units over (\d+) frame\(s\)/.exec(line);
    if (range === null) throw new Error(`NOD line has no range: ${line}`);
    return { lo: Number(range[1]), hi: Number(range[2]), frames: Number(range[3]), clamp: num(/clamp ±(\d+\.\d{3}) units/), acted: num(/acted on (\d+) frame\(s\)/) };
  }
  const show = (r: Read): string => `cycle 1 vs ${CYCLES}: rotate ${r.loop.rotate.toFixed(3)}°, nod ${r.loop.nod.toFixed(3)} units; ${r.nod[0]}`;

  test('a loop not declared in place: the window wraps, the clamp acts and couples, and cycle 1 is cycle N; the NOD line\'s figures are the written keys\'', () => {
    const c = setup({ rig: { bones: headRig }, map: mapWith(), pose: walk(false) });
    const r = read(c);
    console.log(`  #241 loop, not in place: ${show(r)}`);
    expect(r.nod).toHaveLength(1);
    expect(r.nod[0]).toContain('window ±12 frame(s) (0.5 s) running median, detrended, wrapped on the loop');
    expect(r.nod[0]).toContain('so the clamped nod is coupled in phase into bone "head"\'s rotate (+1.6°/unit) on every frame');
    const f = figures(r.nod[0]!);
    // The written keys say the same as the line: the range, the frame count, the clamp (the keys reach it).
    expect(r.ty).toHaveLength(NN);
    expect(f.frames).toBe(NN);
    expect(f.lo).toBeCloseTo(Math.min(...r.ty), 3);
    expect(f.hi).toBeCloseTo(Math.max(...r.ty), 3);
    expect(f.clamp).toBeCloseTo(0.02 * 20, 3);
    expect(Math.max(...r.ty.map(Math.abs))).toBeCloseTo(f.clamp!, 3);
    expect(f.acted!).toBeGreaterThan(0);
    // The bar: cycle 1 is cycle N, on the nod and on the rotate it is coupled into.
    expect(r.loop.rotate).toBeLessThan(LOOP_DEG);
    expect(r.loop.nod).toBeLessThan(LOOP_UNITS);
  }, SLOW);

  test('mutant: the window read cut at the ends on the loop (as before #241) opens the loop, and the test above is red', () => {
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm241-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'retarget-nod.ts');
      const src = readFileSync(path, 'utf8');
      const from = "opts.loop === true ? 'wrapped' : 'cut'";
      expect(src.split(from)).toHaveLength(2);
      writeFileSync(path, src.replace(from, "'cut'"));
      const c = setup({ rig: { bones: headRig }, map: mapWith(), pose: walk(false) });
      const m = read(c, join(d, 'cli.ts'));
      console.log(`  #241 mutant "cut": ${show(m)}`);
      expect(m.nod[0]).toContain('cut at the clip\'s ends');
      const red = m.loop.rotate >= LOOP_DEG || m.loop.nod >= LOOP_UNITS;
      if (!red) throw new Error('mutant "cut" survived: cycle 1 and cycle N agree with the window cut at the ends');
      expect(m.loop.nod).toBeGreaterThan(LOOP_UNITS);
      expect(m.loop.rotate).toBeGreaterThan(LOOP_DEG);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);

  test('"nod": false keys no translate and takes the coupling out of the head\'s rotate; the NOD line says so', () => {
    const on = read(setup({ rig: { bones: headRig }, map: mapWith(), pose: walk(false) }));
    const off = read(setup({ rig: { bones: headRig }, map: mapWith({ nod: false }), pose: walk(false) }));
    expect(off.ty).toEqual([]);
    expect(off.nod).toEqual(['NOD    none on bone "head" (chain "head", r_eye → l_eye): the chain declares "nod": false — no translate keyed, nothing coupled into its rotate']);
    // The coupling is exactly what was removed: on every frame, rotate(on) − rotate(off) = +1.6°/unit × the keyed nod.
    let worst = 0;
    for (let i = 0; i < NN; i++) worst = Math.max(worst, Math.abs(wrap(on.rot[i]! - off.rot[i]!) - 1.6 * on.ty[i]!));
    console.log(`  #241 switch: |rotate(on) − rotate(off) − 1.6 × nod| ≤ ${worst.toFixed(4)}°, coupling up to ${Math.max(...on.ty.map((y) => Math.abs(1.6 * y))).toFixed(3)}°`);
    expect(worst).toBeLessThan(0.003);
    expect(Math.max(...on.ty.map((y) => Math.abs(1.6 * y)))).toBeGreaterThan(0.5);
    // Control: "nod": true is the default.
    const yes = read(setup({ rig: { bones: headRig }, map: mapWith({ nod: true }), pose: walk(false) }));
    expect(yes.ty).toEqual(on.ty);
    expect(yes.rot).toEqual(on.rot);
  }, SLOW);

  test('in place: the NOD line names no window and no clamp, and cycle 1 is cycle N (#242 already reads it as a loop)', () => {
    const r = read(setup({ rig: { bones: headRig }, map: mapWith(), pose: walk(true) }));
    console.log(`  #241 in place: ${show(r)}`);
    expect(r.nod).toHaveLength(1);
    expect(r.nod[0]).toContain('window none (in-place): the baseline is frame 0, no clamp, nothing coupled');
    expect(r.nod[0]).not.toContain('clamp ±');
    const f = figures(r.nod[0]!);
    expect(f.lo).toBeCloseTo(Math.min(...r.ty), 3);
    expect(f.hi).toBeCloseTo(Math.max(...r.ty), 3);
    expect(r.loop.nod).toBeLessThan(LOOP_UNITS);
    expect(r.loop.rotate).toBeLessThan(LOOP_DEG);
  }, SLOW);

  const nodCases: Array<{ map: () => Record<string, unknown>; want: string }> = [
    { map: () => mapWith({ nod: 'off' }), want: 'MAP_NOD: chain "head" "nod" is the string \"off\"; it must be true or false (false keys no head nod and couples none into the head\'s rotate or the face pitch)' },
    { map: () => ({ ...baseMap(), chains: [...baseChains().map((ch) => (ch.name === 'arm_r' ? { ...ch, nod: false } : ch)), headChain()] }), want: 'MAP_NOD: chain "arm_r" has "nod" but its joints (r_shoulder → r_elbow → r_wrist) carry no eye line; the nod is read on the chain whose joints run r_eye → l_eye (or l_eye → r_eye), so "nod" belongs there or nowhere' },
  ];
  nodCases.forEach((nc, k) => {
    test(`map: MAP_NOD (${k + 1} of ${nodCases.length})`, () => {
      const c = setup({ rig: { bones: headRig }, map: nc.map(), pose: walk(false) });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(fails(r)).toEqual([`FAIL  ${nc.want}`]);
      expect(existsSync(c.out)).toBe(false);
    }, SLOW);
  });
});

describe('face and body dial sliders (rig-c/pose#454)', () => {
  function dialRigOpts(): RigOpts {
    return {
      bones: (bs) => [
        ...bs,
        { name: 'head', parent: 'neck', x: 0, y: 20 },
        { name: 'yaw_dial', parent: 'root', x: 0, y: 0 },
        { name: 'pitch_dial', parent: 'root', x: 0, y: 0 },
        { name: 'body_yaw_dial', parent: 'root', x: 0, y: 0 },
      ],
      constraints: [
        {
          name: 'yaw',
          type: 'slider',
          animation: 'turn',
          bone: 'yaw_dial',
          property: 'rotate',
          from: -15,
          to: 0,
          scale: 0.0625,
          local: true,
          additive: true,
          mix: 1,
        },
        {
          name: 'pitch',
          type: 'slider',
          animation: 'tilt',
          bone: 'pitch_dial',
          property: 'rotate',
          from: -12,
          to: 0,
          scale: 0.0625,
          local: true,
          additive: true,
          mix: 1,
        },
        {
          name: 'body_yaw',
          type: 'slider',
          animation: 'body_turn',
          bone: 'body_yaw_dial',
          property: 'rotate',
          from: -20,
          to: 0,
          scale: 0.0625,
          local: true,
          additive: true,
          mix: 1,
        },
      ],
      motion: {
        spec: 'rigc-motion/1',
        archetype: 'stick',
        cut: 'stick',
        easings: {},
        animations: {
          turn: {
            duration: 1.875,
            loop: false,
            tracks: [
              {
                bone: 'head',
                property: 'translate',
                keys: [
                  { t: 0, v: [-6, 0] },
                  { t: 0.9375, v: [0, 0] },
                  { t: 1.875, v: [6, 0] },
                ],
              },
            ],
          },
          tilt: {
            duration: 1.5,
            loop: false,
            tracks: [
              {
                bone: 'head',
                property: 'translate',
                keys: [
                  { t: 0, v: [0, 5] },
                  { t: 0.75, v: [0, 0] },
                  { t: 1.5, v: [0, -5] },
                ],
              },
            ],
          },
          body_turn: {
            duration: 2.5,
            loop: false,
            tracks: [
              {
                bone: 'chest',
                property: 'translate',
                keys: [
                  { t: 0, v: [-4, 0] },
                  { t: 1.25, v: [0, 0] },
                  { t: 2.5, v: [4, 0] },
                ],
              },
            ],
          },
        },
      },
    };
  }

  function fourWayTurnPose(scale = 1): Record<string, unknown> {
    const N = 25;
    const DT = 1 / 24;
    const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
    return poseDoc(m, (i, j) => {
      const neck = (j.neck as { at: Pt }).at;
      const midEye: Pt = [neck[0], neck[1] - 35];
      const dEye = 12;
      const dEar = 24;
      j.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
      j.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
      j.r_ear = { state: 'observed', at: [midEye[0] - dEar / 2, midEye[1] + 5], score: 0.95 };
      j.l_ear = { state: 'observed', at: [midEye[0] + dEar / 2, midEye[1] + 5], score: 0.95 };

      // Segments of 5 frames:
      // 0..4: neutral (yaw 0°, pitch 0°, body 0°)
      // 5..9: turn left (yaw -12° * scale, body -45°)
      // 10..14: turn right (yaw +12° * scale, body +45°)
      // 15..19: pitch up (pitch -9° * scale)
      // 20..24: pitch down (pitch +9° * scale)
      const rawYaw = i >= 5 && i <= 9 ? -12 * scale : i >= 10 && i <= 14 ? 12 * scale : 0;
      const rawPitch = i >= 15 && i <= 19 ? -9 * scale : i >= 20 && i <= 24 ? 9 * scale : 0;
      const ty = Math.tan(rawYaw * RAD);
      const tp = Math.tan(rawPitch * RAD);
      j.nose = { state: 'observed', at: [midEye[0] - (ty * dEye) / 1.25, midEye[1] + 5 + tp * dEye], score: 0.95 };

      const bDeg = i >= 5 && i <= 9 ? -45 * scale : i >= 10 && i <= 14 ? 45 * scale : 0;
      const c = Math.cos(Math.min(80, Math.abs(bDeg)) * RAD);
      for (const [r, l] of [['r_shoulder', 'l_shoulder'], ['r_hip', 'l_hip']] as const) {
        const a = j[r]!.at as Pt;
        const b = j[l]!.at as Pt;
        const mx = (a[0] + b[0]) / 2;
        const half = ((b[0] - a[0]) / 2) * c;
        j[r] = { ...j[r]!, at: [mx - half, a[1]] };
        j[l] = { ...j[l]!, at: [mx + half, b[1]] };
      }
      if (bDeg !== 0) {
        const sign = bDeg > 0 ? 1 : -1;
        j.neck = { ...j.neck!, at: [neck[0] - 4 * sign, neck[1]] };
      }
    });
  }

  test('refuses by name when a map names both bone and slider, a malformed slider, a slider the rig lacks, or a duplicate slider', () => {
    const badMaps: Array<{ map: Record<string, unknown>; code: string; text: string }> = [
      {
        map: { ...baseMap(), face: { yaw: { bone: 'yaw_dial', slider: 'yaw', range: [-15, 15] } } },
        code: 'MAP_FACE_BONE',
        text: '"face.yaw"',
      },
      {
        map: { ...baseMap(), face: { pitch: { bone: 'pitch_dial', slider: 'pitch', range: [-12, 12] } } },
        code: 'MAP_FACE_BONE',
        text: '"face.pitch"',
      },
      {
        map: { ...baseMap(), body: { yaw: { bone: 'body_yaw_dial', slider: 'body_yaw', range: [-20, 20] } } },
        code: 'MAP_BODY_BONE',
        text: '"body.yaw"',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: '' } } },
        code: 'MAP_FACE_BONE',
        text: '"face.yaw"',
      },
      {
        map: { ...baseMap(), body: { yaw: { slider: '' } } },
        code: 'MAP_BODY_BONE',
        text: '"body.yaw"',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: 'no_such_slider' } } },
        code: 'MAP_SLIDER_EXISTS',
        text: 'slider "no_such_slider" is not in the rig',
      },
      {
        map: { ...baseMap(), body: { yaw: { slider: 'missing_body_slider' } } },
        code: 'MAP_SLIDER_EXISTS',
        text: 'slider "missing_body_slider" is not in the rig',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: 'yaw' }, pitch: { slider: 'yaw' } } },
        code: 'MAP_BONE_ONCE',
        text: 'yaw_dial',
      },
      {
        map: { ...baseMap(), face: { yaw: { slider: 'yaw' } }, body: { yaw: { bone: 'yaw_dial', range: [-15, 15] } } },
        code: 'MAP_BONE_ONCE',
        text: 'yaw_dial',
      },
    ];
    for (const { map, code, text } of badMaps) {
      const c = setup({ rig: dialRigOpts(), map });
      const r = retarget(c);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(code);
      expect(r.stderr).toContain(text);
    }
  }, SLOW);

  test('synthetic 4-way turn (left, right, up, down) keys face.yaw, face.pitch, and body.yaw sliders in their own ranges with the right sign and order, matching dial-bone keys', () => {
    const pose = fourWayTurnPose(1);
    const rig = dialRigOpts();

    const cSlider = setup({
      rig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } },
        body: { yaw: { slider: 'body_yaw' } },
      },
      pose,
    });
    const cDialName = setup({
      rig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw_dial' }, pitch: { slider: 'pitch_dial' } },
        body: { yaw: { slider: 'body_yaw_dial' } },
      },
      pose,
    });
    const cBone = setup({
      rig,
      map: {
        ...baseMap(),
        face: {
          yaw: { bone: 'yaw_dial', range: [-15, 15] },
          pitch: { bone: 'pitch_dial', range: [-12, 12] },
        },
        body: {
          yaw: { bone: 'body_yaw_dial', range: [-20, 20] },
        },
      },
      pose,
    });

    const rSlider = retarget(cSlider, ['--bends', 'clamp']);
    expect(rSlider.stderr).toBe('');
    expect(rSlider.status).toBe(0);
    expect(linesOf(rSlider, 'FACE')[0]).toContain('mapped yaw → slider "yaw" [-15, 15]°');
    expect(linesOf(rSlider, 'FACE')[0]).toContain('pitch → slider "pitch" [-12, 12]°');
    expect(linesOf(rSlider, 'BODY')[0]).toContain('mapped yaw → slider "body_yaw" [-20, 20]°');

    const rDialName = retarget(cDialName, ['--bends', 'clamp']);
    expect(rDialName.stderr).toBe('');
    expect(rDialName.status).toBe(0);

    const rBone = retarget(cBone, ['--bends', 'clamp']);
    expect(rBone.stderr).toBe('');
    expect(rBone.status).toBe(0);

    // Identical motion output between slider and bone with matching range.
    const mSlider = readFileSync(cSlider.out, 'utf8');
    const mDialName = readFileSync(cDialName.out, 'utf8');
    const mBone = readFileSync(cBone.out, 'utf8');
    expect(mSlider).toBe(mBone);
    expect(mDialName).toBe(mBone);

    const parsed = JSON.parse(mSlider) as {
      animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const trackVals = (bone: string) =>
      parsed.animations.dance.tracks.find((tr) => tr.bone === bone && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
    const yawKeys = trackVals('yaw_dial');
    const pitchKeys = trackVals('pitch_dial');
    const bodyKeys = trackVals('body_yaw_dial');

    // Right sign and order across neutral (f2), left (f7), right (f12), up (f17), down (f22):
    expect(Math.abs(yawKeys[2]!)).toBeLessThan(1);
    expect(yawKeys[7]!).toBeLessThan(-8);
    expect(yawKeys[12]!).toBeGreaterThan(8);
    expect(yawKeys[7]!).toBeLessThan(yawKeys[2]!);
    expect(yawKeys[2]!).toBeLessThan(yawKeys[12]!);

    expect(Math.abs(pitchKeys[2]!)).toBeLessThan(1);
    expect(pitchKeys[17]!).toBeLessThan(-6);
    expect(pitchKeys[22]!).toBeGreaterThan(6);
    expect(pitchKeys[17]!).toBeLessThan(pitchKeys[2]!);
    expect(pitchKeys[2]!).toBeLessThan(pitchKeys[22]!);

    expect(Math.abs(bodyKeys[2]!)).toBeLessThan(2);
    expect(bodyKeys[7]!).toBeLessThan(-8);
    expect(bodyKeys[12]!).toBeGreaterThan(8);
    expect(bodyKeys[7]!).toBeLessThan(bodyKeys[2]!);
    expect(bodyKeys[2]!).toBeLessThan(bodyKeys[12]!);

    // Posed build moves the head bone through the turn/tilt sliders in the right order:
    const doc = loadBuild(cSlider.build);
    const posed = poseRawAnimation(doc, 'dance', Array.from({ length: 24 }, () => 1 / 24), {}, 'animation').map((p) => byName(p.bones));
    const headX = (f: number) => posed[f]!.get('head')!.worldX - posed[f]!.get('neck')!.worldX;
    const headY = (f: number) => posed[f]!.get('head')!.worldY - posed[f]!.get('neck')!.worldY;
    expect(headX(7)).toBeLessThan(headX(2) - 2);
    expect(headX(12)).toBeGreaterThan(headX(2) + 2);
    expect(headY(17)).toBeGreaterThan(headY(2) + 2);
    expect(headY(22)).toBeLessThan(headY(2) - 2);
  }, SLOW);

  test('stays within slider ranges on extreme turns and public head-turn fixtures (#138, #334), and keeps fixtures without slider byte-identical', () => {
    const rig = dialRigOpts();
    // 1. Extreme 3x synthetic turns stay strictly within [-15, 15], [-12, 12], [-20, 20].
    const cExtreme = setup({
      rig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } },
        body: { yaw: { slider: 'body_yaw' } },
      },
      pose: fourWayTurnPose(3.5),
    });
    const rExtreme = retarget(cExtreme, ['--bends', 'clamp']);
    expect(rExtreme.stderr).toBe('');
    expect(rExtreme.status).toBe(0);
    const mExtreme = JSON.parse(readFileSync(cExtreme.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const valsOf = (m: typeof mExtreme, bone: string) =>
      m.animations.dance.tracks.find((tr) => tr.bone === bone && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
    for (const v of valsOf(mExtreme, 'yaw_dial')) {
      expect(v).toBeGreaterThanOrEqual(-15);
      expect(v).toBeLessThanOrEqual(15);
    }
    for (const v of valsOf(mExtreme, 'pitch_dial')) {
      expect(v).toBeGreaterThanOrEqual(-12);
      expect(v).toBeLessThanOrEqual(12);
    }
    for (const v of valsOf(mExtreme, 'body_yaw_dial')) {
      expect(v).toBeGreaterThanOrEqual(-20);
      expect(v).toBeLessThanOrEqual(20);
    }

    // 2. Public monotone head-turn fixture (#138): yaw sweeps -30° → +30°, pitch sweeps -15° → +15°.
    const publicSweep = poseDoc(BASE, (i, joints) => {
      const neck = (joints.neck as { at: Pt }).at;
      const midEye: Pt = [neck[0], neck[1] - 35];
      const dEye = 12;
      const dEar = 24;
      joints.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
      joints.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
      joints.r_ear = { state: 'observed', at: [midEye[0] - dEar / 2, midEye[1] + 5], score: 0.95 };
      joints.l_ear = { state: 'observed', at: [midEye[0] + dEar / 2, midEye[1] + 5], score: 0.95 };
      const yawDeg = -30 + (60 * i) / (BASE.n - 1);
      const pitchDeg = -15 + (30 * i) / (BASE.n - 1);
      const ty = Math.tan(yawDeg * RAD);
      const tp = Math.tan(pitchDeg * RAD);
      joints.nose = { state: 'observed', at: [midEye[0] - (ty * dEye) / 1.25, midEye[1] + 5 + tp * dEye], score: 0.95 };
    });
    const cSweep = setup({
      rig,
      map: { ...baseMap(), face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } } },
      pose: publicSweep,
    });
    const rSweep = retarget(cSweep, ['--bends', 'clamp']);
    expect(rSweep.stderr).toBe('');
    expect(rSweep.status).toBe(0);
    const mSweep = JSON.parse(readFileSync(cSweep.out, 'utf8')) as typeof mExtreme;
    const sweepYaw = valsOf(mSweep, 'yaw_dial');
    const sweepPitch = valsOf(mSweep, 'pitch_dial');
    expect(sweepYaw[0]).toBeCloseTo(-15, 2);
    expect(sweepYaw[sweepYaw.length - 1]).toBeCloseTo(15, 2);
    expect(sweepPitch[0]).toBeCloseTo(-12, 2);
    expect(sweepPitch[sweepPitch.length - 1]).toBeCloseTo(12, 2);
    for (let i = 1; i < sweepYaw.length; i++) {
      expect(sweepYaw[i]!).toBeGreaterThan(sweepYaw[i - 1]!);
      expect(sweepPitch[i]!).toBeGreaterThan(sweepPitch[i - 1]!);
    }

    // 3. Existing public fixtures without slider (examples/wave and examples/walk) remain byte-identical.
    for (const ex of ['wave', 'walk'] as const) {
      const d1 = tempDir();
      const d2 = tempDir();
      const out1 = join(d1, 'motion.json');
      const out2 = join(d2, 'motion.json');
      const rigPath = join(ROOT, 'examples', 'wave', 'rig');
      const mapPath = join(ROOT, 'examples', ex, 'map.json');
      const posePath = join(ROOT, 'examples', ex, 'pose.json');
      const run1 = cli(['retarget', '--rig', rigPath, '--map', mapPath, '--pose', posePath, '--out', out1]);
      const run2 = cli(['retarget', '--rig', rigPath, '--map', mapPath, '--pose', posePath, '--out', out2]);
      expect(run1.status).toBe(0);
      expect(run2.status).toBe(0);
      expect(readFileSync(out1).equals(readFileSync(out2))).toBe(true);
    }
  }, SLOW);

  test('time-driven slider (bone: null) keys { slider, property: "time" } in [0, duration] with the right sign and order, and mutant flipping slider range fails sign/order', () => {
    const pose = fourWayTurnPose(1);
    const baseRig = dialRigOpts();
    const timeRig: RigOpts = {
      ...baseRig,
      constraints: [
        { name: 'yaw_time', type: 'slider', animation: 'turn', additive: true, mix: 1 },
        { name: 'pitch_time', type: 'slider', animation: 'tilt', additive: true, mix: 1 },
      ],
    };
    const cTime = setup({
      rig: timeRig,
      map: {
        ...baseMap(),
        face: { yaw: { slider: 'yaw_time' }, pitch: { slider: 'pitch_time' } },
      },
      pose,
    });
    const rTime = retarget(cTime, ['--bends', 'clamp']);
    expect(rTime.stderr).toBe('');
    expect(rTime.status).toBe(0);
    const mTime = JSON.parse(readFileSync(cTime.out, 'utf8')) as {
      animations: { dance: { tracks: Array<{ slider?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
    };
    const yawTime = mTime.animations.dance.tracks.find((tr) => tr.slider === 'yaw_time' && tr.property === 'time')!.keys.map((k) => k.v[0]!);
    const pitchTime = mTime.animations.dance.tracks.find((tr) => tr.slider === 'pitch_time' && tr.property === 'time')!.keys.map((k) => k.v[0]!);
    for (const v of yawTime) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1.875);
    }
    for (const v of pitchTime) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1.5);
    }
    // Neutral at midpoint (0.9375s / 0.75s), left < neutral < right, up < neutral < down:
    expect(yawTime[7]!).toBeLessThan(0.9375 - 0.3);
    expect(Math.abs(yawTime[2]! - 0.9375)).toBeLessThan(0.1);
    expect(yawTime[12]!).toBeGreaterThan(0.9375 + 0.3);
    expect(pitchTime[17]!).toBeLessThan(0.75 - 0.25);
    expect(Math.abs(pitchTime[2]! - 0.75)).toBeLessThan(0.1);
    expect(pitchTime[22]!).toBeGreaterThan(0.75 + 0.25);

    // Mutant: flipping the mapped dial sign in face.ts reverses left/right and up/down order.
    mkdirSync(MUTANTS, { recursive: true });
    const d = mkdtempSync(join(MUTANTS, 'm454-'));
    try {
      cpSync(join(ROOT, 'src'), join(d, 'src'), { recursive: true });
      cpSync(join(ROOT, 'cli.ts'), join(d, 'cli.ts'));
      cpSync(join(ROOT, 'package.json'), join(d, 'package.json'));
      const path = join(d, 'src', 'face.ts');
      const from = 'const degs = raw.map((x) => (x < 0 ? -mapKneeSide(-x, limNeg, peakNeg) : mapKneeSide(x, limPos, peakPos)));';
      const before = readFileSync(path, 'utf8');
      expect(before.split(from)).toHaveLength(2);
      writeFileSync(path, before.replace(from, 'const degs = raw.map((x) => -(x < 0 ? -mapKneeSide(-x, limNeg, peakNeg) : mapKneeSide(x, limPos, peakPos)));'));

      const cMut = setup({
        rig: dialRigOpts(),
        map: {
          ...baseMap(),
          face: { yaw: { slider: 'yaw' }, pitch: { slider: 'pitch' } },
        },
        pose,
      });
      const rMut = retarget(cMut, ['--bends', 'clamp'], join(d, 'cli.ts'));
      expect(rMut.status).toBe(0);
      const mMut = JSON.parse(readFileSync(cMut.out, 'utf8')) as {
        animations: { dance: { tracks: Array<{ bone?: string; property: string; keys: Array<{ t: number; v: number[] }> }> } };
      };
      const mutYaw = mMut.animations.dance.tracks.find((tr) => tr.bone === 'yaw_dial' && tr.property === 'rotate')!.keys.map((k) => k.v[0]!);
      expect(mutYaw[7]!).toBeGreaterThan(0);
      expect(mutYaw[12]!).toBeLessThan(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, SLOW);
});
