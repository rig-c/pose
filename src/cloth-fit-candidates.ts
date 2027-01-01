import type { CompiledDocument } from '@rig-c/core/core';
import type { discoverSkirtPhysics } from './cloth-physics.ts';
import type {
  ClothFitReport, ClothFitResult, ClothFitWindowReport, FittedPhysicsConstraint,
  FitSkirtPhysicsOptions, SkirtPhysicsGridEntry, SkirtPhysicsLinkParams,
} from './cloth-types.ts';
import { Refusal } from './problems.ts';

interface Candidate {
  candidate: number;
  family: 'rig' | 'cone' | 'uniform' | 'taper';
  rootSummary: SkirtPhysicsLinkParams;
  lowerSummary: SkirtPhysicsLinkParams;
  constraints: FittedPhysicsConstraint[];
}

export interface EvaluatedCandidate {
  def: Candidate;
  score: number;
  passes: number;
  checks: number;
  maxLinkDeg: number;
  folds: { frames: number; worstTriangles: number };
  windows: Record<string, ClothFitWindowReport>;
}

export function fitCandidates(
  discovered: ReturnType<typeof discoverSkirtPhysics>['constraints'], grid: readonly SkirtPhysicsGridEntry[],
): Candidate[] {
  const candidateDefs: Candidate[] = [];

  const rigConstraints: FittedPhysicsConstraint[] = discovered.map(({ record, link }) => ({
    name: record.name,
    bone: record.bone,
    link,
    inertia: Number(record.inertia.toFixed(5)),
    strength: Number(record.strength.toFixed(5)),
    damping: Number(record.damping.toFixed(5)),
    mass: Number((1 / record.massInverse).toFixed(5)),
    mix: Number(record.mix.toFixed(5)),
  }));
  const rigRoot = rigConstraints.find((c) => c.link === 0) ?? rigConstraints[0]!;
  const rigLower = rigConstraints.find((c) => c.link >= 1) ?? rigRoot;
  candidateDefs.push({
    candidate: 0,
    family: 'rig',
    rootSummary: { inertia: rigRoot.inertia, strength: rigRoot.strength, damping: rigRoot.damping, mass: rigRoot.mass, mix: rigRoot.mix },
    lowerSummary: { inertia: rigLower.inertia, strength: rigLower.strength, damping: rigLower.damping, mass: rigLower.mass, mix: rigLower.mix },
    constraints: rigConstraints,
  });

  grid.forEach((entry, idx) => {
    candidateDefs.push({
      candidate: idx + 1,
      family: entry.family,
      rootSummary: entry.root,
      lowerSummary: entry.lower,
      constraints: discovered.map(({ record, link }) => {
        const params = link === 0 ? entry.root : entry.lower;
        return {
          name: record.name,
          bone: record.bone,
          link,
          inertia: params.inertia,
          strength: params.strength,
          damping: params.damping,
          mass: params.mass,
          mix: params.mix,
        };
      }),
    });
  });
  return candidateDefs;
}

/** Format a link parameter set for `CLOTH` stdout lines. */
function formatLinkParams(p: SkirtPhysicsLinkParams): string {
  return `inertia=${p.inertia}, strength=${p.strength}, damping=${p.damping}, mass=${p.mass}, mix=${p.mix}`;
}

/** Select the fold-free winner and report the measurements used to rank it. */
export function selectFit(
  evaluated: readonly EvaluatedCandidate[], opts: FitSkirtPhysicsOptions, doc: CompiledDocument,
  skirtSlots: string[], stepsByAnim: readonly number[][],
): ClothFitResult {
  const foldFreeList = evaluated.filter((c) => c.folds.frames === 0);
  const eligible = opts.plant?.ignoreFolds === true ? evaluated : foldFreeList;
  if (eligible.length === 0) {
    const leastFolded = [...evaluated].sort(
      (a, b) =>
        a.folds.frames - b.folds.frames ||
        a.folds.worstTriangles - b.folds.worstTriangles ||
        a.def.candidate - b.def.candidate,
    )[0]!;
    const totalSteppedFrames = stepsByAnim.reduce((s, st) => s + st.length + 1, 0);
    const animLabels = doc.animations.map((a) => `"${a.name}"`).join(', ');
    throw new Refusal([
      {
        code: 'CLOTH_FIT_FOLDS',
        text: `every candidate of ${evaluated.length} folded slot(s) ${skirtSlots.map((s) => `"${s}"`).join(', ')} across animation(s) ${animLabels} (fewest: candidate #${leastFolded.def.candidate} (${leastFolded.def.family}) folded on ${leastFolded.folds.frames} of ${totalSteppedFrames} stepped frame(s), worst frame ${leastFolded.folds.worstTriangles} triangle(s)); adjust the skirt mesh weights or rest pose before fitting`,
      },
    ]);
  }

  const chosen = [...eligible].sort((a, b) => {
    if (Math.abs(a.score - b.score) > 1e-12) return a.score - b.score;
    if (a.passes !== b.passes) return b.passes - a.passes;
    if (Math.abs(a.maxLinkDeg - b.maxLinkDeg) > 1e-9) return a.maxLinkDeg - b.maxLinkDeg;
    return a.def.candidate - b.def.candidate;
  })[0]!;

  const constraintsMap: ClothFitReport['constraints'] = Object.fromEntries(
    chosen.def.constraints.map((c) => [
      c.name,
      {
        bone: c.bone,
        link: c.link,
        inertia: c.inertia,
        strength: c.strength,
        damping: c.damping,
        mass: c.mass,
        mix: c.mix,
      },
    ]),
  );

  const report: ClothFitReport = {
    slots: skirtSlots,
    constraints: constraintsMap,
    family: chosen.def.family,
    candidate: chosen.def.candidate,
    evaluated: evaluated.length,
    foldFree: foldFreeList.length,
    score: Number(chosen.score.toFixed(5)),
    passes: chosen.passes,
    checks: chosen.checks,
    maxLinkDeg: Number(chosen.maxLinkDeg.toFixed(3)),
    folds: chosen.folds,
    windows: chosen.windows,
  };

  const hasLower = chosen.def.constraints.some((c) => c.link >= 1);
  const paramSummary = hasLower
    ? `root ${formatLinkParams(chosen.def.rootSummary)}; lower ${formatLinkParams(chosen.def.lowerSummary)}`
    : formatLinkParams(chosen.def.rootSummary);
  const cNames = chosen.def.constraints.map((c) => c.name);
  const cLabel = cNames.length <= 2 ? cNames.join(', ') : `${cNames[0]} .. ${cNames[cNames.length - 1]}`;
  const lines: string[] = [
    `CLOTH  fit slot(s) ${skirtSlots.join(', ')} (${cNames.length} constraint(s): ${cLabel}) over ${evaluated.length} candidate(s) (${foldFreeList.length} fold-free): picked #${chosen.def.candidate} (${chosen.def.family}: ${paramSummary}) — score ${chosen.score.toFixed(3)} (${chosen.passes}/${chosen.checks} in band), max link turn ${chosen.maxLinkDeg.toFixed(1)}°, ${chosen.folds.frames} fold frame(s)`,
  ];
  for (const [wName, w] of Object.entries(chosen.windows)) {
    lines.push(
      `CLOTH  window ${wName} ${w.t[0]}–${w.t[1]}s: lag ${w.fitted.lag.toFixed(2)}f vs ref ${w.reference.lag.toFixed(2)}f [${w.bands.lag[0].toFixed(2)}, ${w.bands.lag[1].toFixed(2)}] ${w.pass.lag ? 'pass' : 'MISS'}, swingRatio ${w.fitted.swingRatio.toFixed(3)} vs ref ${w.reference.swingRatio.toFixed(3)} [${w.bands.swingRatio[0].toFixed(3)}, ${w.bands.swingRatio[1].toFixed(3)}] ${w.pass.swingRatio ? 'pass' : 'MISS'}, overshoot ${w.fitted.overshoot.toFixed(3)} vs ref ${w.reference.overshoot.toFixed(3)} [${w.bands.overshoot[0].toFixed(3)}, ${w.bands.overshoot[1].toFixed(3)}] ${w.pass.overshoot ? 'pass' : 'MISS'}`,
    );
  }

  return { report, constraints: chosen.def.constraints, lines };
}
