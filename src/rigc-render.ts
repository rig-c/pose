import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isObject, parseJson, Refusal } from './problems.ts';

export interface MeshFolds {
  slot: string;
  attachment: string;
  /** Times (seconds) of the sampled frames on which the mesh folds. */
  times: number[];
}

function bad(path: string, reason: string): never {
  throw new Refusal([{ code: 'RIG_RENDER', text: `${path}: ${reason}` }]);
}

function read(path: string) {
  if (!lstatSync(path).isFile()) bad(path, 'expected a regular file directly in the render');
  const text = readFileSync(path, 'utf8');
  const doc = parseJson(text, path, 'RIG_RENDER');
  if (!isObject(doc)) bad(path, 'expected a render document');
  return { doc, text };
}

// The renderer writes one direct subdirectory per set. The report reads its
// parent frames.json and --render copies this directory, so never follow links.
function renderSet(out: string, animation: string, fps: number) {
  if (!lstatSync(out).isDirectory()) bad(out, 'expected a render directory');
  const path = join(out, 'frames.json');
  const { doc } = read(path);
  if (doc.spec !== 'rigc-frames/1' || !Array.isArray(doc.sets)) bad(path, 'expected rigc-frames/1 with sets');
  const matches: unknown[] = doc.sets.filter((s: unknown) => isObject(s) && s.animation === animation);
  const set = matches[0];
  if (matches.length !== 1 || !isObject(set)) bad(path, `expected one set for "${animation}", found ${matches.length}`);
  const { dir, sampled } = set;
  if (typeof dir !== 'string' || !dir || dir === '.' || dir === '..' || /[/\\\0]/.test(dir)) {
    bad(path, `expected a direct set directory, received ${JSON.stringify(dir)}`);
  }
  if (set.fps !== fps || !(fps > 0) || !Number.isFinite(fps) || typeof sampled !== 'number' || !Number.isSafeInteger(sampled) || sampled <= 0) {
    bad(path, `"${animation}" has fps ${set.fps}, sampled ${sampled}, expected ${fps} fps and a positive frame count`);
  }
  const frames = join(resolve(out), dir);
  if (!lstatSync(frames).isDirectory()) bad(frames, 'expected a frame-set directory');
  return { frames, sampled, doc };
}

function sidecar(frames: string, kind: 'seam' | 'folds', animation: string, fps: number) {
  const path = join(frames, `${kind}.json`);
  const { doc, text } = read(path);
  if (doc.spec !== `rigc-${kind}/1` || doc.animation !== animation || doc.fps !== fps) {
    bad(path, `expected rigc-${kind}/1 for "${animation}" at ${fps} fps, received ${doc.spec} for "${doc.animation}" at ${doc.fps} fps`);
  }
  return { path, doc, text };
}

export function readFolds(out: string, animation: string, fps: number) {
  const { frames, sampled } = renderSet(out, animation, fps);
  const { doc, path } = sidecar(frames, 'folds', animation, fps);
  if (!Array.isArray(doc.meshes)) bad(path, 'expected a meshes array');
  const meshes: MeshFolds[] = [];
  doc.meshes.forEach((m: unknown, i) => {
    if (!isObject(m) || typeof m.slot !== 'string' || typeof m.attachment !== 'string' || !Array.isArray(m.frames)) {
      bad(path, `meshes[${i}] must name a slot, attachment and frames array`);
    }
    let previous = -1;
    const times = m.frames.map((f: unknown, j) => {
      if (!isObject(f) || typeof f.index !== 'number' || !Number.isInteger(f.index) || f.index <= previous || f.index >= sampled
        || typeof f.time !== 'number' || !Number.isFinite(f.time) || f.time < 0) {
        bad(path, `meshes[${i}].frames[${j}] must have an increasing index below ${sampled} and finite nonnegative time, received ${JSON.stringify(f)}`);
      }
      previous = f.index;
      return f.time;
    });
    if (times.length) meshes.push({ slot: m.slot, attachment: m.attachment, times });
  });
  return { frames, meshes };
}

export function readSeam(out: string, animation: string, fps: number) {
  const { frames, doc } = renderSet(out, animation, fps);
  const { path, text } = sidecar(frames, 'seam', animation, fps);
  return { seam: { text, path }, frames: doc };
}
