import { afterEach, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BARS } from '../src/compare.ts';
import { type SeqDoc, makeSeq, MAP, forearm } from './compare-fixture.ts';

const CLI = join(import.meta.dir, '..', 'cli.ts');
const made: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rig-pose-compare-'));
  made.push(d);
  return d;
}
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
});

// --- the command ------------------------------------------------------------------

describe('rig-pose compare on the command line', () => {
  const cli = (...args: string[]) => spawnSync('bun', [CLI, 'compare', ...args], { encoding: 'utf8' });
  function files(render: SeqDoc, reference: SeqDoc = makeSeq(48)) {
    const d = tempDir();
    const ref = join(d, 'ref.json');
    const ren = join(d, 'ren.json');
    const mp = join(d, 'map.json');
    writeFileSync(ref, JSON.stringify(reference));
    writeFileSync(ren, JSON.stringify(render));
    writeFileSync(mp, JSON.stringify(MAP));
    return { d, args: ['--reference', ref, '--render', ren, '--map', mp] };
  }

  test('a finding exits 0, prints a summary line per unit and the finding, and writes the report and the sheet', () => {
    const { d, args } = files(makeSeq(48, forearm(30, 20, 6)));
    const r = cli(...args, '--report', join(d, 'c.json'), '--sheet', join(d, 's.png'));
    expect(r.status).toBe(0);
    for (const u of ['HEAD', 'ARMS', 'BODY', 'LEGS', 'CLOTH']) expect(r.stdout).toContain(`  ${u.padEnd(6)} `);
    expect(r.stdout).toContain('  ARMS   1 finding — direction (4 segments): 1 finding, worst 30.0°');
    expect(r.stdout).toMatch(/FIND {3}arms direction arm_r\/sleeve_r1 \(r_elbow → r_wrist\) — worst 30\.0°.*frames 20–25.*fix: rig/);
    const rep = JSON.parse(readFileSync(join(d, 'c.json'), 'utf8')) as { spec: string; findings: Array<{ subject: string; frames: number[] }>; bars: typeof BARS };
    expect(rep.spec).toBe('rig-pose-compare/1');
    expect(rep.findings.map((f) => [f.subject, f.frames])).toEqual([['arm_r/sleeve_r1', [20, 25]]]);
    expect(rep.bars.armDirection).toBe(20);
    const png = readFileSync(join(d, 's.png'));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }, 30_000);

  test('the control exits 0 with 0 findings and writes no sheet', () => {
    const seq = makeSeq(48);
    const { d, args } = files(seq, seq);
    const r = cli(...args, '--sheet', join(d, 's.png'));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('  0 finding(s)');
    expect(existsSync(join(d, 's.png'))).toBe(false);
  }, 30_000);

  test('refused by name: frame counts differ', () => {
    const { args } = files(makeSeq(47));
    const r = cli(...args);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('COMPARE_FRAMES: the reference');
    expect(r.stderr).toContain('has 48 frame(s) and the render');
  }, 30_000);

  test('refused by name: times more than 1 ms apart (and 0.5 ms is one time base)', () => {
    const late = files(makeSeq(48, undefined, true, 0.002));
    const r = cli(...late.args);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('COMPARE_TIMES');
    expect(r.stderr).toContain('frame 47');
    expect(cli(...files(makeSeq(48, undefined, true, 0.0005)).args).status).toBe(0);
  }, 30_000);

  test('refused by name: a map segment\'s joint on no frame of one side', () => {
    const noWrist = makeSeq(48);
    for (const f of noWrist.frames) f.people[0]!.joints.r_wrist = { state: 'missing' };
    const r = cli(...files(noWrist).args);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('COMPARE_JOINT_MISSING: chain "arm_r" bone "sleeve_r1" (r_elbow → r_wrist): "r_wrist" has a position on no frame of the render');
  }, 30_000);

  test('refused by name: an unreadable retarget report, hands file and cloth track — all in one run', () => {
    const { d, args } = files(makeSeq(48));
    writeFileSync(join(d, 'rep.json'), '{ not json');
    writeFileSync(join(d, 'h.json'), JSON.stringify({ frames: [{ t: 0, points: [[1, 2, 3]] }] }));
    writeFileSync(join(d, 'c.json'), JSON.stringify({ frames: [{ t: 0, hem: [1, 2] }] }));
    const r = cli(...args, '--retarget-report', join(d, 'rep.json'), '--reference-hands', join(d, 'h.json'), '--render-hands', join(d, 'h.json'),
      '--cloth-reference', join(d, 'c.json'), '--cloth-render', join(d, 'c.json'), '--cloth-windows', '0.1-1.5');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('COMPARE_REPORT_JSON');
    expect(r.stderr).toContain('COMPARE_HANDS');
    expect(r.stderr).toContain('COMPARE_CLOTH');
  }, 30_000);

  test('cloth tracks in HQ\'s rig-c-cloth-track/0 are read; the control finds nothing in the cloth unit either', () => {
    const seq = makeSeq(48);
    const { d, args } = files(seq, seq);
    const frames = seq.frames.map((f, i) => ({ i, t: f.t, hip_x: 0.5 * Math.sin(i / 3), hip_y: 0, hip_w: 1, tilt_deg: 0, hem_mid: Math.sin((i - 1) / 3), hem_l: -1, hem_r: 1 }));
    writeFileSync(join(d, 'c.json'), JSON.stringify({ spec: 'rig-c-cloth-track/0', fps: 24, frames_count: 48, hipWidth: { median: 80, unit: 'picture px' }, frames }));
    const r = cli(...args, '--cloth-reference', join(d, 'c.json'), '--cloth-render', join(d, 'c.json'), '--cloth-windows', '0.1-1.9');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('  CLOTH  0 findings — lag: 0 findings');
    expect(r.stdout).toContain('  CLOTH  window A 0.1–1.9s (frames 2–45)');
  }, 30_000);

  test('a retarget report of another run is refused', () => {
    const { d, args } = files(makeSeq(48));
    writeFileSync(join(d, 'rep.json'), JSON.stringify({ spec: 'rig-pose-report/1', frames: 313, switches: [] }));
    const r = cli(...args, '--retarget-report', join(d, 'rep.json'));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('it is the report of another run');
  }, 30_000);

  test('usage (exit 2): one side\'s hands without the other\'s, cloth without windows, a bad window', () => {
    const { d, args } = files(makeSeq(48));
    writeFileSync(join(d, 'x.json'), '{}');
    const one = cli(...args, '--reference-hands', join(d, 'x.json'));
    expect(one.status).toBe(2);
    expect(one.stderr).toContain('--reference-hands is given without --render-hands');
    expect(cli(...args, '--cloth-reference', join(d, 'x.json'), '--cloth-render', join(d, 'x.json')).status).toBe(2);
    const bad = cli(...args, '--cloth-reference', join(d, 'x.json'), '--cloth-render', join(d, 'x.json'), '--cloth-windows', '5-2');
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('does not end after it starts');
  }, 30_000);
});
