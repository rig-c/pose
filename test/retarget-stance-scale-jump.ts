import { type Motion, BASE, poseDoc, cleanedDoc } from './retarget-fixture.ts';

const N = 240;
const DT = 1 / 24;

function jumpLandingPose(): Record<string, unknown> {
  const m: Motion = {
    ...BASE,
    n: N,
    dt: DT,
    trunk: () => 90,
    rt: () => -90,
    rs: () => -90,
    lt: () => -90,
    ls: () => -90,
    hip: () => [0, 0],
  };
  const doc = poseDoc(m, (i, j) => {
    // Span 1 [0..70] at camZ = 1.000; Span 2 [71..145] at camZ = 1.145;
    // airborne jump [146..150] at camZ = 1.197; Span 3 [151..239] at camZ = 1.258
    // with an 18-frame landing crouch (legFrac = 0.85) before standing upright on 169..239.
    const camZ = i <= 70 ? 1.0 : i <= 145 ? 1.145 : i <= 150 ? 1.197 : 1.258;
    let legFrac = 1.0;
    let jumpLift = 0;
    if (i >= 146 && i <= 150) {
      jumpLift = 35 * camZ;
      legFrac = 1.0;
    } else if (i >= 151 && i <= 168) {
      legFrac = 0.85;
    }
    const floorY = 380;
    const ankY = floorY - jumpLift;
    const supLen = 150 * camZ * legFrac;
    const mhY = ankY - supLen;
    const rHipX = -15 * camZ;
    const lHipX = 15 * camZ;
    j.r_hip = { state: 'observed', at: [rHipX, mhY], score: 0.95 };
    j.l_hip = { state: 'observed', at: [lHipX, mhY], score: 0.95 };
    const setLeg = (side: 'r' | 'l', x: number, ay: number) => {
      const thigh = (80 / 150) * (ay - mhY);
      j[`${side}_knee`] = { state: 'observed', at: [x, mhY + thigh], score: 0.95 };
      j[`${side}_ankle`] = { state: 'observed', at: [x, ay], score: 0.95 };
    };
    if (i <= 70) {
      setLeg('l', lHipX, ankY);
      setLeg('r', rHipX, ankY - 5 * camZ);
    } else if (i <= 145) {
      setLeg('r', rHipX, ankY);
      setLeg('l', lHipX, ankY - 5 * camZ);
    } else if (i <= 150) {
      setLeg('l', lHipX, ankY);
      setLeg('r', rHipX, ankY);
    } else {
      setLeg('l', lHipX, ankY);
      setLeg('r', rHipX, ankY - 5 * camZ);
    }
    const shY = mhY - 100 * camZ;
    j.neck = { state: 'observed', at: [0, shY], score: 0.95 };
    j.r_shoulder = { state: 'observed', at: [-25 * camZ, shY], score: 0.95 };
    j.l_shoulder = { state: 'observed', at: [25 * camZ, shY], score: 0.95 };
    j.r_elbow = { state: 'observed', at: [-25 * camZ, shY + 45 * camZ], score: 0.95 };
    j.l_elbow = { state: 'observed', at: [25 * camZ, shY + 45 * camZ], score: 0.95 };
    j.r_wrist = { state: 'observed', at: [-25 * camZ, shY + 85 * camZ], score: 0.95 };
    j.l_wrist = { state: 'observed', at: [25 * camZ, shY + 85 * camZ], score: 0.95 };
    const noseY = shY - 30 * camZ;
    j.nose = { state: 'observed', at: [0, noseY], score: 0.95 };
    j.r_eye = { state: 'observed', at: [-6 * camZ, noseY - 5 * camZ], score: 0.95 };
    j.l_eye = { state: 'observed', at: [6 * camZ, noseY - 5 * camZ], score: 0.95 };
    j.r_ear = { state: 'observed', at: [-12 * camZ, noseY - 5 * camZ], score: 0.95 };
    j.l_ear = { state: 'observed', at: [12 * camZ, noseY - 5 * camZ], score: 0.95 };
  });
  return cleanedDoc(doc);
}

export { jumpLandingPose };
