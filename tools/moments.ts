/**
 * The signature moments of a retargeted dance: the time ranges where a flat
 * painting rigged with bones cannot express what the dancer does, so a later
 * version can swap in separately painted parts there. A demo tool, not shipped.
 *
 *   bun tools/moments.ts --pose pose.json --map map.json --build <gated build> \
 *     --animation dance --report report.json [--wholebody raw_wholebody.json] \
 *     --out-md moments.md --out-json moments.json
 *
 * The criteria (v2) are fixed here, before the run that reads them; they are
 * not tuned to a dance. v1 measured the rig against the dancer and the face
 * unit per frame; v2 measures the dancer against herself. Per frame:
 *
 * - TURN — the body turns, and 2D bones cannot. Shoulder-width ratio =
 *   |r_shoulder − l_shoulder| in the pose × scale.factor ÷ the distance between
 *   the setup origins of the first bones of chains arm_r and arm_l. Flagged
 *   under 0.75, or when the left/right order in x is the reverse of the rig's
 *   rest. The same for the hips (leg_r, leg_l).
 * - DEPTH — a limb points toward or away from the camera (foreshortening).
 *   Per mapped segment: its length on frame t ÷ its length on the dancer's
 *   reference frame, the frame of median length over the whole dance. Flagged
 *   under 0.70. The rig-vs-dancer ratio (reference length × scale.factor ÷ rig
 *   length) is reported beside it as the proportions, not as a criterion.
 * - ORDER — draw order the rig cannot change. Face: a wrist within 1.0 unit of
 *   the nose, the unit the dancer's median |nose − neck| over the dance. Cross:
 *   a wrist past mid_shoulder's x toward the other side by more than 0.25 × the
 *   median shoulder width, or the two wrists closer than 0.5 × the median
 *   shoulder width while both are below both shoulders (hands meet in front).
 * - HAND (a candidate, not a detection) — with --wholebody: the wrist is above
 *   its shoulder and the hand's mean point score is ≥ 0.5. It marks where a hand
 *   shape would be seen, not which shape.
 * - FOLD — the meshes the retarget report's `folds` lists, at their times.
 *
 * And the retarget's error at each limb end (wrist, ankle): the posed rig's
 * limb tip vs the pose's joint mapped into the rig's world, ÷ the rig limb
 * length; and that error less the same joint's error on the most rest-like
 * frame (the frame whose largest |limb segment DEPTH ratio − 1| is smallest).
 *
 * Flagged frames merge per (reason, part) across gaps of ≤ 2 frames; moments
 * spanning under 3 frames are dropped and counted. Moments then merge into the
 * combined list when they overlap in time AND share a body part (left arm,
 * right arm, left leg, right leg, torso/head).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readMap } from '../src/map.ts';
import { personTrack, readPoseSequence } from '../src/pose.ts';
import { Problems, Refusal } from '../src/problems.ts';
import { readBuild, restOf } from '../src/rigc.ts';
import { CROSS_PAST, DEPTH_RATIO, FACE_UNITS, GAP, HAND_SCORE, MEET_GAP, MIN_FRAMES, REASONS, TURN_RATIO, WHY, r4 } from './moments-criteria.ts';
import { limbErrors, type ErrStat } from './moments-errors.ts';
import { nearestFoldFrame } from './moments-fold.ts';
import { groupsOfMesh, GROUPS, median } from './moments-geometry.ts';
import { readReport, readWholeBody } from './moments-inputs.ts';
import { markPose } from './moments-marks.ts';
import { momentSpans, type Moment } from './moments-spans.ts';

// --- reading ---------------------------------------------------------------

const { values: args } = parseArgs({
  options: {
    pose: { type: 'string' },
    map: { type: 'string' },
    build: { type: 'string' },
    animation: { type: 'string' },
    report: { type: 'string' },
    wholebody: { type: 'string' },
    person: { type: 'string' },
    'out-md': { type: 'string' },
    'out-json': { type: 'string' },
  },
  strict: true,
});

function need(name: 'pose' | 'map' | 'build' | 'animation' | 'report' | 'out-md' | 'out-json'): string {
  const v = args[name];
  if (v === undefined) {
    console.error(`moments: --${name} is required (--pose --map --build --animation --report --out-md --out-json, [--wholebody] [--person])`);
    process.exit(2);
  }
  return v;
}

// --- the run ---------------------------------------------------------------

function main(): void {
  const posePath = need('pose');
  const mapPath = need('map');
  const build = need('build');
  const animation = need('animation');
  const reportPath = need('report');
  const outMd = need('out-md');
  const outJson = need('out-json');

  const seq = readPoseSequence(readFileSync(posePath, 'utf8'), posePath);
  const frames = personTrack(seq, args.person, posePath);
  const n = frames.length;
  const t0 = seq.frames[0]!.t;
  const times = seq.frames.map((f) => Math.round((f.t - t0) * 1e6) / 1e6);
  const map = readMap(readFileSync(mapPath, 'utf8'), mapPath);
  const report = readReport(reportPath);
  const doc = readBuild(build);
  const rest = restOf(doc);
  const S = report.scale.factor;
  const minScore = report.minScore;
  const wb = args.wholebody === undefined ? null : readWholeBody(args.wholebody, seq.frames.map((f) => f.t));

  const p = new Problems();
  const chain = (name: string) => map.chains.find((c) => c.name === name);
  for (const name of ['arm_r', 'arm_l', 'leg_r', 'leg_l']) if (chain(name) === undefined) p.add('MOMENTS_CHAIN', `${mapPath} has no chain "${name}"; TURN reads the first bones of arm_r, arm_l, leg_r, leg_l`);
  if (map.translate === null) p.add('MOMENTS_TRANSLATE', `${mapPath} translates no bone; ERROR maps the pose into the rig's world through the translated bone's rest origin`);
  if (!doc.animations.some((a) => a.name === animation)) p.add('MOMENTS_ANIMATION', `${build} has no animation "${animation}"; it has ${doc.animations.map((a) => a.name).join(', ') || '(none)'}`);
  p.throwIfAny();

  const readings = markPose({ frames, n, map, rest, S, minScore, wb, chain }, p);
  const { mark, unmeasured, faceUnit, shoulderW, segments } = readings;

  // FOLD
  const step = median(times.slice(1).map((t, i) => t - times[i]!));
  let foldOff = 0;
  for (const m of report.folds) {
    const groups = groupsOfMesh(doc, map, rest, m.slot, m.attachment);
    for (const t of m.times) {
      const best = nearestFoldFrame(times, t);
      if (Math.abs(times[best]! - t) > step / 2) foldOff++;
      else mark('fold', `mesh ${m.attachment} (slot ${m.slot})`, groups, best, 1);
    }
  }

  const { restFrame, restDev, errRest, errStats } = limbErrors({ doc, animation, map, rest, times, n, S }, readings);
  const { moments, dropped, droppedBy, combined } = momentSpans(readings, S);
  const groupsIn = (ms: Moment[]) => GROUPS.filter((g) => ms.some((m) => m.groups.includes(g)));

  const whole = errStats(0, n - 1);
  const tf = (i: number) => times[i]!.toFixed(3);
  const range = (a: number, b: number) => `t ${tf(a)}–${tf(b)} s, frames ${a}–${b}`;
  const measuredText = (m: Record<string, number | string>) => Object.entries(m).map(([k, v]) => `${k} ${v}`).join(', ');
  const errText = (es: ErrStat[]) => es.map((e) => `${e.joint} ${e.max.toFixed(3)} / ${e.median.toFixed(3)} (above rest ${e.above_rest_max.toFixed(3)} / ${e.above_rest_median.toFixed(3)})`).join('; ');
  const unmeasuredList = [...unmeasured.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const segmentInfo = segments.map((s) => ({ part: s.part, body_part: s.group, ref_frame: s.refFrame, ref_length_px: r4(s.refLen), rig_length: r4(s.rigLen), proportion_rig_vs_dancer: r4((s.refLen * S) / s.rigLen), frame0_ratio: Number.isNaN(s.ratio[0]!) ? null : r4(s.ratio[0]!) }));

  // --- JSON ---------------------------------------------------------------
  const json = {
    spec: 'rig-pose-moments/0',
    criteria_version: 2,
    inputs: { pose: posePath, map: mapPath, build, animation, report: reportPath, wholebody: args.wholebody ?? null },
    frames: n,
    duration: times[n - 1]!,
    scale_factor: r4(S),
    min_score: minScore,
    criteria: {
      turn_ratio_below: TURN_RATIO,
      turn_reversed: 'left/right order in x reversed relative to the rig rest',
      depth_ratio_below: DEPTH_RATIO,
      depth_reference: 'per segment, its frame of median length over the dance',
      order_face_within_units: FACE_UNITS,
      order_cross_past_mid_shoulder: CROSS_PAST,
      order_hands_meet_below: MEET_GAP,
      hand: 'candidate: wrist above its shoulder and mean hand-point score >= 0.5; marks where a hand shape would be seen, not which shape',
      hand_score_at_least: HAND_SCORE,
      merge_gap_frames: GAP,
      min_span_frames: MIN_FRAMES,
      combine: 'overlap in time and share a body part (torso/head, right arm, left arm, right leg, left leg), transitively',
    },
    units: { face_unit_px: r4(faceUnit), shoulder_width_px: r4(shoulderW) },
    segments: segmentInfo,
    rest_frame: { frame: restFrame, t: times[restFrame]!, max_limb_ratio_deviation: r4(restDev) },
    wholebody: wb === null ? null : wb.note,
    unmeasured: Object.fromEntries(unmeasuredList),
    fold_times_off_grid: foldOff,
    dropped: { total: dropped, by_reason: Object.fromEntries(REASONS.filter((r) => droppedBy[r] !== undefined).map((r) => [r, droppedBy[r]!])) },
    error_whole_dance: whole,
    error_rest_frame: [...errRest.entries()].map(([joint, v]) => ({ joint, value: r4(v) })),
    combined: combined.map((c, k) => ({
      id: `M${k + 1}`,
      from_frame: c.from,
      to_frame: c.to,
      from_t: times[c.from]!,
      to_t: times[c.to]!,
      body_parts: groupsIn(c.members),
      reasons: REASONS.filter((r) => c.members.some((m) => m.reason === r)),
      parts: [...new Set(c.members.map((m) => m.part))],
      members: c.members.map((m) => ({ reason: m.reason, part: m.part, body_parts: m.groups, from_frame: m.from, to_frame: m.to, flagged_frames: m.flagged, measured: m.measured, why: WHY[m.reason] })),
      error: errStats(c.from, c.to),
    })),
    moments: moments.map((m) => ({ reason: m.reason, part: m.part, body_parts: m.groups, from_frame: m.from, to_frame: m.to, from_t: times[m.from]!, to_t: times[m.to]!, flagged_frames: m.flagged, measured: m.measured, error: errStats(m.from, m.to) })),
  };
  writeFileSync(outJson, `${JSON.stringify(json, null, 2)}\n`);

  // --- Markdown -----------------------------------------------------------
  const md: string[] = [];
  md.push(`# Signature moments — "${animation}" (criteria v2)`, '');
  md.push(`${n} frames, ${times[n - 1]!.toFixed(3)} s; scale ${S.toFixed(5)} rig units per picture px; min score ${minScore} (from the report).`, '');
  md.push('Criteria (fixed before the run):', '');
  md.push(`- TURN: shoulder or hip width × scale ÷ the rig's < ${TURN_RATIO}, or left/right reversed against the rig rest.`);
  md.push(`- DEPTH: segment length ÷ the same segment's length on its own median-length frame < ${DEPTH_RATIO}. The rig-vs-dancer proportion is informational.`);
  md.push(`- ORDER: a wrist within ${FACE_UNITS} × the median |nose − neck| (${faceUnit.toFixed(1)} px) of the nose; a wrist past mid_shoulder toward the other side by > ${CROSS_PAST} × the median shoulder width (${shoulderW.toFixed(1)} px); or both wrists below both shoulders and < ${MEET_GAP} shoulder widths apart.`);
  md.push(`- HAND (candidate): the wrist above its shoulder and mean hand-point score ≥ ${HAND_SCORE}. **This marks where a hand shape would be seen, not which shape.**`);
  md.push('- FOLD: the report\'s folds; a mesh\'s body parts are the limb chains weighting it (torso/head when none does).');
  md.push(`- Merged across gaps ≤ ${GAP} frames; moments spanning under ${MIN_FRAMES} frames dropped. Combined: overlapping in time and sharing a body part.`, '');
  md.push(`Dropped (span under ${MIN_FRAMES} frames): ${dropped}${dropped > 0 ? ` (${Object.entries(droppedBy).map(([r, c]) => `${r} ${c}`).join(', ')})` : ''}. Unmeasured frames: ${unmeasuredList.length === 0 ? 'none' : unmeasuredList.map(([k, v]) => `${k} ${v}`).join(', ')}.`, '');
  if (wb !== null) md.push(`Whole-body input: ${wb.note}.`, '');
  md.push('## Segments', '', '| segment | body part | reference frame | reference length (px) | rig length | proportion rig ÷ dancer (info) | frame 0 ratio |', '| --- | --- | --- | --- | --- | --- | --- |');
  for (const s of segmentInfo) md.push(`| ${s.part} | ${s.body_part} | ${s.ref_frame} | ${s.ref_length_px.toFixed(1)} | ${s.rig_length.toFixed(1)} | ${s.proportion_rig_vs_dancer.toFixed(3)} | ${s.frame0_ratio === null ? '-' : s.frame0_ratio.toFixed(3)} |`);
  md.push('', '## Retarget error over the whole dance', '');
  md.push(`Limb end: the posed rig's tip vs the pose's joint in the rig's world, ÷ the rig limb length. "Above rest" subtracts the joint's error on the most rest-like frame, frame ${restFrame} (t ${tf(restFrame)} s; every limb segment within ${(restDev * 100).toFixed(1)}% of its reference length).`, '');
  md.push('| joint | max | at frame | median | on the rest frame | above rest: max / median |', '| --- | --- | --- | --- | --- | --- |');
  for (const e of whole) md.push(`| ${e.joint} | ${e.max.toFixed(3)} | ${e.max_frame} (t ${tf(e.max_frame)} s) | ${e.median.toFixed(3)} | ${errRest.get(e.joint)!.toFixed(3)} | ${e.above_rest_max.toFixed(3)} / ${e.above_rest_median.toFixed(3)} |`);
  md.push('', `## Combined moments (${combined.length})`, '');
  combined.forEach((c, k) => {
    md.push(`### M${k + 1} — ${range(c.from, c.to)}`, '');
    md.push(`Body parts: ${groupsIn(c.members).join(', ')}. Reasons: ${REASONS.filter((r) => c.members.some((m) => m.reason === r)).join(', ')}.`, '');
    md.push('| reason | part | range | measured | why the retarget cannot express it |', '| --- | --- | --- | --- | --- |');
    for (const m of c.members) md.push(`| ${m.reason} | ${m.part} | ${range(m.from, m.to)} (${m.flagged} flagged) | ${measuredText(m.measured)} | ${WHY[m.reason]} |`);
    md.push('', '| joint | error max | at frame | median | above rest: max / median |', '| --- | --- | --- | --- | --- |');
    for (const e of errStats(c.from, c.to)) md.push(`| ${e.joint} | ${e.max.toFixed(3)} | ${e.max_frame} | ${e.median.toFixed(3)} | ${e.above_rest_max.toFixed(3)} / ${e.above_rest_median.toFixed(3)} |`);
    md.push('');
  });
  md.push(`## Moments per reason and part (${moments.length})`, '');
  md.push('| reason | part | body parts | range | measured | error max / median (above rest) |', '| --- | --- | --- | --- | --- | --- |');
  for (const m of moments) md.push(`| ${m.reason} | ${m.part} | ${m.groups.join(', ')} | ${range(m.from, m.to)} (${m.flagged} flagged) | ${measuredText(m.measured)} | ${errText(errStats(m.from, m.to))} |`);
  md.push('');
  writeFileSync(outMd, md.join('\n'));

  // --- console --------------------------------------------------------------
  console.log(`moments (v2): ${n} frames, ${moments.length} moment(s) per reason/part (${dropped} dropped, span under ${MIN_FRAMES} frames), ${combined.length} combined; rest frame ${restFrame}`);
  combined.forEach((c, k) => console.log(`  M${k + 1}  ${range(c.from, c.to)} [${groupsIn(c.members).join(', ')}] — ${c.members.map((m) => `${m.reason}:${m.part}`).join(' | ')}`));
  console.log(`  ERROR whole dance (max / median, above rest): ${errText(whole)}`);
  console.log(`  wrote ${outMd}, ${outJson}`);
}

try {
  main();
} catch (e) {
  if (e instanceof Refusal) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}
