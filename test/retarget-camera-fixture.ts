import {
  spawnSync,
  join,
  ROOT,
  RAD,
  type Pt,
  type RigOpts,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  poseDoc,
} from './retarget-fixture.ts';

export const EVENT_FRAMES = 80;
export const DT = 1 / 24;

export const headRig: NonNullable<RigOpts['bones']> = (b) => [
  ...b,
  { name: 'head_ctl', parent: 'neck', x: 0, y: 20 },
  { name: 'head', parent: 'head_ctl', x: 0, y: 0 },
  { name: 'eye_r', parent: 'head', x: -6, y: 10 },
  { name: 'eye_l', parent: 'head', x: 6, y: 10 },
];
export const mapWithHead = (): Record<string, unknown> => ({
  ...baseMap(),
  chains: [
    { name: 'pelvis', bones: ['hip'], joints: ['r_hip', 'l_hip'], aim: ['leg_r0>leg_l0'] },
    ...baseChains(),
    { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
  ],
});

export function cameraEventPose(): Record<string, unknown> {
  // Slow rise 0..20 (1.00 -> 1.18), fast drop 20..35 (1.18 -> 1.03), slow rise 35..60 (1.03 -> 1.28), frozen hold 60..79 (1.28).
  const scaleAt = (i: number): number => {
    if (i <= 20) return 1 + (0.18 * i) / 20;
    if (i <= 35) return 1.18 - (0.15 * (i - 20)) / 15;
    if (i <= 60) return 1.03 + (0.25 * (i - 35)) / 25;
    return 1.28;
  };
  const m: Motion = { ...BASE, n: EVENT_FRAMES, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
  const doc = poseDoc(m, (i, j) => {
    const z = scaleAt(i);
    const cx = 100;
    const cy = 200;
    for (const k of Object.keys(j)) {
      const pt = j[k]!.at as Pt;
      j[k] = { ...j[k]!, at: [cx + (pt[0] - cx) * z, cy + (pt[1] - cy) * z] };
    }
    const rHip = j.r_hip!.at as Pt;
    const lHip = j.l_hip!.at as Pt;
    j.r_knee = { state: 'observed', at: [rHip[0], rHip[1] + 80 * z], score: 0.9 };
    j.r_ankle = { state: 'observed', at: [rHip[0], rHip[1] + 150 * z], score: 0.9 };
    j.l_knee = { state: 'observed', at: [lHip[0], lHip[1] + 80 * z], score: 0.9 };
    j.l_ankle = { state: 'observed', at: [lHip[0], lHip[1] + 150 * z], score: 0.9 };
  });
  return {
    ...doc,
    cameraSource: 'hand',
    camera: Array.from({ length: EVENT_FRAMES }, (_, i) => ({
      s: i < 20 ? 1 : i < 35 ? 0.92 : 0.78,
      tx: i * 0.5,
      ty: -i * 0.25,
      inliers: 100,
    })),
  };
}

const PELVIS_TOOL = join(ROOT, 'tools', 'pelvis.ts');

export function runPelvis(args: string[]): { status: number; stdout: string; stderr: string } {
  const p = spawnSync(process.execPath, [PELVIS_TOOL, ...args], { cwd: ROOT, encoding: 'utf8' });
  return { status: p.status ?? 1, stdout: p.stdout ?? '', stderr: p.stderr ?? '' };
}

export function zoomedPelvisPose(inPlace = false): Record<string, unknown> {
  const N = 36;
  // Window 0..17 has 16% camera zoom (1.00 -> 1.16); window 18..35 holds steady zoom (1.16 -> 1.18).
  // In both windows the dancer performs the same periodic crouch + lateral sway over a planted right foot.
  const zoomAt = (i: number): number => (i < 18 ? 1 + (0.16 * i) / 18 : 1.16 + (0.02 * (i - 18)) / 17);
  const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90 };
  const doc = poseDoc(m, (i, j) => {
    const z = inPlace ? 1 : zoomAt(i);
    const crouch = 1 - 0.08 * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i % 9)) / 9));
    const swayDeg = 6 * Math.sin((2 * Math.PI * (i % 18)) / 18);
    const swayRad = swayDeg * RAD;
    // Right ankle planted at (200, 500) in canonical space; camera zooms around top-left (0, 0).
    const rAnk: Pt = [200, 500];
    const legLen = 150 * crouch;
    const dx = -legLen * Math.sin(swayRad);
    const dy = -legLen * Math.cos(swayRad);
    const rHip: Pt = [rAnk[0] + dx, rAnk[1] + dy];
    const rKnee: Pt = [rAnk[0] + dx * (70 / 150), rAnk[1] + dy * (70 / 150)];
    const lHip: Pt = [rHip[0] + 30, rHip[1]];
    const lKnee: Pt = [rKnee[0] + 30, rKnee[1]];
    const lAnk: Pt = [rAnk[0] + 30, rAnk[1]];
    const mh: Pt = [(rHip[0] + lHip[0]) / 2, (rHip[1] + lHip[1]) / 2];
    const origR = j.r_hip!.at as Pt;
    const origL = j.l_hip!.at as Pt;
    const origMh: Pt = [(origR[0] + origL[0]) / 2, (origR[1] + origL[1]) / 2];
    const shiftX = mh[0] - origMh[0];
    const shiftY = mh[1] - origMh[1];
    for (const k of Object.keys(j)) {
      const pt = j[k]!.at as Pt;
      j[k] = { ...j[k]!, at: [(pt[0] + shiftX) * z, (pt[1] + shiftY) * z] };
    }
    j.r_hip = { state: 'observed', at: [rHip[0] * z, rHip[1] * z], score: 0.95 };
    j.l_hip = { state: 'observed', at: [lHip[0] * z, lHip[1] * z], score: 0.95 };
    j.r_knee = { state: 'observed', at: [rKnee[0] * z, rKnee[1] * z], score: 0.95 };
    j.l_knee = { state: 'observed', at: [lKnee[0] * z, lKnee[1] * z], score: 0.95 };
    j.r_ankle = { state: 'observed', at: [rAnk[0] * z, rAnk[1] * z], score: 0.95 };
    j.l_ankle = { state: 'observed', at: [lAnk[0] * z, lAnk[1] * z], score: 0.95 };
  });
  return inPlace ? { ...doc, travel: 'in-place' } : doc;
}
