import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isObject, parseJson, Refusal } from './problems.ts';

/** One declared neighbour pair: two part names, each drawn by the slot of its name. */
export interface SeamPair {
  /** `"<a>|<b>"`, the form rigc and @rig-c/parts name a pair by. */
  pair: string;
  a: string;
  b: string;
  /** Where it was declared: `config.limbs.<limb> segment <n>, joint "<joint>"`, once per declaration. */
  declared: string[];
}

const PARTS_SPEC = 'PARTS_JSON';

/** `--parts`: a `parts.json`, or a directory holding one. */
export function partsPath(path: string): string {
  if (!existsSync(path)) throw new Refusal([{ code: 'ARG_PATH', text: `--parts ${path} does not exist` }]);
  if (statSync(path).isDirectory()) {
    const file = join(path, 'parts.json');
    if (!existsSync(file)) throw new Refusal([{ code: 'ARG_PATH', text: `--parts ${path} is a directory with no parts.json (@rig-c/parts writes it to <out>/, beside rig/)` }]);
    return file;
  }
  return path;
}

/**
 * The neighbour pairs `parts.json` declares, in its limbs' order: each limb's
 * consecutive segments by `segment`. A record that is not one is refused by
 * name; a part with no `limb` declares nothing.
 */
export function readSeamPairs(text: string, path: string): SeamPair[] {
  const doc = parseJson(text, path, PARTS_SPEC);
  if (!isObject(doc) || !Array.isArray(doc.parts)) throw new Refusal([{ code: PARTS_SPEC, text: `${path} is not @rig-c/parts' parts.json: it has no "parts" array` }]);
  const problems: Array<{ code: string; text: string }> = [];
  const limbs = new Map<string, Array<{ part: string; segment: number; joint: string | undefined }>>();
  doc.parts.forEach((p: unknown, i: number) => {
    if (!isObject(p) || typeof p.name !== 'string' || p.name === '') {
      problems.push({ code: PARTS_SPEC, text: `${path} parts[${i}]: expected a record with a "name" string` });
      return;
    }
    if (p.limb === undefined) return;
    const l = p.limb;
    if (!isObject(l) || typeof l.name !== 'string' || !Number.isSafeInteger(l.segment) || (l.segment as number) < 0 || (l.joint !== undefined && typeof l.joint !== 'string')) {
      problems.push({ code: PARTS_SPEC, text: `${path} parts[${i}] ("${p.name}") limb: expected { name: string, segment: integer ≥ 0, joint?: string }, found ${JSON.stringify(l)}` });
      return;
    }
    const segs = limbs.get(l.name) ?? [];
    if (segs.some((s) => s.segment === l.segment)) problems.push({ code: PARTS_SPEC, text: `${path} parts[${i}] ("${p.name}"): limb "${l.name}" segment ${String(l.segment)} is already part "${segs.find((s) => s.segment === l.segment)!.part}"` });
    segs.push({ part: p.name, segment: l.segment as number, joint: l.joint as string | undefined });
    limbs.set(l.name, segs);
  });
  if (problems.length > 0) throw new Refusal(problems);
  const out: SeamPair[] = [];
  for (const [limb, segs] of limbs) {
    segs.sort((x, y) => x.segment - y.segment);
    for (let i = 1; i < segs.length; i++) {
      const [up, low] = [segs[i - 1]!, segs[i]!];
      const declared = `config.limbs.${limb} segment ${low.segment}${low.joint === undefined ? '' : `, joint "${low.joint}"`}`;
      const hit = out.find((x) => (x.a === up.part && x.b === low.part) || (x.a === low.part && x.b === up.part));
      if (hit !== undefined) hit.declared.push(declared);
      else out.push({ pair: `${up.part}|${low.part}`, a: up.part, b: low.part, declared: [declared] });
    }
  }
  return out;
}
