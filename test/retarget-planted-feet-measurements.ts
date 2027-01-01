import {
  join,
  readFileSync,
  poseRawAnimation,
  CLI,
  type Pt,
  type Ran,
  type Case,
  retarget,
  loadBuild,
  byName,
  motionOf,
} from './retarget-fixture.ts';

interface Rep {
  frameTimes: number[];
  landings: Array<{ bone: string; kind: string; worst: number; frame: number; tolerance: number; on?: 'support' | 'off-support' }>;
  feet: { rigLeg: { r: number; l: number }; supports: Array<{ side: 'r' | 'l'; frames: [number, number] }>; reading: { plants: Array<{ horizontalLegs: number; verticalLegs: number }> } };
  reduce: null | { ankleDrift: Array<{ bone: string; side: 'r' | 'l'; plant: number; reduce: number; units: number; legLengths: number; support?: { reduce: number; units: number; legLengths: number } | null }> };
}
interface Read {
  ran: Ran;
  rep: Rep;
  ankle: { r: Pt[]; l: Pt[] };
  /** Rotate (and scalex) key times on each leg bone, by frame index. */
  keyed: Map<string, Set<number>>;
}
/** One run: its report, and its gated build posed by rig-c, read independently — each shin's tip on every frame. */
function run(c: Case, extra: string[], cliPath = CLI): Read {
  const report = join(c.dir, 'report.json');
  const ran = retarget(c, [...extra, '--report', report], cliPath);
  if (ran.status !== 0) return { ran, rep: null as unknown as Rep, ankle: { r: [], l: [] }, keyed: new Map() };
  const rep = JSON.parse(readFileSync(report, 'utf8')) as Rep;
  const doc = loadBuild(c.build);
  const steps = rep.frameTimes.slice(1).map((t, i) => t - rep.frameTimes[i]!);
  const ankle: Read['ankle'] = { r: [], l: [] };
  for (const p of poseRawAnimation(doc, 'dance', steps, {}, 'animation')) {
    const b = byName(p.bones);
    for (const s of ['r', 'l'] as const) {
      const shin = b.get(`leg_${s}1`)!;
      ankle[s].push([shin.worldX + shin.a * 70, shin.worldY + shin.c * 70]);
    }
  }
  const keyed = new Map<string, Set<number>>();
  const frameOf = new Map(rep.frameTimes.map((t, i) => [Number(t.toFixed(6)), i]));
  for (const tr of motionOf(c.out).animations.dance!.tracks) {
    if (!['leg_r0', 'leg_r1', 'leg_l0', 'leg_l1'].includes(tr.bone) || (tr.property !== 'rotate' && tr.property !== 'scalex')) continue;
    keyed.set(`${tr.bone} ${tr.property}`, new Set(tr.keys.map((k) => frameOf.get(Number(k.t.toFixed(6))) ?? -1)));
  }
  return { ran, rep, ankle, keyed };
}
interface Figures {
  /** The supporting ankle against the dense run's, over every support frame: units. */
  max: number;
  p95: number;
  /** The same, in that side's rig leg at setup. */
  maxLegs: number;
  /** The posed build's own slide figure: the worst horizontal drift of a supporting ankle over a support span (the FEET line), leg lengths. */
  slide: number;
  /** The supporting ankle's largest move between two consecutive frames of one support span, leg lengths. */
  step: number;
}
function figures(dense: Read, x: Read): Figures {
  const errs: number[] = [];
  let maxLegs = 0;
  let step = 0;
  for (const s of dense.rep.feet.supports) {
    const leg = dense.rep.feet.rigLeg[s.side];
    for (let i = s.frames[0]; i <= s.frames[1]; i++) {
      const a = x.ankle[s.side][i]!;
      const d = dense.ankle[s.side][i]!;
      const e = Math.hypot(a[0] - d[0], a[1] - d[1]);
      errs.push(e);
      maxLegs = Math.max(maxLegs, e / leg);
      if (i > s.frames[0]) {
        const p = x.ankle[s.side][i - 1]!;
        step = Math.max(step, Math.hypot(a[0] - p[0], a[1] - p[1]) / leg);
      }
    }
  }
  errs.sort((p, q) => p - q);
  return { max: errs.at(-1)!, p95: errs[Math.min(errs.length - 1, Math.ceil(0.95 * errs.length) - 1)]!, maxLegs, slide: Math.max(...x.rep.feet.reading.plants.map((p) => p.horizontalLegs)), step };
}
const row = (name: string, f: Figures) => `  #251 ${name}: support-frame ankle vs dense max ${f.max.toExponential(3)} units (${f.maxLegs.toExponential(3)} leg lengths), p95 ${f.p95.toExponential(3)}; slide (FEET worst horizontal drift) ${f.slide.toFixed(5)} leg lengths; largest one-frame step ${f.step.toFixed(5)} leg lengths`;

/** The supporting side's ankle on its support frames: the report's support row, and the independent worst against the dense run. */
function held(dense: Read, x: Read): { rows: Rep['landings']; worst: number } {
  const rows = x.rep.landings.filter((l) => l.kind === 'foot' && l.on === 'support');
  return { rows, worst: figures(dense, x).max };
}

export { type Rep, run, figures, row, held };
