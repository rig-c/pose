import { BASE, type Motion, type Pt, RAD, poseDoc } from './retarget-pose-fixture.ts';
import type { RigOpts } from './retarget-stick-fixture.ts';

export function dialRigOpts(): RigOpts {
  return {
    bones: (bs) => [
      ...bs,
      { name: 'head', parent: 'neck', x: 0, y: 20 },
      { name: 'yaw_dial', parent: 'root', x: 0, y: 0 },
      { name: 'pitch_dial', parent: 'root', x: 0, y: 0 },
      { name: 'body_yaw_dial', parent: 'root', x: 0, y: 0 },
    ],
    constraints: [
      {
        name: 'yaw',
        type: 'slider',
        animation: 'turn',
        bone: 'yaw_dial',
        property: 'rotate',
        from: -15,
        to: 0,
        scale: 0.0625,
        local: true,
        additive: true,
        mix: 1,
      },
      {
        name: 'pitch',
        type: 'slider',
        animation: 'tilt',
        bone: 'pitch_dial',
        property: 'rotate',
        from: -12,
        to: 0,
        scale: 0.0625,
        local: true,
        additive: true,
        mix: 1,
      },
      {
        name: 'body_yaw',
        type: 'slider',
        animation: 'body_turn',
        bone: 'body_yaw_dial',
        property: 'rotate',
        from: -20,
        to: 0,
        scale: 0.0625,
        local: true,
        additive: true,
        mix: 1,
      },
    ],
    motion: {
      spec: 'rigc-motion/1',
      archetype: 'stick',
      cut: 'stick',
      easings: {},
      animations: {
        turn: {
          duration: 1.875,
          loop: false,
          tracks: [
            {
              bone: 'head',
              property: 'translate',
              keys: [
                { t: 0, v: [-6, 0] },
                { t: 0.9375, v: [0, 0] },
                { t: 1.875, v: [6, 0] },
              ],
            },
          ],
        },
        tilt: {
          duration: 1.5,
          loop: false,
          tracks: [
            {
              bone: 'head',
              property: 'translate',
              keys: [
                { t: 0, v: [0, 5] },
                { t: 0.75, v: [0, 0] },
                { t: 1.5, v: [0, -5] },
              ],
            },
          ],
        },
        body_turn: {
          duration: 2.5,
          loop: false,
          tracks: [
            {
              bone: 'chest',
              property: 'translate',
              keys: [
                { t: 0, v: [-4, 0] },
                { t: 1.25, v: [0, 0] },
                { t: 2.5, v: [4, 0] },
              ],
            },
          ],
        },
      },
    },
  };
}

export function fourWayTurnPose(scale = 1): Record<string, unknown> {
  const N = 25;
  const DT = 1 / 24;
  const m: Motion = { ...BASE, n: N, dt: DT, hip: () => [0, 0], trunk: () => 90, rt: () => -90, rs: () => -90, lt: () => -90, ls: () => -90 };
  return poseDoc(m, (i, j) => {
    const neck = (j.neck as { at: Pt }).at;
    const midEye: Pt = [neck[0], neck[1] - 35];
    const dEye = 12;
    const dEar = 24;
    j.r_eye = { state: 'observed', at: [midEye[0] - dEye / 2, midEye[1]], score: 0.95 };
    j.l_eye = { state: 'observed', at: [midEye[0] + dEye / 2, midEye[1]], score: 0.95 };
    j.r_ear = { state: 'observed', at: [midEye[0] - dEar / 2, midEye[1] + 5], score: 0.95 };
    j.l_ear = { state: 'observed', at: [midEye[0] + dEar / 2, midEye[1] + 5], score: 0.95 };

    // Segments of 5 frames:
    // 0..4: neutral (yaw 0°, pitch 0°, body 0°)
    // 5..9: turn left (yaw -12° * scale, body -45°)
    // 10..14: turn right (yaw +12° * scale, body +45°)
    // 15..19: pitch up (pitch -9° * scale)
    // 20..24: pitch down (pitch +9° * scale)
    const rawYaw = i >= 5 && i <= 9 ? -12 * scale : i >= 10 && i <= 14 ? 12 * scale : 0;
    const rawPitch = i >= 15 && i <= 19 ? -9 * scale : i >= 20 && i <= 24 ? 9 * scale : 0;
    const ty = Math.tan(rawYaw * RAD);
    const tp = Math.tan(rawPitch * RAD);
    j.nose = { state: 'observed', at: [midEye[0] - (ty * dEye) / 1.25, midEye[1] + 5 + tp * dEye], score: 0.95 };

    const bDeg = i >= 5 && i <= 9 ? -45 * scale : i >= 10 && i <= 14 ? 45 * scale : 0;
    const c = Math.cos(Math.min(80, Math.abs(bDeg)) * RAD);
    for (const [r, l] of [['r_shoulder', 'l_shoulder'], ['r_hip', 'l_hip']] as const) {
      const a = j[r]!.at as Pt;
      const b = j[l]!.at as Pt;
      const mx = (a[0] + b[0]) / 2;
      const half = ((b[0] - a[0]) / 2) * c;
      j[r] = { ...j[r]!, at: [mx - half, a[1]] };
      j[l] = { ...j[l]!, at: [mx + half, b[1]] };
    }
    if (bDeg !== 0) {
      const sign = bDeg > 0 ? 1 : -1;
      j.neck = { ...j.neck!, at: [neck[0] - 4 * sign, neck[1]] };
    }
  });
}
