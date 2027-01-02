import { figureScaleLines } from './figurescale.ts';
import { accessSync, constants, lstatSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { FIGURE_SCALE_SPEC, figureScalePath, writeFigureScaleRecord } from './figurescalerecord.ts';
import { clean, cleanLine, holdRegions, unheldText, untestedText, HOLD_BLEND, HOLD_MIN_SECONDS, HOLD_REACH, HOLD_SPEED, HOLD_SPEED_WINDOW, LEGS, OCCLUSION_SCORE, OCCLUSION_WINDOW, SPIKE_TRUNKS, SPIKE_WINDOW, windowProblem } from './clean.ts';
import { convertCoco17, DEPTH_GAITS, readPoseSequence, writePoseSequence, type DepthGait } from './pose.ts';
import { FLAT_BAND, SIDE_ON } from './depth.ts';
import { Problems } from './problems.ts';
import { makeOutDirs, planOutDirs } from './outdir.ts';
import { Usage, need, num } from './cli-values.ts';

/** The stillness hold's flags (#91): `--hold off`, or the thresholds (defaults 0.015 and 0.03). */
function holdOf(f: Map<string, string>): { speed: number; reach: number } | 'off' {
  const v = f.get('hold');
  if (v !== undefined && v !== 'off') throw new Usage(`--hold is "${v}"; the hold runs by default, and the only value is "off"`);
  if (v === 'off') {
    const given = ['hold-speed', 'hold-reach'].filter((k) => f.has(k));
    if (given.length > 0) throw new Usage(`${given.map((k) => `--${k}`).join(' and ')} with --hold off: the hold does not run, so ${given.length === 1 ? 'it changes' : 'they change'} nothing — drop ${given.length === 1 ? 'it' : 'them'} or the --hold off`);
    return 'off';
  }
  return {
    speed: num(f, 'hold-speed', HOLD_SPEED, (n) => n > 0, 'a number > 0 (trunk lengths per frame)'),
    reach: num(f, 'hold-reach', HOLD_REACH, (n) => n > 0, 'a number > 0 (trunk lengths)'),
  };
}

/** A window flag of clean: 1, or odd and ≥ 5 (`windowProblem`). */
function windowOf(f: Map<string, string>, name: string, dflt: number): number {
  const v = f.get(name);
  if (v === undefined) return dflt;
  if (v.trim() === '') throw new Usage(`--${name} is blank; it must be 1 (none) or an odd whole number ≥ 5`);
  const n = Number(v);
  const why = windowProblem(`--${name}`, Number.isFinite(n) ? n : NaN);
  if (!Number.isFinite(n) || why !== null) throw new Usage(why ?? `--${name} is "${v}"; it must be 1 (none) or an odd whole number ≥ 5`);
  return n;
}

const fmt = (v: number, d = 2) => v.toFixed(d);
function runsOf(frames: number[]): string {
  const out: string[] = [];
  let a = -1;
  let b = -1;
  for (const f of frames) {
    if (f === b + 1) b = f;
    else {
      if (a >= 0) out.push(a === b ? `${a}` : `${a}–${b}`);
      a = f;
      b = f;
    }
  }
  if (a >= 0) out.push(a === b ? `${a}` : `${a}–${b}`);
  return out.join(', ');
}

/** `rig-pose clean` (#67): read, clean, print each step's figures, write. */
export function cleanFromFlags(f: Map<string, string>, say: (l: string) => void): void {
  const input = need(f, 'pose');
  const out = need(f, 'out');
  const gait = f.get('depth');
  if (gait !== undefined && !(DEPTH_GAITS as readonly string[]).includes(gait)) throw new Usage(`--depth is "${gait}"; it must be ${DEPTH_GAITS.join(' or ')} (the gait decides the joint --draw-order depth orders the legs by: the ankle in a walk, the knee in a run)`);
  const outPath = new Problems();
  // Both files share a parent; plan it once, then check both actual destinations.
  const sidecar = figureScalePath(out);
  const outDirs = planOutDirs([['--out', out]], outPath);
  for (const [name, path] of [['--out', out], ['figure-scale sidecar', sidecar]]) {
    let exists = false;
    try { lstatSync(path); exists = true; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && !outPath.any) outPath.add('ARG_PATH', `${name} ${path} — cannot inspect output: ${(e as Error).message}`); }
    if (!exists) continue;
    try {
      if (!statSync(path).isFile()) outPath.add('ARG_PATH', `${name} ${path} — output is not a regular file`);
      else accessSync(path, constants.W_OK);
    } catch (e) { outPath.add('ARG_PATH', `${name} ${path} — output is not writable: ${(e as Error).message}`); }
  }
  outPath.throwIfAny();
  const params = { loop: f.has('loop'), legs: windowOf(f, 'legs', 5), rest: windowOf(f, 'rest', 7), hipsInferred: f.has('hips-inferred'), hold: holdOf(f), ...(gait !== undefined ? { depth: gait as DepthGait } : {}) };
  const inputBytes = readFileSync(input);
  const text = inputBytes.toString('utf8');
  const seq = f.has('coco') ? convertCoco17(text, input) : readPoseSequence(text, input);
  const c = clean(seq, params, f.get('person'), input);
  const n = seq.frames.length;
  const tOf = (i: number) => `t=${seq.frames[i]!.t.toFixed(3)}s`;
  say(`rig-pose clean: ${n} frame(s) of person "${c.person}" from ${input}${f.has('coco') ? ' (COCO-17)' : ''}; legs ${params.legs}, rest ${params.rest}, ${params.loop ? 'loop (every window wraps)' : 'no loop (windows cut at the ends)'}`);
  for (const line of figureScaleLines(c.figureScale, seq.camera !== undefined)) say(`  ${line}`);
  say(`  TRUNK  neck → mid_hip: median ${fmt(c.trunk.length)} px over ${c.trunk.frames} frame(s); a spike is > ${fmt(SPIKE_TRUNKS * c.trunk.length)} px (${SPIKE_TRUNKS} trunk) from its ${SPIKE_WINDOW}-frame median`);
  for (const s of c.spikes) say(`  SPIKE  joint "${s.joint}" frame ${s.frame} (${tOf(s.frame)}): ${fmt(s.off)} px from its ${SPIKE_WINDOW}-frame median, over ${fmt(SPIKE_TRUNKS * c.trunk.length)} — took the median`);
  say(`  SPIKES ${c.spikes.length} replaced; ${untestedText(c.untested)}`);
  const byJoint = new Map<string, typeof c.occluded>();
  for (const o of c.occluded) byJoint.set(o.joint, [...(byJoint.get(o.joint) ?? []), o]);
  for (const [joint, os] of byJoint) say(`  OCCLUDED joint "${joint}" on ${os.length} frame(s) (${runsOf(os.map((o) => o.frame))}): not observed or scored under ${OCCLUSION_SCORE}; took its ${OCCLUSION_WINDOW}-frame median, moved up to ${fmt(Math.max(...os.map((o) => o.moved)))} px`);
  say(`  OCCLUSION ${c.occluded.length} joint-frame(s) took the median`);
  for (const m of c.missing) say(`  MISSING joint "${m.joint}" frame${m.from === m.to ? ` ${m.from}` : `s ${m.from}–${m.to}`}: no position; left without one (retarget holds it)`);
  const sg = (w: number) => (w === 1 ? '1 frame (none)' : `${w} frames`);
  say(`  SMOOTH quadratic Savitzky–Golay per joint: legs (${LEGS.join(', ')}) over ${sg(params.legs)}, the rest over ${sg(params.rest)}; ${params.loop ? 'circular' : 'the window cut at the ends'}`);
  if (c.pelvis !== null) say(`  PELVIS pelvisTilt (${c.pelvis.source}) smoothed as its own track over ${sg(c.pelvis.window)} (the legs' window), ${params.loop ? 'circular' : 'the window cut at the ends'}, on the ${c.pelvis.read} of ${c.pelvis.frames} frame(s) that carry a reading (a null stays null); largest change ${fmt(c.pelvis.moved, 3)}°`);
  if (params.loop) {
    if (c.floor === null) say('  FLOOR  no ankle has a position on any frame; not re-pinned');
    else say(`  FLOOR  the lowest ankle over the cycle: y ${fmt(c.floor.before)} before smoothing, ${fmt(c.floor.after)} after; every joint moved ${c.floor.shift >= 0 ? '+' : ''}${fmt(c.floor.shift, 3)} px in y`);
    say('  TRAVEL "in-place" written (rig-c/pose#92): a loop is one cycle repeated, so the figure does not travel; retarget reads its supports and head nod in place with or without --plant-feet, and --plant-feet also lets the supporting foot follow its own track and holds the hip\'s x over the loop');
  }
  const jit = (v: number | null) => (v === null ? 'not measured' : `${fmt(v, 3)}`);
  say(`  JITTER mean |second difference| of y over ${c.triples} joint-frame triple(s): ${jit(c.record.jitter.before)} → ${jit(c.record.jitter.after)} px/f²${c.record.jitter.before !== null && c.record.jitter.after !== null && c.record.jitter.before > 0 ? ` (${fmt(100 * (1 - c.record.jitter.after / c.record.jitter.before), 1)}% lower)` : ''}`);
  if (params.hold === 'off') say('  HOLD   off (--hold off): no stillness hold');
  else {
    const h = params.hold;
    const span = (r: [number, number] | null, what: string) => (r === null ? `nothing ${what}` : `${what} ${r[0] === r[1] ? `frame ${r[0]}` : `frames ${r[0]}–${r[1]}`}`);
    for (const x of c.holds) say(`  HOLD   joint "${x.joint}" frames ${x.frames[0]}–${x.frames[1]} (${tOf(x.frames[0])}–${tOf(x.frames[1])}, ${fmt(x.seconds, 3)} s): ${HOLD_SPEED_WINDOW}-frame median speed under ${h.speed} trunk/frame (largest ${fmt(x.speed, 4)}), ${x.excursion === null ? `within ${h.reach} trunk of its span median (largest ${fmt(x.reach, 4)}); written as that median` : `within ${h.reach} trunk of its span median outside excursion ${x.excursion[0] === x.excursion[1] ? `frame ${x.excursion[0]}` : `frames ${x.excursion[0]}–${x.excursion[1]}`} (reach ${fmt(x.reach, 4)} with excursion); held around the excursion, which is blended in and out`}, blended in over ${span(x.blendIn, 'before').replace('nothing before', 'nothing before it')}, out over ${span(x.blendOut, 'after').replace('nothing after', 'nothing after it')}; jitter inside ${jit(x.jitter.before)} → ${jit(x.jitter.after)} px/f²${x.jitter.after !== null && x.jitter.after > 0 ? ` (${x.excursion !== null ? 'excursion' : 'ramp'})` : ''}`);
    for (const x of c.seams) say(`  SEAM   joint "${x.joint}" frame ${x.frame} (${tOf(x.frame)}): two holds ${x.gap === 0 ? 'back to back' : `${x.gap} frame(s) apart`}, their medians ${fmt(x.step, 4)} trunk (${fmt(x.step * c.trunk.length)} px) apart; cross-faded over frames ${x.frame - x.gap - HOLD_BLEND / 2}–${x.frame + HOLD_BLEND / 2 - 1}, no frame moving more than 1/${HOLD_BLEND + x.gap} of it`);
    for (const [a, b] of holdRegions(c.holds)) {
      const not = c.unheld.filter((u) => u.frames[0] >= a && u.frames[1] <= b);
      if (not.length > 0) say(`  UNHELD frames ${a}–${b}, where other joints are held: ${not.map(unheldText({ ...h, minSeconds: HOLD_MIN_SECONDS })).join(', ')}`);
    }
    say(`  HOLDS  ${c.holds.length} found over ${new Set(c.holds.map((x) => x.joint)).size} joint(s) (per joint: a span ≥ ${HOLD_MIN_SECONDS} s still by speed < ${h.speed} trunk/frame and reach ≤ ${h.reach} trunk; ${HOLD_BLEND}-frame blend in and out)`);
  }
  if (c.depth !== null) {
    const d = c.depth;
    const rest = (['upper_arm', 'forearm', 'thigh', 'shin'] as const).map((k) => `${k} ${d.rest[k] === null ? 'not placed' : fmt(d.rest[k]!)}`).join(', ');
    say(`  DEPTH  derived per segment for a ${params.depth} (rig-c/pose#281): ratio = drawn ÷ rest, rest the larger side's 95th-percentile length (${rest} px); flat within ${FLAT_BAND[0]}–${FLAT_BAND[1]}; toward ${d.signs.toward}, away ${d.signs.away}, flat or undecided ${d.signs.flat} segment-frame(s); the trunk faced the camera on ${d.facing.toward}, away on ${d.facing.away}, side-on (under ${SIDE_ON} trunk wide, sign 0) on ${d.facing.side} frame(s)`);
  } else if (c.seq.frames.some((x) => x.depth !== undefined)) say('  DEPTH  measured depth (a 3D detector\'s) carried through as read');
  if (c.inferred !== null) say(`  INFERRED r_hip on ${c.inferred.r_hip} frame(s), l_hip on ${c.inferred.l_hip} frame(s) of ${n} marked "inferred" (every frame where it has a position): declared at clean (--hips-inferred); positions and scores unchanged`);
  const sequenceText = writePoseSequence(c.seq);
  const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const sidecarText = writeFigureScaleRecord({ spec: FIGURE_SCALE_SPEC, inputSHA256: sha256(inputBytes), sequenceSHA256: sha256(sequenceText), person: c.person, cameraDeclared: seq.camera !== undefined, figureScale: c.figureScale });
  makeOutDirs(outDirs, say);
  writeFileSync(sidecar, sidecarText);
  writeFileSync(out, sequenceText);
  say(`  wrote ${sidecar} (measured input figure scale)`);
  say(`  CLEAN  ${cleanLine(c.record)}`);
  say(`  wrote ${out}`);
}
