import { ROOT, type Pt, type Motion, type Case, BASE, dir, add, positions, poseDoc, tempDir, join } from './retarget-fixture.ts';

/** One gait cycle, frames; the walk repeats it CYCLES times, at 24 fps. */
const C = 24;
const CYCLES = 3;
const NN = C * CYCLES;
const phase = (i: number): number => (2 * Math.PI * (i % C)) / C;
/**
 * A walk that travels: the thighs swinging ±20° a cycle in opposition, the swinging foot lifted up to 10 px, and the
 * hips carried forward in the picture by exactly what keeps the supporting ankle's x still (the lower foot supports;
 * a change of support takes the new one's x). Under --plant-feet each supporting ankle is held where it planted: one
 * support span per foot per half cycle, the body travelling over it.
 */
function walk(): Record<string, unknown> {
  const m: Motion = {
    ...BASE,
    n: NN,
    dt: 1 / 24,
    trunk: (i) => 90 + 4 * Math.sin(2 * phase(i)),
    ru: (i) => -100 - 15 * Math.sin(phase(i)),
    rf: (i) => -80 - 15 * Math.sin(phase(i)) + 5 * Math.sin(2 * phase(i)),
    lu: (i) => -80 + 15 * Math.sin(phase(i)),
    lf: (i) => -100 + 15 * Math.sin(phase(i)) - 5 * Math.sin(2 * phase(i)),
    rt: (i) => -90 + 20 * Math.sin(phase(i)),
    rs: (i) => -95 + 20 * Math.sin(phase(i)),
    lt: (i) => -90 - 20 * Math.sin(phase(i)),
    ls: (i) => -90 - 20 * Math.sin(phase(i)),
    hip: () => [0, 0],
  };
  const lift = (i: number) => ({ r: 10 * Math.max(0, Math.cos(phase(i))), l: 10 * Math.max(0, -Math.cos(phase(i))) });
  const support = (i: number): 'r' | 'l' => (lift(i).r <= lift(i).l ? 'r' : 'l');
  const ankleX = (i: number, s: 'r' | 'l') => positions(m, i)[`${s}_ankle`]![0];
  const dx: number[] = [0];
  for (let i = 1; i < NN; i++) dx.push(dx[i - 1]! + ankleX(i - 1, support(i)) - ankleX(i, support(i)));
  return poseDoc(m, (i, j) => {
    for (const [name, at] of Object.entries(j)) {
      const a = at.at as Pt;
      j[name] = { ...at, at: [a[0] + dx[i]!, a[1] - (name === 'r_ankle' ? lift(i).r : name === 'l_ankle' ? lift(i).l : 0)] };
    }
  });
}
const WALK_FLAGS = ['--plant-feet'];

/** #94's gait (the #47 fixture): knees bending toward the camera, scaled legs, the hip planted over them, the free left ankle 0.03 leg lengths up on frames 8–15 and planted by --stance. */
const THIGH = -95;
const SHIN = -97;
const GN = 24;
const bendF = (i: number): number => (i < 6 || i > 18 ? 1 : 1 - 0.15 * Math.sin(((i - 6) / 12) * Math.PI));
const V = add(dir(THIGH, 80), dir(SHIN, 70));
function gait(): Record<string, unknown> {
  const still: Motion = { ...BASE, n: GN, dt: 1 / 24, rt: () => THIGH, rs: () => SHIN, lt: () => THIGH, ls: () => SHIN, hip: () => [0, 0] };
  const pic = Math.hypot(V[0], V[1]);
  return poseDoc(still, (i, j) => {
    const f = bendF(i);
    const drop: Pt = [(1 - f) * V[0], (1 - f) * V[1]];
    for (const [name, at] of Object.entries(j)) {
      const a = at.at as Pt;
      if (name.endsWith('_ankle') || name.endsWith('_knee')) continue;
      j[name] = { ...at, at: [a[0] + drop[0], a[1] + drop[1]] };
    }
    for (const s of ['r', 'l'] as const) {
      const hip = j[`${s}_hip`]!.at as Pt;
      const knee = add(hip, dir(THIGH, 80 * f));
      const ankle = add(knee, dir(SHIN, 70 * f));
      const lift = s === 'l' && i >= 8 && i <= 15 ? 0.03 * pic : 0;
      j[`${s}_knee`] = { state: 'observed', at: knee, score: 0.9 };
      j[`${s}_ankle`] = { state: 'observed', at: [ankle[0], ankle[1] - lift], score: 0.9 };
    }
  });
}
const GAIT_FLAGS = ['--leg-scale', '0.8,1.05', '--plant-feet', '--stance', '0.07'];

/** The public example, as the README's #240 figure runs it. */
const WAVE_FLAGS = ['--leg-scale', '0.8,1.05', '--plant-feet'];
function wave(): Case {
  const ex = join(ROOT, 'examples', 'wave');
  const dir = tempDir();
  return { dir, rig: join(ex, 'rig'), map: join(ex, 'map.json'), pose: join(ex, 'pose.json'), out: join(dir, 'motion.out.json'), build: join(dir, 'build') };
}

export { walk, WALK_FLAGS, gait, GAIT_FLAGS, wave, WAVE_FLAGS };
