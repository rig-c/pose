import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ROOT, CLI, SLOW, made, tempDir, setupRunRef, type RefRunOutput, runReference } from './gate-fixture.ts';
import { parseTrackClaims, diffReferenceTracks } from './gate-claims.ts';
import { installGateBase, withGateBase } from './gate-base.ts';

afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('#208: two-reference regression gate and standing continuity assertions with mutants', () => {
  test('#375 & #410: optional base absence is SKIP; GATE_BASE_REF extracts a separate origin snapshot and catches a planted track change; a missing or self base fails by name', () => {
    withGateBase((cli) => expect(cli).toBeUndefined(), {});
    expect(() => withGateBase(() => {}, { cli: join(tempDir(), 'missing.ts') })).toThrow('GATE_BASE_UNAVAILABLE');
    expect(() => withGateBase(() => {}, { cli: CLI })).toThrow('no self-comparison');
    expect(() => withGateBase(() => {}, { baseRepo: join(tempDir(), 'missing-repo'), baseRef: 'refs/heads/main' })).toThrow('GATE_BASE_UNAVAILABLE');
    expect(() => withGateBase(() => {}, { baseRepo: '', baseRef: 'refs/heads/main' })).toThrow('GATE_BASE_UNAVAILABLE');

    const originRepo = join(tempDir(), 'origin-repo');
    mkdirSync(originRepo, { recursive: true });
    cpSync(join(ROOT, 'src'), join(originRepo, 'src'), { recursive: true });
    cpSync(join(ROOT, 'cli.ts'), join(originRepo, 'cli.ts'));
    cpSync(join(ROOT, 'package.json'), join(originRepo, 'package.json'));
    cpSync(join(ROOT, 'bun.lock'), join(originRepo, 'bun.lock'));
    expect(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: originRepo }).status).toBe(0);
    expect(spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: originRepo }).status).toBe(0);
    expect(spawnSync('git', ['config', 'user.name', 'test'], { cwd: originRepo }).status).toBe(0);
    expect(spawnSync('git', ['add', '.'], { cwd: originRepo }).status).toBe(0);
    expect(spawnSync('git', ['commit', '-q', '-m', 'base snapshot'], { cwd: originRepo }).status).toBe(0);

    expect(() => withGateBase(() => {}, { baseRepo: originRepo, baseRef: 'refs/heads/missing' })).toThrow('GATE_BASE_UNAVAILABLE');

    let extractedCLI = '';
    withGateBase((baseCLI, claims) => {
      expect(baseCLI).toBeDefined();
      extractedCLI = baseCLI!;
      expect(existsSync(extractedCLI)).toBe(true);
      expect(resolve(extractedCLI)).not.toBe(resolve(CLI));
      expect(claims).toBe('Claim-Track: run hip.translate 2 #410');
      const snapshot = resolve(extractedCLI, '..');
      const baseDependency = join(snapshot, 'node_modules', '@rig-c', 'core', 'package.json');
      expect(realpathSync(baseDependency).startsWith(`${snapshot}/node_modules/`)).toBe(true);
      expect(realpathSync(join(snapshot, 'node_modules', '.bin', 'rigc')).startsWith(`${snapshot}/node_modules/`)).toBe(true);
      expect(readFileSync(join(snapshot, 'bun.lock'), 'utf8')).toBe(readFileSync(join(originRepo, 'bun.lock'), 'utf8'));
      console.log('GATE_BASE_ISOLATION control: separate snapshot dependency installed offline from identical fixture manifest and lock; frozen lock bytes unchanged');

      const baseOut = runReference(setupRunRef(tempDir()), extractedCLI);
      const planted: RefRunOutput = { ...baseOut, tracks: structuredClone(baseOut.tracks) };
      const hip = planted.tracks.find((t) => t.bone === 'hip' && t.property === 'translate')!;
      (hip.keys[2]!.v as number[])[1]! += 1.5;

      const unclaimed = diffReferenceTracks(baseOut, planted, []);
      expect(unclaimed.failures.some((f) => f.includes('GATE_UNCLAIMED_TRACK: run track "hip.translate"'))).toBe(true);
      const claimed = diffReferenceTracks(baseOut, planted, parseTrackClaims(claims));
      expect(claimed.failures).toEqual([]);
      console.log(`GATE_BASE_TRACK_MUTANT: ${unclaimed.failures.join('; ')}; exact frame claim accepted with ${claimed.failures.length} findings`);
    }, { baseRepo: originRepo, baseRef: 'refs/heads/main', body: 'Claim-Track: run hip.translate 2 #410', dependencyFixture: ROOT });
    expect(existsSync(extractedCLI)).toBe(false);
  }, SLOW);

  test('#467: missing or inconsistent base dependencies refuse instead of borrowing the candidate installation', () => {
    const tree = tempDir();
    cpSync(join(ROOT, 'package.json'), join(tree, 'package.json'));
    expect(() => installGateBase(tree)).toThrow('requires its own package.json and Bun lockfile');
    cpSync(join(ROOT, 'bun.lock'), join(tree, 'bun.lock'));
    const pkg = JSON.parse(readFileSync(join(tree, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    // This dependency exists in the candidate but disagrees with the snapshot's lock.
    pkg.dependencies['@rig-c/core'] = '0.0.0';
    writeFileSync(join(tree, 'package.json'), JSON.stringify(pkg));
    expect(() => installGateBase(tree, ROOT)).toThrow('dependency fixture manifest or lock differs from the base');
    expect(existsSync(join(tree, 'node_modules', '@rig-c', 'core'))).toBe(false);
    console.log('GATE_BASE_ISOLATION mutant: missing lock and mismatched dependency refused; candidate dependency not borrowed');
  }, SLOW);

});
