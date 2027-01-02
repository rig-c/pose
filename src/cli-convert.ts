import { accessSync, constants, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { need } from './cli-values.ts';
import { makeOutDirs, planOutDirs } from './outdir.ts';
import { convertCoco17, writePoseSequence } from './pose.ts';
import { Problems, Refusal } from './problems.ts';

export function convertPath<T>(flag: '--coco' | '--out', path: string, io: () => T): T {
  try {
    return io();
  } catch (e) {
    if (!(e instanceof Error) || !('code' in e)) throw e;
    throw new Refusal([{ code: 'ARG_PATH', text: `${flag} ${path} — ${e.message}` }]);
  }
}

export function checkConvertPaths(input: string, out: string, p: Problems): void {
  const source = convertPath('--coco', input, () => statSync(input, { bigint: true }));
  if (!source.isFile()) p.add('ARG_PATH', `--coco ${input} is not a regular file`);
  const target = convertPath('--out', out, () => statSync(out, { bigint: true, throwIfNoEntry: false }));
  if (target === undefined) return;
  if (!target.isFile()) {
    p.add('ARG_PATH', `--out ${out} is not a regular file`);
    return;
  }
  const same = source.ino !== 0n
    ? source.dev === target.dev && source.ino === target.ino
    : convertPath('--coco', input, () => realpathSync(input)) === convertPath('--out', out, () => realpathSync(out));
  if (same) {
    p.add('ARG_PATH', `--out ${out} aliases --coco ${input}; choose a distinct output file`);
    return;
  }
  convertPath('--out', out, () => accessSync(out, constants.W_OK));
}

export function runConvertFromFlags(f: Map<string, string>, say: (line: string) => void): void {
  const input = need(f, 'coco');
  const out = need(f, 'out');
  const p = new Problems();
  const outDirs = convertPath('--out', out, () => planOutDirs([['--out', out]], p));
  p.throwIfAny();
  checkConvertPaths(input, out, p);
  p.throwIfAny();
  const source = convertPath('--coco', input, () => readFileSync(input, 'utf8'));
  const seq = convertCoco17(source, input);
  const bytes = writePoseSequence(seq);
  convertPath('--out', out, () => {
    makeOutDirs(outDirs, say);
    writeFileSync(out, bytes);
  });
  say(`rig-pose convert: ${seq.frames.length} frame(s) of COCO-17 → body-18; wrote ${out}`);
}
