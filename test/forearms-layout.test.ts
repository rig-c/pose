import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readLayout } from '../src/layout.ts';
import { Refusal } from '../src/problems.ts';
import {
  PRODUCER,
  SLOW,
  tempDir,
  cleanForearms,
  cli,
  sha,
  SETUP,
  BINDINGS,
  writeRig,
  writeMap,
  cleaned,
  retargeted,
} from './forearms-fixture.ts';

afterEach(cleanForearms);

describe('bar (4): refusals by name', () => {
  test('a layout and no binding in the map: LAYOUT_UNBOUND, each placement named, nothing written', () => {
    const r = retargeted('run', { bindings: null });
    expect(r.ran.status).toBe(1);
    console.log(`  #346 bar 4 — ${r.ran.stderr.trim().split('\n').join('\n    ')}`);
    expect(r.ran.stderr).toContain('LAYOUT_UNBOUND: ');
    expect(r.ran.stderr).toContain('places arm_r [forearm_r] before part "torso_r", and ');
    expect(r.ran.stderr).toContain('places arm_l [forearm_l] before part "torso_l", and ');
    expect(r.ran.stderr).toContain('binds no depth source for it: --draw-order depth keys a group only by the source its map names');
    expect(r.ran.stderr).toContain('no source is taken from a name, a nearest bone or a zero depth');
    expect(existsSync(r.out)).toBe(false);
    // One placement bound, the other not: the other is named.
    const one = retargeted('run', { bindings: [BINDINGS[0]] });
    expect(one.ran.status).toBe(1);
    expect(one.ran.stderr).toContain('places arm_l [forearm_l]');
    expect(one.ran.stderr).not.toContain('places arm_r [forearm_r]');
  }, SLOW);

  test('a layout bound to other rig bytes: LAYOUT_RIG_SHA; a binding with no layout: LAYOUT_MISSING; a binding no placement has: LAYOUT_BINDING_UNKNOWN', () => {
    const dir = tempDir();
    const seqDir = join(dir, 'seq');
    mkdirSync(seqDir);
    const sequence = cleaned('run', seqDir);
    const rigDir = writeRig(join(dir, 'stale'));
    const rigPath = join(rigDir, 'rig.json');
    writeFileSync(rigPath, `${readFileSync(rigPath, 'utf8')}\n`);
    const map = writeMap(join(dir, 'stale'));
    const stale = cli(['retarget', '--rig', rigDir, '--map', map, '--sequence', sequence, '--out', join(dir, 'stale.json'), '--name', 'go', '--draw-order', 'depth']);
    console.log(`  #346 bar 4 — ${stale.stderr.trim()}`);
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain(`LAYOUT_RIG_SHA: ${join(rigDir, 'layout.json')} is bound to rig.json sha256 `);
    expect(stale.stderr).toContain(`and ${rigPath} is ${sha(rigPath)}: the layout was written for other rig bytes (rig-parts rig writes both); a stale layout is not read`);
    expect(existsSync(join(dir, 'stale.json'))).toBe(false);
    const missing = retargeted('run', { dir: join(dir, 'missing'), sequence, layout: false });
    expect(missing.ran.status).toBe(1);
    expect(missing.ran.stderr).toContain('LAYOUT_MISSING: ');
    expect(missing.ran.stderr).toContain('binds arm_r [forearm_r], arm_l [forearm_l] in "layout", and there is no ');
    // arm_x takes the left forearm's source: arm_l is unbound and arm_x unknown, both named.
    const unknown = retargeted('run', { dir: join(dir, 'unknown'), sequence, bindings: [BINDINGS[0], { limb: 'arm_x', parts: ['forearm_x'], depth: 'l_forearm', against: 'trunk' }] });
    expect(unknown.ran.status).toBe(1);
    expect(unknown.ran.stderr).toContain('LAYOUT_BINDING_UNKNOWN: ');
    expect(unknown.ran.stderr).toContain('binds arm_x [forearm_x], and ');
  }, SLOW);

  test('an unsupported depth source or target is refused when the map is read (MAP_LAYOUT); a slot not on the source\'s bone: LAYOUT_BINDING_BONES; blocks not adjacent: LAYOUT_ADJACENCY', () => {
    const dir = tempDir();
    const seqDir = join(dir, 'seq');
    mkdirSync(seqDir);
    const sequence = cleaned('run', seqDir);
    const shin = retargeted('run', { dir: join(dir, 'shin'), sequence, bindings: [{ ...BINDINGS[0], depth: 'r_shin' }, BINDINGS[1]] });
    expect(shin.ran.status).toBe(1);
    expect(shin.ran.stderr).toContain('MAP_LAYOUT: ');
    expect(shin.ran.stderr).toContain('"depth" is the string "r_shin"; the depth sources --draw-order depth keys a group by are r_forearm, l_forearm (a forearm against the trunk, rig-c/pose#346): a group with no supported source is not keyed by a guess');
    const against = retargeted('run', { dir: join(dir, 'against'), sequence, bindings: [{ ...BINDINGS[0], against: 'arm_l' }, BINDINGS[1]] });
    expect(against.ran.stderr).toContain('"against" is the string "arm_l"; it must be "trunk"');
    // The right forearm bound to the left forearm's depth: its slot hangs on the right sleeve, not the left.
    const crossed = retargeted('run', { dir: join(dir, 'crossed'), sequence, bindings: [{ ...BINDINGS[0], depth: 'l_forearm' }, { ...BINDINGS[1], depth: 'r_forearm' }] });
    console.log(`  #346 bar 4 — ${crossed.ran.stderr.trim().split('\n')[0]}`);
    expect(crossed.ran.status).toBe(1);
    expect(crossed.ran.stderr).toContain('LAYOUT_BINDING_BONES: arm_r [forearm_r] (bound to l_forearm against the trunk): slot(s) "arm_r1" on bone "sleeve_r1" hang on neither bone "sleeve_l1" (the map\'s l_forearm) nor under it');
    // The layout says before, the rig draws the torso half first: the producer's word is not taken.
    const swapped = SETUP.map((s) => (s === 'arm_r1' ? 'torso_r' : s === 'torso_r' ? 'arm_r1' : s));
    const apart = retargeted('run', { dir: join(dir, 'apart'), sequence, order: swapped });
    expect(apart.ran.status).toBe(1);
    expect(apart.ran.stderr).toContain('LAYOUT_ADJACENCY: ');
    expect(apart.ran.stderr).toContain('arm_r [forearm_r] before part "torso_r": the group is not drawn immediately before its target in the rig\'s draw order');
  }, SLOW);
});

describe('bar (5): a real rig-parts-layout/1, written by parts 1.56.0', () => {
  test('its public limb fixture\'s layout (the forearm before an unrelated part) is read whole; against other rig bytes it is refused', () => {
    const dir = tempDir();
    cpSync(PRODUCER, dir, { recursive: true });
    const l = readLayout(join(dir, 'rig.json'))!;
    expect(l.placements).toEqual([{ limb: 'arm_r', parts: ['forearm_r'], before: { part: 'screen' }, slots: ['forearm_r'], target_slots: ['screen'] }]);
    expect(l.setup).toEqual(['foot_r', 'shin_r', 'thigh_r', 'crest_r', 'foot_l', 'shin_l', 'thigh_l', 'crest_l', 'upperarm_r', 'forearm_r', 'screen']);
    expect(l.sha256).toBe(sha(join(PRODUCER, 'layout.json')));
    const rig = JSON.parse(readFileSync(join(dir, 'rig.json'), 'utf8')) as { name: string };
    writeFileSync(join(dir, 'rig.json'), JSON.stringify({ ...rig, name: 'other' }, null, 1));
    let message = '';
    try {
      readLayout(join(dir, 'rig.json'));
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      message = e.message;
    }
    expect(message).toContain('LAYOUT_RIG_SHA: ');
    expect(message).toContain('is bound to rig.json sha256 79cdf148d72663be5dea196d4ea86eb0d6f4464eeb65e6fd7134df2ccad33fc7');
    // A sets.json beside a layout bound to none.
    cpSync(join(PRODUCER, 'rig.json'), join(dir, 'rig.json'));
    writeFileSync(join(dir, 'sets.json'), '{"spec":"rig-parts-sets/1","sets":{}}');
    expect(() => readLayout(join(dir, 'rig.json'))).toThrow(/LAYOUT_SETS_SHA: .* is bound to no sets\.json/);
  });
});
