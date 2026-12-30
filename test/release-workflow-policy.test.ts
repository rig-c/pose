import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { text, type Workflow } from './release-workflow-fixture.ts';

test('tag-only publication keeps trusted-publisher identity and confirmation isolation', () => {
  const wf = Bun.YAML.parse(text) as {
    on: { push: { tags: string[]; branches?: string[] }; workflow_dispatch: { inputs: Record<string, { required: boolean; type?: string; default?: unknown }> } };
    permissions: Record<string, string>;
    jobs: Record<string, { permissions: Record<string, string>; environment?: string; if?: string; 'runs-on': string }>;
  };
  expect(wf.on.push).toEqual({ tags: ['v*'] });
  expect(wf.on.workflow_dispatch.inputs.tag.required).toBe(false);
  expect(wf.on.workflow_dispatch.inputs.version.required).toBe(false);
  expect(wf.on.workflow_dispatch.inputs.dry_run).toMatchObject({ required: false, default: false, type: 'boolean' });
  expect(wf.permissions).toEqual({});
  for (const [name, job] of Object.entries(wf.jobs)) {
    expect(job['runs-on']).toBe('ubuntu-latest');
    expect(job.environment).toBeUndefined();
    expect(job.permissions.contents).toBe('read');
    if (name === 'publish') {
      expect(job.permissions).toEqual({
        contents: 'read', actions: 'read', 'pull-requests': 'read', 'id-token': 'write',
      });
    } else {
      expect(job.permissions.actions).toBeUndefined();
      expect(job.permissions['pull-requests']).toBeUndefined();
      expect(job.permissions['id-token']).toBeUndefined();
    }
    for (const [permission, access] of Object.entries(job.permissions)) {
      if (access === 'write') expect([name, permission]).toEqual(['publish', 'id-token']);
    }
    expect(job.permissions.issues).toBeUndefined();
  }
  expect(wf.jobs.publish.if).toBe("${{ needs.release.outputs.publish == 'true' }}");
  expect(wf.jobs.confirm.if).toBe("${{ github.event_name == 'workflow_dispatch' && !inputs.dry_run && inputs.version != '' && inputs.tag == '' }}");
  expect(text).toContain('npm install -g npm@12.2.2');
});

test('PR CI exercises the source lifecycle and both release pack paths on publishing npm', () => {
  const ci = readFileSync(join(import.meta.dir, '..', '.github/workflows/ci.yml'), 'utf8');
  const wf = Bun.YAML.parse(ci) as Workflow;
  const steps = wf.jobs.ships.steps;
  const node = steps.find((s) => s.uses?.startsWith('actions/setup-node@'));
  expect(node?.with?.['node-version']).toEqual(22);
  expect(node?.with?.['registry-url']).toBe('https://registry.npmjs.org');
  const commands = steps.map((s) => s.run ?? '').join('\n');
  expect(commands).toContain('npm install -g npm@12.2.2');
  expect(commands).toContain('bun install --frozen-lockfile');
  const original = ['bun run typecheck', 'bun run lint', 'bun run test'];
  const suiteInvocation = /\bbun\s+run\s+(?:typecheck|lint|test)\b/g;
  expect(Array.from(commands.match(suiteInvocation) ?? [])).toEqual(original);
  expect(steps.filter((step) => /\bbun\s+run\s+(?:typecheck|lint|test)\b/.test(step.run ?? '')).map((step) => step.run)).toEqual(original);
  const manifest = JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  expect(manifest.scripts.prepublishOnly).toBe('node scripts/tree-verdict-prepublish.cjs');
  const declaration = JSON.parse(readFileSync(join(import.meta.dir, '..', 'scripts/tree-verdict.json'), 'utf8')) as { chain: string; commands: string[] };
  expect(declaration.chain).toBe('bun run typecheck && bun run lint && bun run test');
  expect(declaration.commands).toEqual(original);

  // The consumer controls belong to the unsharded PR checks, not a test shard.
  expect(wf.jobs.checks.strategy).toBeUndefined();
  expect(wf.jobs.checks.if).toBe("needs.tree-verdict.outputs.reused != 'true'");
  const controls = wf.jobs.checks.steps.filter((step) => step.run === 'bun test scripts/tree-verdict.test.mjs');
  expect(controls).toHaveLength(1);
  expect(controls[0].if).toBeUndefined();
  expect(controls[0]['continue-on-error']).toBeUndefined();
  expect(controls[0].env?.TREE_VERDICT_TOOLS).toBe('${{ steps.verdict-tools.outputs.tooling-path }}');
  const toolingAt = wf.jobs.checks.steps.findIndex((step) => step.id === 'verdict-tools');
  expect(toolingAt).toBeGreaterThanOrEqual(0);
  expect(wf.jobs.checks.steps[toolingAt].uses).toBe('rig-c/core/.github/actions/tree-verdict@149bca5fc828c60416283de0a1aa570ed33f385f');
  expect(toolingAt).toBeLessThan(wf.jobs.checks.steps.indexOf(controls[0]));
  expect(commands).toContain('npm pack --dry-run --json');
  expect(commands).toContain('bun scripts/alias_tarball.ts pack --name rig-pose');
  expect(commands).toContain('npm pack "$alias_tgz" --dry-run --json');
  expect(commands).not.toContain('npm publish');
});
