import {
  join,
  readFileSync,
  writeFileSync,
  wrap,
  type RigOpts,
  baseChains,
  baseMap,
  type Motion,
  BASE,
  positions,
  poseDoc,
  setup,
  motionOf,
} from './retarget-fixture.ts';

export function buildGestureBridgeFixture() {
  const N = 36;
  const DT = 1 / 24;
  const att = { image: 'seg.png', x: 30, y: 0, rotation: -90 };
  const rigOpts: RigOpts = {
    bones: (b) => [
      ...b.map((x) => (x.name === 'sleeve_r1' || x.name === 'sleeve_l1' ? { ...x, rotation: 0 } : x)),
      { name: 'head', parent: 'neck', x: 0, y: 20 },
      { name: 'eye_r', parent: 'head', x: -6, y: 10 },
      { name: 'eye_l', parent: 'head', x: 6, y: 10 },
    ],
    extra: {
      sleeve_r0: { k1_r0: att, k2_r0: att, k3_r0: att },
      sleeve_r1: { k1_r1: att, k2_r1: att, k3_r1: att },
      sleeve_l0: { k1_l0: att, k2_l0: att, k3_l0: att },
      sleeve_l1: { k1_l1: att, k2_l1: att, k3_l1: att },
    },
  };
  // Key poses:
  // K1_sym (symmetric raised, frames 0..7): ru=120, rf=25 (local -95), lu=60, lf=155 (local +95)
  // K2_hips (hands on hips, frames 12..18, 32..35): ru=-70, rf=-30 (local +40), lu=-110, lf=-150 (local -40)
  // K3_sup (raised right + support left, frames 22..28): ru=95, rf=85 (local -10), lu=-85, lf=-165 (local -80)
  const kp1 = positions({ ...BASE, n: 1, dt: DT, trunk: () => 90, hip: () => [0, 0], ru: () => 120, rf: () => 25, lu: () => 60, lf: () => 155 }, 0);
  const kp2 = positions({ ...BASE, n: 1, dt: DT, trunk: () => 90, hip: () => [0, 0], ru: () => -70, rf: () => -30, lu: () => -110, lf: () => -150 }, 0);
  const kp3 = positions({ ...BASE, n: 1, dt: DT, trunk: () => 90, hip: () => [0, 0], ru: () => 95, rf: () => 85, lu: () => -85, lf: () => -165 }, 0);

  const mSeq: Motion = {
    ...BASE,
    n: N,
    dt: DT,
    hip: () => [0, 0],
    trunk: () => 90,
    ru: (i) => {
      if (i <= 7) return 120;
      if (i === 8) return 90;
      if (i === 9) return 80;
      if (i === 10) return 50;
      if (i === 11) return -55;
      if (i <= 18) return -70;
      if (i === 19) return -40;
      if (i === 20) return -25;
      if (i === 21) return 45;
      if (i <= 28) return 95;
      if (i === 29) return -20;
      if (i === 30) return -35;
      if (i === 31) return -50;
      return -70;
    },
    rf: (i) => {
      if (i <= 7) return 25;
      if (i === 8) return 35;
      if (i === 9) return 35;
      if (i === 10) return 35;
      if (i === 11) return -20;
      if (i <= 18) return -30;
      if (i === 19) return -20;
      if (i === 20) return 0;
      if (i === 21) return 45;
      if (i <= 28) return 85;
      if (i === 29) return -5;
      if (i === 30) return -10;
      if (i === 31) return -20;
      return -30;
    },
    lu: (i) => {
      if (i <= 7) return 60;
      if (i === 8) return 45;
      if (i === 9) return 40;
      if (i === 10) return 10;
      if (i === 11) return -85;
      if (i <= 18) return -110;
      if (i === 19) return -106;
      if (i === 20) return -102;
      if (i === 21) return -92;
      if (i <= 28) return -85;
      if (i === 29) return -105;
      if (i === 30) return -108;
      return -110;
    },
    lf: (i) => {
      if (i <= 7) return 155;
      if (i === 8) return 145;
      if (i === 9) return 145;
      if (i === 10) return 145;
      if (i === 11) return -135;
      if (i <= 18) return -150;
      if (i === 19) return -152;
      if (i === 20) return -155;
      if (i === 21) return -160;
      if (i <= 28) return -165;
      if (i <= 31) return -110;
      return -150;
    },
  };
  const pose = poseDoc(mSeq);
  const mapDoc: Record<string, unknown> = {
    ...baseMap(),
    chains: [
      ...baseChains().map((c) =>
        c.name === 'arm_r'
          ? { ...c, bend: 'free', range: { sleeve_r0: [-130, 50], sleeve_r1: [-175, 50] } }
          : c.name === 'arm_l'
            ? { ...c, bend: 'free', range: { sleeve_l0: [-50, 130], sleeve_l1: [-50, 175] } }
            : c,
      ),
      { name: 'head', bones: ['head'], joints: ['r_eye', 'l_eye'], aim: ['eye_r>eye_l'] },
    ],
    alternates: [
      {
        name: 'K1_sym',
        slots: { back_r0: 'k1_r0', back_r1: 'k1_r1', back_l0: 'k1_l0', back_l1: 'k1_l1', topwear: 'top_k1' },
        hides: ['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1'],
        chains: ['arm_r', 'arm_l'],
        pose: {
          r_shoulder: kp1.r_shoulder!,
          r_elbow: kp1.r_elbow!,
          r_wrist: kp1.r_wrist!,
          l_shoulder: kp1.l_shoulder!,
          l_elbow: kp1.l_elbow!,
          l_wrist: kp1.l_wrist!,
        },
        drawn: { sleeve_r0: 120, sleeve_r1: 25, sleeve_l0: 60, sleeve_l1: 155 },
        turn: { sleeve_r0: [-20, 20], sleeve_r1: [-20, 20], sleeve_l0: [-20, 20], sleeve_l1: [-20, 20] },
        symmetric: true,
      },
      {
        name: 'K2_hips',
        slots: { sleeve_r0: 'k2_r0', sleeve_r1: 'k2_r1', sleeve_l0: 'k2_l0', sleeve_l1: 'k2_l1', topwear: 'top_k2' },
        hides: ['back_r0', 'back_r1', 'back_l0', 'back_l1'],
        chains: ['arm_r', 'arm_l'],
        pose: {
          r_shoulder: kp2.r_shoulder!,
          r_elbow: kp2.r_elbow!,
          r_wrist: kp2.r_wrist!,
          l_shoulder: kp2.l_shoulder!,
          l_elbow: kp2.l_elbow!,
          l_wrist: kp2.l_wrist!,
        },
        drawn: { sleeve_r0: -70, sleeve_r1: -30, sleeve_l0: -110, sleeve_l1: -150 },
        turn: { sleeve_r0: [-5, 5], sleeve_r1: [-5, 5], sleeve_l0: [-5, 5], sleeve_l1: [-5, 5] },
      },
      {
        name: 'K3_sup',
        slots: { back_r0: 'k3_r0', back_r1: 'k3_r1', back_l0: 'k3_l0', back_l1: 'k3_l1', topwear: 'top_k3' },
        hides: ['sleeve_r0', 'sleeve_r1', 'sleeve_l0', 'sleeve_l1'],
        chains: ['arm_r', 'arm_l'],
        pose: {
          r_shoulder: kp3.r_shoulder!,
          r_elbow: kp3.r_elbow!,
          r_wrist: kp3.r_wrist!,
          l_shoulder: kp3.l_shoulder!,
          l_elbow: kp3.l_elbow!,
          l_wrist: kp3.l_wrist!,
        },
        drawn: { sleeve_r0: 95, sleeve_r1: 85, sleeve_l0: -85, sleeve_l1: -165 },
        turn: { sleeve_r0: [-20, 20], sleeve_r1: [-20, 20], sleeve_l0: [-15, 15], sleeve_l1: [-15, 15] },
        support: 'arm_l',
      },
    ],
  };

  return () => {
    const cs = setup({ rig: rigOpts, map: mapDoc, pose });
    const rigJsonPath = join(cs.rig, 'rig.json');
    const rigSpec = JSON.parse(readFileSync(rigJsonPath, 'utf8')) as {
      slots: Array<Record<string, unknown>>;
      skins: { default: Record<string, Record<string, unknown>> };
    };
    rigSpec.slots = [
      { name: 'back_r0', bone: 'sleeve_r0', attachment: null },
      { name: 'back_r1', bone: 'sleeve_r1', attachment: null },
      { name: 'back_l0', bone: 'sleeve_l0', attachment: null },
      { name: 'back_l1', bone: 'sleeve_l1', attachment: null },
      { name: 'topwear', bone: 'chest', attachment: 'seg' },
      ...rigSpec.slots,
    ];
    rigSpec.skins.default.back_r0 = { k1_r0: att, k3_r0: att };
    rigSpec.skins.default.back_r1 = { k1_r1: att, k3_r1: att };
    rigSpec.skins.default.back_l0 = { k1_l0: att, k3_l0: att };
    rigSpec.skins.default.back_l1 = { k1_l1: att, k3_l1: att };
    rigSpec.skins.default.topwear = { seg: att, top_k1: att, top_k2: att, top_k3: att };
    writeFileSync(rigJsonPath, JSON.stringify(rigSpec, null, 2));
    return cs;
  };
}

export function rotAt(outPath: string): (bone: string, f: number) => number {
  const tracks = motionOf(outPath).animations.dance!.tracks;
  return (bone: string, f: number): number =>
    wrap((tracks.find((t) => 'bone' in t && t.bone === bone && t.property === 'rotate')!.keys[f] as { v: number[] }).v[0]!);
}
