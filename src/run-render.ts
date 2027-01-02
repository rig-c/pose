import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Refusal } from './problems.ts';
import { reportRenderDomain } from './report.ts';
import { attachmentBones, folds, seamRender } from './rigc.ts';
import { projectSeams, readSeamDoc, seamLines, type SeamPair } from './seams.ts';
import { chainsMoving, uncoveredFolds } from './switch.ts';
import type { GatedMotion } from './run-gate.ts';
import type { RunInputs } from './run-inputs.ts';
import type { SolvedPose } from './run-solve.ts';

export function readRender(inputs: RunInputs, solved: SolvedPose, gated: GatedMotion, scratch: string, say: (line: string) => void) {
  const { a, map, seamDecl, input } = inputs;
  const { rest, r, slots } = solved;
  const { doc, g1 } = gated;
  const dts = r.times.slice(1).map((t, i) => t - r.times[i]!).sort((x, y) => x - y);
  const fps = dts.length === 0 ? 12 : Math.max(1, Math.min(60, Math.round(1 / dts[dts.length >> 1]!)));
  // A rig that draws nothing (bones only) has nothing to fold, and rigc's render refuses it.
  const f = doc.slots.length === 0 ? { run: { args: [], status: 0, out: '' }, meshes: [], frames: '' } : folds(g1.build, a.name, join(scratch, 'folds'), fps);
  if (doc.slots.length === 0) say('  FOLD   the rig has no slots, so it draws nothing to fold; not measured');
  else if (f.meshes === null) say(`  FOLD   rigc render --folds did not read (exit ${f.run.status}); folds not measured`);
  else if (f.meshes.length === 0) say(`  FOLD   rigc render --folds at ${fps} fps: no mesh folds`);
  else for (const m of f.meshes) say(`  FOLD   mesh "${m.attachment}" (slot "${m.slot}") folds on ${m.times.length} frame(s) at ${fps} fps: t=${spans(m.times, 1 / fps)}`);
  const uncovered = f.meshes === null ? null : uncoveredFolds(f.meshes, r.shown, r.times, slots, (slot, att) => chainsMoving(attachmentBones(doc, slot, att), rest, map));
  if (uncovered !== null && (map.alternates.length > 0 || (r.face?.sets?.length ?? 0) > 0 || (r.body?.sets?.length ?? 0) > 0)) {
    for (const u of uncovered) say(`  UNCOVERED mesh "${u.attachment}" (slot "${u.slot}"; chains ${u.chains.length === 0 ? 'none' : u.chains.join(', ')}) folds with no switch covering it on ${u.times.length} frame(s): t=${spans(u.times, 1 / fps)}`);
  }

  // #216: the seam reading over the declared neighbour pairs — a reading, never a gate.
  const seamRead = readSeams(seamDecl, input.rig, doc.slots.map((s) => s.name), g1.build, a.name, join(scratch, 'seams'), fps);
  for (const l of seamRead.lines) say(`  SEAM   ${l}`);
  return { f, uncovered, seamRead };
}

function spans(ts: number[], step: number): string {
  const out: string[] = [];
  let s = ts[0]!;
  let e = s;
  for (const t of ts.slice(1)) {
    if (t - e <= step * 1.5) e = t;
    else {
      out.push(s === e ? s.toFixed(3) : `${s.toFixed(3)}–${e.toFixed(3)}`);
      s = e = t;
    }
  }
  out.push(s === e ? s.toFixed(3) : `${s.toFixed(3)}–${e.toFixed(3)}`);
  return out.join(', ');
}

/**
 * #216: the seam reading end to end — the declared pairs, each pair whose part
 * has no slot of its name left unread (rigc would refuse the whole render for
 * it), one `rigc render --seam` over the rest, and its projection. Whatever it
 * finds, or fails to read, it says so and refuses nothing.
 */
function readSeams(decl: { path: string; pairs: SeamPair[] } | null, rig: string, slotNames: string[], build: string, animation: string, dir: string, fps: number): ReturnType<typeof projectSeams> & { lines: string[]; frames: unknown } {
  if (decl === null || decl.pairs.length === 0) {
    let why: string;
    if (decl !== null) why = `${decl.path} holds no limb segment below another (a part's "limb" record), so it declares no pair`;
    else {
      // @rig-c/parts writes rig/ and parts.json side by side under its --out; a rig spec itself carries no pair.
      const home = dirname(dirname(rig));
      why = `a rig spec carries none and no --parts was named${existsSync(join(home, 'parts.json')) ? ` (${home} holds parts.json: --parts ${home} reads its limbs)` : ''}`;
    }
    return { seams: [], seamPairs: [], frames: null, lines: [`no neighbour pair declared — ${why}; seams: []`] };
  }
  const have = new Set(slotNames);
  const unread = new Map<string, string>();
  for (const p of decl.pairs) {
    const missing = [p.a, p.b].filter((n) => !have.has(n));
    if (missing.length > 0) unread.set(p.pair, `${missing.map((n) => `part "${n}"`).join(' and ')} has no slot of its name in the rig (a part is drawn by the slot of its name)`);
  }
  const toRead = decl.pairs.filter((p) => !unread.has(p.pair));
  let rows: ReturnType<typeof readSeamDoc> = [];
  let frames: unknown = null;
  if (toRead.length > 0) {
    const s = seamRender(build, animation, dir, fps, toRead.map((p) => [p.a, p.b] as const));
    let why: string | null = null;
    if (s.seam === null) {
      const said = s.run.out.split('\n').map((l) => l.trim()).find((l) => l.startsWith('rigc: ') && !l.startsWith('rigc: wrote'));
      why = `rigc render --seam did not read (exit ${s.run.status})${said === undefined ? '' : `: ${said}`}`;
    } else {
      try {
        rows = readSeamDoc(s.seam.text, s.seam.path);
        frames = s.frames;
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        why = e.message;
      }
    }
    if (why !== null) for (const p of toRead) unread.set(p.pair, why);
  }
  const projected = projectSeams(decl.pairs, rows, unread);
  return { ...projected, frames, lines: seamLines(projected, fps) };
}

export function readRenderDomain(f: { meshes: unknown; frames: string }, seamFrames: unknown, hasSlots: boolean, animation: string) {
  if (f.meshes !== null && hasSlots) {
    if (f.frames === '') {
      throw new Refusal([{ code: 'RENDER_FRAMES', text: 'render frames directory is empty; cannot read frames.json' }]);
    }
    const framesPath = join(f.frames, '..', 'frames.json');
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(framesPath, 'utf8'));
    } catch (err) {
      throw new Refusal([{ code: 'RENDER_FRAMES', text: `failed to read render frames metadata ${framesPath}: ${err instanceof Error ? err.message : String(err)}` }]);
    }
    return reportRenderDomain(parsed, animation);
  }
  return seamFrames === null ? null : reportRenderDomain(seamFrames, animation);
}
