import type { Stance } from './legs.ts';
import type { FeetReading, JitterRow, Landing } from './verify.ts';

/** The GATE line's text: the profile and rig-c's own summary of the green build. */
export function gateLine(profile: string, summary: string | null): string {
  return `rigc build --profile ${profile}: green${summary === null ? '' : ` — ${summary}`}`;
}

/** The FEET lines of the posed build: the lowest ankle's range, and the supporting ankle's worst over the support spans. */
export function posedFeetLines(f: FeetReading): string[] {
  const out = [`the posed build, outside jumps: the lowest ankle's vertical range ${lowestText(f)} (rig leg r ${f.legLength.r.toFixed(1)}, l ${f.legLength.l.toFixed(1)} units) over ${f.lowest.frames} frames`];
  const plant = plantText(f);
  if (plant !== null) out.push(`the supporting ankle over each support span: ${plant}`);
  return out;
}

const lowestText = (f: FeetReading): string => `${f.lowest.range.toFixed(2)} units = ${f.lowest.legs.toFixed(4)} leg lengths`;

function plantText(f: FeetReading): string | null {
  const worst = (k: 'verticalLegs' | 'horizontalLegs') => f.plants.reduce<(typeof f.plants)[number] | null>((m, x) => (m === null || x[k] > m[k] ? x : m), null);
  const wv = worst('verticalLegs');
  const wh = worst('horizontalLegs');
  if (wv === null || wh === null) return null;
  return `worst vertical range ${wv.vertical.toFixed(2)} units = ${wv.verticalLegs.toFixed(4)} leg lengths (${wv.side} ${wv.frames[0]}–${wv.frames[1]}), worst horizontal drift ${wh.horizontal.toFixed(2)} units = ${wh.horizontalLegs.toFixed(4)} leg lengths (${wh.side} ${wh.frames[0]}–${wh.frames[1]})`;
}

/** What `--summary` reads (rig-c/pose#238): the same records the full lines print. */
export interface SummaryInput {
  gate: string;
  feet: FeetReading | null;
  stance: Stance | null;
  jitter: readonly JitterRow[];
  landings: readonly Landing[];
  times: readonly number[];
}

/**
 * `--summary`'s lines (rig-c/pose#238), one per measure, in the order a second
 * run is compared on: GATE (the GATE line), FEET (the posed build's two FEET
 * lines, joined), LIFT (the STANCE runs counted), JITTER (the JITTER rows' worst
 * ratio) and LAND (each landing kind's worst against its tolerance). Each figure
 * is formatted as the full line formats it, from the same record.
 */
export function summaryLines(x: SummaryInput): string[] {
  const out = [`GATE   ${x.gate}`];
  if (x.feet === null) out.push('FEET   not measured: the map maps no legs');
  else {
    const plant = plantText(x.feet);
    out.push(`FEET   lowest ankle's vertical range ${lowestText(x.feet)} over ${x.feet.lowest.frames} frames; supporting ankle ${plant ?? 'over no support span'}`);
  }
  if (x.stance === null) out.push('LIFT   not read (no --stance)');
  else {
    const own = x.stance.runs.filter((r) => r.absorbed !== true);
    const count = (state: Stance['runs'][number]['state']) => {
      const rs = own.filter((r) => r.state === state);
      return { runs: rs.length, frames: rs.reduce((t, r) => t + r.frames[1] - r.frames[0] + 1, 0), rs };
    };
    const lifted = count('lifted'), both = count('both'), below = count('below');
    const top = lifted.rs.reduce<Stance['runs'][number] | null>((m, r) => (m === null || r.maxHeight > m.maxHeight ? r : m), null);
    out.push(`LIFT   lifted ${lifted.runs} run(s), ${lifted.frames} frame(s)${top === null ? '' : `, highest ${top.maxHeight.toFixed(4)} leg lengths (${top.side} ${spanText(top.frames)})`}; planted both ${both.runs} run(s), ${both.frames} frame(s); below ${below.runs} run(s), ${below.frames} frame(s); ${x.stance.over.length} past the bounds`);
  }
  const read = x.jitter.filter((j) => j.ratio !== null);
  const worst = read.reduce<JitterRow | null>((m, j) => (m === null || j.ratio! > m.ratio! ? j : m), null);
  const still = x.jitter.filter((j) => j.triples > 0 && j.ratio === null).length;
  const unread = x.jitter.filter((j) => j.triples === 0).length;
  out.push(`JITTER ${x.jitter.length} bone(s): ${worst === null ? 'no ratio read' : `worst ${worst.ratio!.toFixed(2)}× on bone "${worst.bone}" (${worst.rig!.toFixed(4)}°/f² against its pair's ${worst.pair!.toFixed(4)}°/f²)`}; ${still} still pair(s), ${unread} not measured`);
  const kinds: Array<[Landing['kind'], string, string]> = [['angle', 'aim', '°'], ['origin', 'origin', ' units'], ['scale', 'scale', ' of its setup length'], ['foot', 'ankle', ' units']];
  const parts = kinds.flatMap(([kind, what, unit]) => {
    const ls = x.landings.filter((l) => l.kind === kind);
    if (ls.length === 0) return [];
    const w = ls.reduce((m, l) => (l.worst > m.worst ? l : m));
    const tol = kind === 'foot' ? Number(w.tolerance.toPrecision(3)) : w.tolerance;
    return [`${what} ${ls.length}, worst ${w.worst.toPrecision(3)}${unit} on bone "${w.bone}" at frame ${w.frame} (t=${x.times[w.frame]!.toFixed(3)}s), tolerance ${tol}${unit}`];
  });
  out.push(`LAND   ${x.landings.length} landed: ${parts.join('; ') || 'none'}`);
  return out;
}

const spanText = (x: [number, number]) => (x[0] === x[1] ? `${x[0]}` : `${x[0]}–${x[1]}`);
