import {
  afterEach,
  describe,
  expect,
  test,
  spawnSync,
  readFileSync,
  rmSync,
  join,
  poseRawAnimation,
  keysOnFrameTimes,
  type MotionDoc,
  RIGC,
  SLOW,
  legacyReportRows,
  made,
  BASE,
  dir,
  poseDoc,
  setup,
  retarget,
  fails,
  linesOf,
  loadBuild,
  byName,
  misses,
  motionOf,
} from './retarget-fixture.ts';
import {
  KEY_RU,
  KEY_RF,
  armed,
  ALT_RIG,
  up,
  out,
  altMap,
  slotTracks,
  shows,
  each,
  reportOf,
} from './retarget-2-alternates-fixture.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('alternates (#6): sets of attachments switched beside the bone keys', () => {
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
});
