/**
 * `rig-pose cloth` (rig-c/pose#34): measure a cloth track (`rig-c-cloth-track/0`)
 * from a built rig's posed skirt slots (Mode 1, `--rig`) or from isolated skirt
 * PNG frames beside a pose sequence (Mode 2, `--frames` + `--pose`), normalised
 * by the subject's own median hip width (`W_hip`), origin at its median mid-hip,
 * x right, y down.
 *
 * The per-window figures (lag, swing ratio, overshoot) reuse `compare.ts`'s
 * `clothFigures` (`gaussSmooth`, `gradient`, `xcorrLag`, `reversals`) so the
 * instrument and the grader run one implementation.
 */
import type { ClothArgs, ClothTrackDocument, ClothSwingWindow } from './cloth-types.ts';
import { Problems, Refusal } from './problems.ts';
import { planOutDirs, makeOutDirs } from './outdir.ts';
import { existsSync, statSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import type { Hold } from './retarget.ts';
import { holdLine } from './retarget.ts';
import { readMap } from './map.ts';
import { loadCompiledRig, measureRigCloth, measureFramesCloth } from './cloth-measure.ts';
import { readPoseSequence } from './pose.ts';
import { join } from 'node:path';
import type { Plate } from '@rig-c/core/plate';
import { readPlate } from '@rig-c/core/plate';
import { writeClothTrack } from './cloth-track.ts';
import { CLOTH_SPEC } from './compare.ts';

export type {
  ClothFrameRow, ClothSwingWindow, ClothTrackDocument, RigClothArgs, FramesClothArgs,
  ClothArgs, ClothPlant, SkirtPhysicsLinkParams, SkirtPhysicsGridEntry,
  FittedPhysicsConstraint, ClothFitWindowReport, ClothFitReport, ClothFitResult,
  ClothFitPlant, FitSkirtPhysicsOptions,
} from './cloth-types.ts';
export { measureSkirtTriangles, measureSkirtPlate } from './cloth-geometry.ts';
export { buildClothTrack, writeClothTrack } from './cloth-track.ts';
export { measureRigCloth, measureFramesCloth } from './cloth-measure.ts';
export { SKIRT_PHYSICS_GRID, SKIRT_SLOT_PATTERN, discoverSkirtPhysics, emitPhysicsTracks } from './cloth-physics.ts';
export { fitSkirtPhysics } from './cloth-fit.ts';

/** `rig-pose cloth` end to end: read inputs, measure, print `CLOTH` lines, write `rig-c-cloth-track/0`. */
export function runCloth(a: ClothArgs, say: (l: string) => void): ClothTrackDocument {
  const p = new Problems();
  const outDirs = planOutDirs([['--out', a.out]], p);
  if (a.kind === 'rig') {
    if (!existsSync(a.rig)) p.add('ARG_PATH', `--rig ${a.rig} does not exist`);
    if (!existsSync(a.map)) p.add('ARG_PATH', `--map ${a.map} does not exist`);
    else if (!statSync(a.map).isFile()) p.add('ARG_PATH', `--map ${a.map} is not a file`);
  } else {
    if (!existsSync(a.frames)) p.add('ARG_PATH', `--frames ${a.frames} does not exist`);
    else if (!statSync(a.frames).isDirectory()) p.add('ARG_PATH', `--frames ${a.frames} is not a directory`);
    if (!existsSync(a.pose)) p.add('ARG_PATH', `--pose ${a.pose} does not exist`);
    else if (!statSync(a.pose).isFile()) p.add('ARG_PATH', `--pose ${a.pose} is not a file`);
  }
  p.throwIfAny();

  let res: { doc: ClothTrackDocument; windows: ClothSwingWindow[]; holds?: Hold[] };
  if (a.kind === 'rig') {
    const map = readMap(readFileSync(a.map, 'utf8'), a.map);
    const loaded = loadCompiledRig(a.rig, p);
    try {
      res = measureRigCloth(loaded.doc, map, a.map, {
        rigWhere: a.rig,
        animation: a.animation,
        skirtSlots: a.skirtSlots,
        fps: a.fps,
        windows: a.windows,
      });
    } finally {
      loaded.cleanup?.();
    }
    say(`rig-pose cloth: ${res.doc.frames_count} frame(s) at ${res.doc.fps} fps from ${a.rig} (animation "${a.animation}", slot(s) ${a.skirtSlots.join(', ')}); median hip width ${res.doc.hipWidth.median.toFixed(3)} ${res.doc.hipWidth.unit}`);
  } else {
    const seq = readPoseSequence(readFileSync(a.pose, 'utf8'), a.pose);
    const allPngs = readdirSync(a.frames).filter((f) => /\.png$/i.test(f) && statSync(join(a.frames, f)).isFile()).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    const files = allPngs.length === seq.frames.length + 1 && allPngs.some((f) => /^(contact|sheet)\.png$/i.test(f))
      ? allPngs.filter((f) => !/^(contact|sheet)\.png$/i.test(f))
      : allPngs;
    if (files.length !== seq.frames.length) {
      throw new Refusal([{ code: 'CLOTH_FRAMES', text: `--frames ${a.frames} holds ${files.length} PNG file(s) and ${a.pose} ${seq.frames.length} frame(s); the frames are read one PNG per sequence frame, in file-name order` }]);
    }
    const plates: Array<{ name: string; plate: Plate }> = [];
    for (const [i, file] of files.entries()) {
      const path = join(a.frames, file);
      try {
        plates.push({ name: path, plate: readPlate(path) });
      } catch (e) {
        p.add('CLOTH_FRAMES', `${path} (frame ${i}): ${(e as Error).message}`);
      }
    }
    p.throwIfAny();
    const framesRes = measureFramesCloth(plates, seq, a.pose, a.frames, {
      person: a.person,
      alphaMin: a.alphaMin,
      windows: a.windows,
    });
    res = framesRes;
    say(`rig-pose cloth: ${res.doc.frames_count} frame(s) at ${res.doc.fps} fps from ${a.frames} + ${a.pose} (alpha ≥ ${a.alphaMin}); median hip width ${res.doc.hipWidth.median.toFixed(1)} ${res.doc.hipWidth.unit}`);
    const times = seq.frames.map((f) => f.t);
    for (const h of framesRes.holds) say(`  HOLD   ${holdLine(h, times)}`);
  }

  const hipXs = res.doc.frames.map((f) => f.hip_x);
  const hemXs = res.doc.frames.map((f) => f.hem_mid);
  const range = (xs: number[]) => (xs.length === 0 ? 0 : Math.max(...xs) - Math.min(...xs));
  say(`  CLOTH  hip_x range ${range(hipXs).toFixed(3)} hip widths, hem_mid range ${range(hemXs).toFixed(3)} hip widths`);
  for (const w of res.windows) {
    say(`  CLOTH  window ${w.name} ${w.t[0]}–${w.t[1]}s (frames ${w.frames[0]}–${w.frames[1]}): lag ${w.lag.toFixed(3)} frames (r=${w.xcorrPeak.toFixed(3)}), swing ${w.swingRatio === null ? '—' : w.swingRatio.toFixed(3)}, overshoot ${w.overshoot === null ? '—' : w.overshoot.toFixed(3)} (${w.strokes} strokes ≥ ${w.stroke} hip widths)`);
  }
  makeOutDirs(outDirs, say);
  writeFileSync(a.out, writeClothTrack(res.doc));
  say(`  wrote ${a.out} (${CLOTH_SPEC})`);
  return res.doc;
}
