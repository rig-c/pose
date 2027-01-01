import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { planOutDirs } from './outdir.ts';
import { isObject, parseJson, Problems, Refusal } from './problems.ts';
import { PROVENANCE_FILE } from './provenance.ts';
import type { RunInputs } from './run-inputs.ts';

// Keep the spelling as well as the target: removing a directory can unlink
// an input symlink even when the file it points to lives elsewhere.
const key = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
function location(flag: string, path: string) {
  const label = `${flag} ${path}`;
  try {
    const absolute = resolve(path);
    let parent = absolute;
    while (!lstatSync(parent, { throwIfNoEntry: false }) && dirname(parent) !== parent) parent = dirname(parent);
    // Resolve the existing prefix even for two as-yet unwritten files. A
    // dangling link has no stable target here and must not be followed later.
    const real = join(realpathSync(parent), absolute.slice(parent.length));
    const stat = parent === absolute ? statSync(absolute, { bigint: true }) : undefined;
    return { label, path: key(absolute), real: key(real), stat };
  } catch (error) {
    throw new Refusal([{ code: 'ARG_PATH', text: `${label} cannot be resolved to a stable path: ${String(error)}` }]);
  }
}
type Location = ReturnType<typeof location>;

function same(a: Location, b: Location) {
  return a.path === b.path || a.real === b.real ||
    (a.stat !== undefined && b.stat !== undefined && a.stat.ino !== 0n && a.stat.dev === b.stat.dev && a.stat.ino === b.stat.ino);
}
function contains(dir: Location, entry: Location) {
  return same(dir, entry) || entry.path.startsWith(join(dir.path, sep)) || entry.real.startsWith(join(dir.real, sep));
}

/** Check the order in which retarget replaces directories and publishes files.
 * The build comes first. Motion and camera precede render cleanup. The report
 * comes last. A motion inside the build is valid unless it replaces a build file.
 */
export function assertRunPaths(inputs: RunInputs, images: readonly string[] = [], pages: readonly string[] = []) {
  const { a, input, report, layout, seamDecl, shoulder } = inputs;
  const p = new Problems();
  const sets = join(dirname(input.rig), 'sets.json');
  const sources: Location[] = [];
  for (const [flag, file] of [
    ['--rig', input.rig], ['--base-motion', input.motion], ['--map', a.map], ['--pose', a.pose],
    ['--merge', a.merge], ['--contact-keys', a.contactKeysFile], ['--cloth-track', a.clothTrackFile],
    ['--parts', seamDecl?.path], ['layout', layout?.path], ['sets', existsSync(sets) ? sets : undefined],
  ] as const) if (file != null) sources.push(location(flag, file));
  for (const file of shoulder?.snapshots ?? []) sources.push(location('--shoulder-lift', file.file));
  for (const file of images) sources.push(location('rig image', file));

  const build = a.build === undefined ? null : location('--build', a.build);
  const render = a.render === undefined ? null : location('--render', a.render);
  const motion = location('--out', a.out), measurement = location('--report', report);
  const beforeRender = [motion];
  if (a.camera !== undefined) beforeRender.push(location('--camera', a.camera));
  const files = [motion, measurement, ...beforeRender.slice(1)];
  const conflict = (to: Location, other: Location) =>
    p.add('ARG_PATH', `${to.label} conflicts with ${other.label}; use distinct paths that preserve all inputs and outputs`);

  for (const dir of [build, render]) {
    if (dir === null) continue;
    if (dir.stat && !dir.stat.isDirectory()) p.add('ARG_PATH', `${dir.label} must name a directory`);
    for (const src of sources) if (contains(dir, src)) conflict(dir, src);
    for (const file of files) if (contains(file, dir)) conflict(file, dir);
  }
  for (const [i, file] of files.entries()) {
    if (file.stat && !file.stat.isFile()) p.add('ARG_PATH', `${file.label} must name a regular file`);
    for (const src of sources) if (same(file, src)) conflict(file, src);
    for (const prev of files.slice(0, i)) if (contains(prev, file) || contains(file, prev)) conflict(file, prev);
  }
  if (render !== null) {
    for (const file of beforeRender) if (contains(render, file)) conflict(render, file);
    if (build !== null && contains(render, build)) conflict(render, build);
  }
  if (a.build !== undefined) {
    for (const name of [PROVENANCE_FILE, 'skeleton.json', 'skeleton.atlas', 'skeleton.model.json', ...pages]) {
      const artifact = location('--build', join(a.build, name));
      for (const file of files) if (contains(artifact, file) || contains(file, artifact)) conflict(file, artifact);
      if (render !== null && (contains(render, artifact) || contains(artifact, render))) conflict(render, artifact);
    }
  }
  p.throwIfAny();
}

/** The gated model records original image paths relative to its build and
 * separately names the pages copied by --copy-images. Both matter here. */
export function checkGatedPaths(inputs: RunInputs, build: string, pages: readonly { name: string }[] | null, frames: string) {
  const { a, report } = inputs;
  const images = new Set<string>();
  if (pages?.length) {
    const model = join(build, 'skeleton.model.json');
    const raw: unknown = parseJson(readFileSync(model, 'utf8'), model, 'RIG_GATE');
    if (!isObject(raw) || !Array.isArray(raw.images)) {
      throw new Refusal([{ code: 'RIG_GATE', text: `${model} must list the source images before output writes` }]);
    }
    for (const image of raw.images) {
      if (!isObject(image) || typeof image.page !== 'string') {
        throw new Refusal([{ code: 'RIG_GATE', text: `${model} has an image missing its source page path` }]);
      }
      images.add(resolve(build, image.page));
    }
  }
  assertRunPaths(inputs, [...images], pages?.map(page => page.name));
  if (a.render !== undefined && frames !== '') {
    const dir = location('--render', a.render), file = location('--report', report);
    if (contains(dir, file) && existsSync(join(frames, relative(dir.real, file.real)))) {
      throw new Refusal([{ code: 'ARG_PATH', text: `${file.label} would replace a file in ${dir.label}; use a distinct report path` }]);
    }
  }
}

export function refreshBuildDirs({ a, report, makeDirs }: RunInputs) {
  // A nested destination may have existed at preflight and been removed
  // when replacing the build. Re-plan missing parents before writing.
  const paths = new Problems();
  for (const [dir, flags] of planOutDirs([['--out', a.out], ['--report', report], ['--camera', a.camera]], paths)) {
    if (!makeDirs.has(dir)) makeDirs.set(dir, flags);
  }
  paths.throwIfAny();
}
