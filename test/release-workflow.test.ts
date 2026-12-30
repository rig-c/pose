import { describe, expect, test } from 'bun:test';
import { text, workflow, commit, unresolved, pinned, scenarios, check, type Workflow } from './release-workflow-fixture.ts';

describe('release push provenance (#354)', () => {
  for (const scenario of scenarios) test(scenario.name, () => check(workflow(), scenario), 15000);

  // Mutants are parsed copies only; the checked-in workflow is never modified.
  const dryRunScenario = scenarios.find((s) => s.dryRun && s.rule === undefined)!;
  const plants = [
    { name: 'comparison reversed', from: '"$GITHUB_SHA" != "$tag_sha"', to: '"$GITHUB_SHA" = "$tag_sha"', scenario: scenarios[0] },
    { name: 'lookup failure ignored', from: 'if ! tag_sha=', to: 'if tag_sha=', scenario: scenarios[4] },
    { name: 'short SHA accepted', from: '^[0-9a-f]{40}$', to: '^[0-9a-f]{7,40}$', scenario: { name: 'short SHA', sha: commit.slice(0, 7), resolved: commit.slice(0, 7), rule: unresolved } },
    { name: 'annotated short ref fails', from: 'commits/refs%2Ftags%2F$release_tag', to: 'commits/tags%2F$release_tag', scenario: scenarios[1] },
    { name: 'refs API returns annotated object', from: 'commits/refs%2Ftags%2F$release_tag', to: 'git/ref/tags/$release_tag', scenario: scenarios[1] },
    { name: 'publish emitted before refusal', from: 'if [ "$GITHUB_SHA" != "$tag_sha" ]; then', to: 'echo "publish=true" >> "$GITHUB_OUTPUT"; if [ "$GITHUB_SHA" != "$tag_sha" ]; then', scenario: scenarios[2] },
    { name: 'checkout resolves mutable tag again', from: pinned, to: '${{ steps.target.outputs.tag }}', scenario: scenarios[0] },
    { name: 'recovery loses tag ref', from: 'release.yml --ref $release_tag -f tag=$release_tag', to: 'release.yml -f tag=$release_tag', scenario: scenarios[2] },
    {
      name: 'canonical publish lacks dry_run guard',
      from: "      - name: Publish to npm\n        if: ${{ steps.target.outputs.dry_run != 'true' }}",
      to: '      - name: Publish to npm',
      scenario: dryRunScenario,
    },
    {
      name: 'alias publish lacks dry_run guard',
      from: "      - name: Publish the alias rig-pose\n        if: ${{ steps.target.outputs.dry_run != 'true' }}",
      to: '      - name: Publish the alias rig-pose',
      scenario: dryRunScenario,
    },
    {
      name: 'confirm step lacks dry_run guard',
      from: "      - name: Confirm the published package installs and runs\n        if: ${{ steps.target.outputs.dry_run != 'true' }}",
      to: '      - name: Confirm the published package installs and runs',
      scenario: dryRunScenario,
    },
  ];
  for (const plant of plants) {
    test(`catches mutant: ${plant.name}`, () => {
      expect(text.split(plant.from)).toHaveLength(2);
      const changed = Bun.YAML.parse(text.replace(plant.from, plant.to)) as Workflow;
      expect(() => check(changed, plant.scenario)).toThrow();
    }, 15000);
  }
});
