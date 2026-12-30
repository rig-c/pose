import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ROOT, CLI } from './gate-fixture.ts';

interface GateBaseInput {
  cli?: string;
  baseSha?: string;
  headSha?: string;
  body?: string;
  baseRepo?: string;
  baseRef?: string;
  /** Test-only dependency seed for a synthetic origin with byte-identical manifest and lock. */
  dependencyFixture?: string;
}

const DEFAULT_BASE_REPO = 'https://github.com/rig-c/pose.git';

/** Historical sources run with their own frozen dependencies, outside the candidate's ancestors. */
export function installGateBase(tree: string, dependencyFixture?: string): void {
  const manifest = join(tree, 'package.json');
  const lock = ['bun.lock', 'bun.lockb'].map((name) => join(tree, name)).find(existsSync);
  if (!existsSync(manifest) || lock === undefined) {
    throw new Error('GATE_BASE_UNAVAILABLE: base snapshot requires its own package.json and Bun lockfile');
  }
  const hash = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');
  const before = [hash(manifest), hash(lock)];
  if (dependencyFixture !== undefined) {
    // The synthetic origin is copied from this same source and lock. Keep its
    // default-suite control offline; a historical base cannot borrow these bytes.
    const fixtureLock = join(dependencyFixture, lock.endsWith('bun.lockb') ? 'bun.lockb' : 'bun.lock');
    if (hash(join(dependencyFixture, 'package.json')) !== before[0] || hash(fixtureLock) !== before[1]) {
      throw new Error('GATE_BASE_UNAVAILABLE: dependency fixture manifest or lock differs from the base');
    }
    cpSync(join(dependencyFixture, 'node_modules'), join(tree, 'node_modules'), {
      recursive: true, verbatimSymlinks: true,
      filter: (source) => source !== join(dependencyFixture, 'node_modules', '.cache'),
    });
  }
  const install = spawnSync(process.execPath, [
    'install', '--frozen-lockfile', '--ignore-scripts', ...(dependencyFixture === undefined ? [] : ['--offline']),
  ], {
    cwd: tree, encoding: 'utf8', timeout: 45_000,
    env: {
      ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: '1',
      BUN_INSTALL_CACHE_DIR: join(tree, '.gate-cache', 'bun'),
      npm_config_cache: join(tree, '.gate-cache', 'npm'),
    },
  });
  if (install.status !== 0) {
    throw new Error(`GATE_BASE_UNAVAILABLE: base frozen dependency install failed (exit ${install.status}): ${install.error ?? ''} ${install.stdout} ${install.stderr}`);
  }
  if (hash(manifest) !== before[0] || hash(lock) !== before[1]) {
    throw new Error('GATE_BASE_UNAVAILABLE: frozen install changed the base manifest or lockfile');
  }
  writeFileSync(join(tree, 'node_modules', '.metadata_never_index'), '');
  const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { dependencies?: Record<string, string> };
  const identities = Object.entries(pkg.dependencies ?? {}).map(([name, range]) => {
    const installed = join(tree, 'node_modules', name, 'package.json');
    if (!existsSync(installed)) throw new Error(`GATE_BASE_UNAVAILABLE: base dependency "${name}" was not installed in its snapshot`);
    const dep = JSON.parse(readFileSync(installed, 'utf8')) as { name: string; version: string };
    return `${name}@${range} -> ${dep.name}@${dep.version} (package sha256 ${hash(installed)})`;
  });
  console.log(`GATE_BASE_DEPENDENCIES: manifest sha256 ${before[0]}; lock sha256 ${before[1]}; ${identities.join('; ')}`);
}

/** A missing optional base is SKIP; a requested base that cannot be read is red. */
export function withGateBase<T>(read: (cli: string | undefined, claims: string) => T, input: GateBaseInput = {
  cli: process.env.GATE_BASE_CLI, baseSha: process.env.GATE_BASE_SHA,
  headSha: process.env.GATE_HEAD_SHA, body: process.env.GATE_PR_BODY,
  baseRepo: process.env.GATE_BASE_REPO, baseRef: process.env.GATE_BASE_REF,
}): T {
  const body = input.body ?? '';
  const cli = input.cli?.trim() ?? '';
  if (cli.length > 0) {
    // An explicit source snapshot is the adapter for runners without .git.
    // Supply commit-message claims via GATE_PR_BODY when using that adapter.
    if (!existsSync(cli) || resolve(cli) === resolve(CLI)) {
      throw new Error('GATE_BASE_UNAVAILABLE: GATE_BASE_CLI must name an existing, separate base CLI; no self-comparison');
    }
    console.log('GATE_BASE: comparing all references against the explicit GATE_BASE_CLI snapshot');
    return read(cli, body);
  }
  const baseSha = input.baseSha?.trim() ?? '';
  const baseRef = input.baseRef?.trim() ?? '';
  const hasGit = existsSync(join(ROOT, '.git'));
  if (baseRef.length > 0 || (!hasGit && baseSha.length > 0)) {
    const repo = (input.baseRepo ?? process.env.GATE_BASE_REPO ?? DEFAULT_BASE_REPO).trim();
    const ref = baseSha || baseRef;
    if (repo.length === 0) {
      throw new Error('GATE_BASE_UNAVAILABLE: GATE_BASE_REPO must be non-empty');
    }
    const tree = mkdtempSync(join(tmpdir(), 'rig-pose-gate-base-'));
    try {
      const init = spawnSync('git', ['init', '-q'], { cwd: tree, encoding: 'utf8' });
      if (init.status !== 0) {
        throw new Error(`GATE_BASE_UNAVAILABLE: cannot initialize base snapshot in ${tree}: ${init.stderr}`);
      }
      const fetch = spawnSync('git', ['fetch', '--depth', '1', '--no-tags', '--', repo, ref], {
        cwd: tree,
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      });
      if (fetch.status !== 0) {
        throw new Error(`GATE_BASE_UNAVAILABLE: cannot fetch base ${ref} from ${repo}: ${fetch.stderr}`);
      }
      const checkout = spawnSync('git', ['checkout', '-q', 'FETCH_HEAD'], { cwd: tree, encoding: 'utf8' });
      if (checkout.status !== 0) {
        throw new Error(`GATE_BASE_UNAVAILABLE: cannot checkout base ${ref} from ${repo}: ${checkout.stderr}`);
      }
      rmSync(join(tree, '.git'), { recursive: true, force: true });
      installGateBase(tree, input.dependencyFixture);
      return withGateBase(read, { cli: join(tree, 'cli.ts'), body });
    } finally {
      rmSync(tree, { recursive: true, force: true });
    }
  }
  if (baseSha.length === 0) {
    console.log('GATE_BASE_UNAVAILABLE: track comparison SKIP (no GATE_BASE_SHA or GATE_BASE_CLI); continuity and support height are still measured');
    return read(undefined, body);
  }
  const headSha = input.headSha?.trim() || 'HEAD';
  const mb = spawnSync('git', ['merge-base', baseSha, headSha], { cwd: ROOT, encoding: 'utf8' });
  if (mb.status !== 0 || !/^[a-f0-9]{40,64}$/.test(mb.stdout.trim())) {
    throw new Error(`GATE_BASE_UNAVAILABLE: cannot resolve merge base of ${baseSha} and ${headSha}; no track comparison: ${mb.stderr}`);
  }
  const mergeBase = mb.stdout.trim();
  const log = spawnSync('git', ['log', '--format=%B', `${mergeBase}..${headSha}`], { cwd: ROOT, encoding: 'utf8' });
  if (log.status !== 0) throw new Error(`GATE_BASE_UNAVAILABLE: cannot read claims for ${mergeBase}..${headSha}: ${log.stderr}`);
  const tree = mkdtempSync(join(tmpdir(), 'rig-pose-gate-base-'));
  try {
    const archive = spawnSync('git', ['archive', '--format=tar', mergeBase], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
    if (archive.status !== 0) throw new Error(`GATE_BASE_UNAVAILABLE: cannot archive base ${mergeBase}: ${archive.stderr.toString()}`);
    const tar = spawnSync('tar', ['-x', '-C', tree], { input: archive.stdout, encoding: 'utf8' });
    const baseCLI = join(tree, 'cli.ts');
    if (tar.status !== 0 || !existsSync(baseCLI)) throw new Error(`GATE_BASE_UNAVAILABLE: base ${mergeBase} extraction has no usable CLI: ${tar.stderr}`);
    installGateBase(tree);
    console.log(`GATE_BASE: comparing all references against merge base ${mergeBase}`);
    return read(baseCLI, `${body}\n${log.stdout}`);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
}
