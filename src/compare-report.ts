import {
  type Finding,
  type UnitResult,
  type Comparison,
  COMPARE_SPEC,
  FINDING_SECONDS,
  FINDING_GAP,
  TIME_TOLERANCE,
  BARS,
} from './compare-model.ts';

// --- lines -----------------------------------------------------------------
const deg = (v: number) => `${v.toFixed(1)}°`;

const spanOf = (frames: [number, number], times: readonly number[]): string =>
  frames[0] === frames[1] ? `frame ${frames[0]} (t=${times[frames[0]]!.toFixed(3)}s)` : `frames ${frames[0]}–${frames[1]} (t=${times[frames[0]]!.toFixed(3)}–${times[frames[1]]!.toFixed(3)}s)`;

/** A finding's figure as a line reads it. */
export function figureText(f: Finding): string {
  const w = f.worst;
  switch (f.figureUnit) {
    case 'deg':
      return `${deg(w.figure)} (reference ${deg(w.reference!)}, render ${deg(w.render!)})`;
    case 'score gap':
      return `render ${w.render!.toFixed(2)} where the reference is ${w.reference!.toFixed(2)}`;
    case 'hip widths per frame':
      return `render ${w.render!.toFixed(3)} hip widths/frame where the reference is ${w.reference!.toFixed(3)}`;
    case 'range ratio':
      return `render range ${w.render!.toFixed(3)} = ${w.figure.toFixed(2)} × the reference's ${w.reference!.toFixed(3)}`;
    default:
      return `render ${w.render!.toFixed(3)}, reference ${w.reference!.toFixed(3)}`;
  }
}

export function findingLine(f: Finding, times: readonly number[]): string {
  const at = f.unit === 'cloth' ? '' : ` at frame ${f.worst.frame} (t=${f.worst.t.toFixed(3)}s)`;
  const what = f.unit === 'body' ? `${f.subject}: no bounce — ${figureText(f)}`
    : f.unit === 'cloth' ? `${f.subject} — ${figureText(f)}`
      : `${f.subject} (${f.points.join(' → ')}) — worst ${figureText(f)}${at}`;
  const fix = f.fix === null ? `fix: not derivable (${f.fixWhy})` : `fix: ${f.fix} (${f.fixWhy})`;
  return `${f.unit} ${f.measure} ${what}; ${spanOf(f.frames, times)}, ${f.seconds.toFixed(3)}s, ${f.over} frame(s) over the bar ${f.bar}; ${fix}`;
}

/** One line per unit: its findings, each measure's worst figure, and the frames over the bar. */
export function summaryLine(u: UnitResult, times: readonly number[]): string {
  const k = u.measures.reduce((s, m) => s + m.findings.length, 0);
  const head = `${k} finding${k === 1 ? '' : 's'}`;
  if (u.notMeasured !== null) return `${head} — not measured: ${u.notMeasured}`;
  const parts = u.measures.map((m) => {
    const src = m.source === null ? '' : ` from ${m.source}`;
    if (m.notMeasured !== null && m.findings.length === 0 && m.ranges === undefined) return `${m.label}${src}: not measured (${m.notMeasured})`;
    const nm = m.notMeasured === null ? '' : `; not measured: ${m.notMeasured}`;
    if (m.ranges !== undefined) {
      const r = Object.values(m.ranges)[0]!;
      return `${m.label}: ${m.findings.length} finding${m.findings.length === 1 ? '' : 's'}, render range ${r.render.toFixed(3)} against the reference's ${r.reference.toFixed(3)}${r.reference > 0 ? ` (${(r.render / r.reference).toFixed(2)} ×)` : ''}, bar ${m.bar}${nm}`;
    }
    const worst = m.findings[0];
    const w = worst === undefined ? 'worst —' : `worst ${figureText(worst)} on ${worst.subject}${worst.unit === 'cloth' ? '' : ` at frame ${worst.worst.frame} (t=${times[worst.worst.frame]!.toFixed(3)}s)`}`;
    const overText = u.unit === 'cloth' ? `${m.overBar} window(s) over the bar` : `${m.overBar} frame(s) over the bar`;
    return `${m.label}${src}: ${m.findings.length} finding${m.findings.length === 1 ? '' : 's'}, ${w}, ${overText} (${m.bar})${nm}`;
  });
  return `${head} — ${parts.join('; ')}`;
}

/** The comparison as `rig-pose-compare/1` JSON, numbers rounded once here. */
export function writeComparison(c: Comparison, inputs: Record<string, string | null>): string {
  const r = (v: number) => (Number.isFinite(v) ? Number(v.toFixed(4)) : null);
  const doc = {
    spec: COMPARE_SPEC,
    inputs,
    frames: c.frames,
    duration: c.duration,
    hipWidth: c.hipWidth,
    torso: c.torso,
    rule: { findingSeconds: FINDING_SECONDS, findingGap: FINDING_GAP, timeTolerance: TIME_TOLERANCE },
    bars: BARS,
    units: c.units.map((u) => ({
      unit: u.unit,
      findings: u.measures.reduce((s, m) => s + m.findings.length, 0),
      notMeasured: u.notMeasured,
      measures: u.measures.map((m) => ({
        measure: m.measure,
        subjects: m.subjects,
        source: m.source,
        findings: m.findings.length,
        overBar: m.overBar,
        notMeasured: m.notMeasured,
        bar: m.bar,
        ...(m.ranges !== undefined ? { ranges: m.ranges } : {}),
      })),
    })),
    findings: c.findings.map((f) => ({
      unit: f.unit, measure: f.measure, subject: f.subject, points: f.points, chain: f.chain, frames: f.frames, seconds: f.seconds, over: f.over,
      worst: f.worst, figureUnit: f.figureUnit, bar: f.bar, fix: f.fix, fixWhy: f.fixWhy,
    })),
    cloth: c.cloth,
  };
  return `${JSON.stringify(doc, (_k, v: unknown) => (typeof v === 'number' ? r(v) : v), 2)}\n`;
}
