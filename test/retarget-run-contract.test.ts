import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript-api';
import * as retarget from '../src/retarget.ts';
import * as run from '../src/run.ts';

// Frozen from the declarations and named re-exports before the split (dbad2c69).
const surface = {
  'retarget.ts': {
    values: `
      END_ON_GAP END_ON_SECONDS HEAD_ANCHOR_FRAME HELD_MISS NOD_RESIDUAL_HEAD_GAIN
      NOD_RESIDUAL_PITCH_GAIN RANGE_GAP REACH_OFFSET REACH_ORIGIN_WARN SHORT_STEP_CAP
      SHORT_STEP_FRACTION TURN_FRACTION TURN_GAP TURN_LINES TURN_SECONDS bendFreeRemedy
      bendGroupLine bendGroups bendLine capShortSteps closeAnimationLoop endOnLine flipLine hipOf
      holdAcross holdLine holdShort isAcross meanSecondDiff mergeRuns nodLine pelvisLine
      pictureAngle pointOn rangeLine reachCostLine reachOriginLine reachOriginWarn restAngle
      retarget shortLine spreadFlips turnLine withinPx wrap`.trim().split(/\s+/),
    types: `
      Animation BendEvent BendGroup EndOn FigureScaleFrame FigureScaleReading Flip HeadNodReading
      Hips Hold MotionKey MotionTrack NodSkipped NodWindow PelvisReading Pivot RangeDemand
      ReachOrigin ReachReading Retarget RetargetOptions ScaleBand ScaleFit Short SliderTrack
      TorsoAnchor Turn`.trim().split(/\s+/),
  },
  'run.ts': {
    values: `
      ankleDriftLine assertReportInputs blendLines cameraLine chainsText defaultReportPath floorLine
      footReduce gateLine heldLine holdParents legScaleLine legScaleNoClamp legTolerance lineOf
      notCleaned openTravelLine posedFeetLines readReportInput reduceTolerances reportLine
      runRetarget scaleFitLines segmentClause segmentLine setupLegs shearRemedy signalLines
      stanceLines stanceUnitLine summaryLines supportScaleLine travelLine unreadMotionHint
      unreadMotionLine unsmoothedLine`.trim().split(/\s+/),
    types: `
      AnkleDrift ReduceHeld ReportInputSnapshot RetargetArgs RunResult StanceUnit SummaryInput`.trim().split(/\s+/),
  },
};

const dir = join(import.meta.dir, '../src');
const files = readdirSync(dir).filter(name => /^(retarget|run)(-.*)?\.ts$/.test(name)).sort();
const parse = (name: string, text: string) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
const sources = new Map(files.map(name => [name, parse(name, readFileSync(join(dir, name), 'utf8'))]));

for (const [name, api] of [['retarget.ts', retarget], ['run.ts', run]] as const) {
  test(name + ' preserves named value and type exports', () => {
    const values: string[] = [], types: string[] = [];
    for (const s of sources.get(name)!.statements) {
      // Raw-source mutation tests also pin some implementations in the entry files.
      if (!ts.isExportDeclaration(s)) {
        if (ts.isFunctionDeclaration(s) && s.name && s.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
          values.push(s.name.text);
        } else if (ts.canHaveModifiers(s) && ts.getModifiers(s)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
          throw Error('Unexpected export in ' + name + ': ' + s.getText());
        }
        continue;
      }
      if (!s.moduleSpecifier || !s.exportClause || !ts.isNamedExports(s.exportClause)) {
        throw Error('Expected an explicit re-export in ' + name + ': ' + s.getText());
      }
      for (const item of s.exportClause.elements) {
        (s.isTypeOnly || item.isTypeOnly ? types : values).push(item.name.text);
      }
    }
    expect(values.sort()).toEqual(surface[name].values);
    expect(types.sort()).toEqual(surface[name].types);
    expect(Object.keys(api).sort()).toEqual(surface[name].values);
    console.log(name, values.length, 'values', types.length, 'types');
  });
}

// Include type-only dependencies, even though they disappear from the runtime graph.
function dependencies(source: ts.SourceFile): Set<string> {
  const edges = new Set<string>();
  function visit(node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.AnyKeyword) throw Error(source.fileName + ': explicit any');
    const spec = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) ? node.argument.literal
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0]
      : undefined;
    if (spec && ts.isStringLiteralLike(spec) && spec.text.startsWith('.')) {
      const target = files.find(file => resolve(dir, spec.text) === join(dir, file));
      if (target) edges.add(target);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return edges;
}

function checkGraph(graph: Map<string, Set<string>>): void {
  const done = new Set<string>();
  function visit(name: string, path: string[]): void {
    if (path.includes(name)) throw Error('Cycle: ' + [...path, name].join(' -> '));
    if (done.has(name)) return;
    for (const next of graph.get(name)!) visit(next, [...path, name]);
    done.add(name);
  }
  for (const name of graph.keys()) visit(name, []);
}

test('retarget and run modules have no cycles or explicit any', () => {
  const graph = new Map(files.map(name => [name, dependencies(sources.get(name)!)]));
  checkGraph(graph);
  console.log(graph.size, 'modules', [...graph.values()].reduce((n, edges) => n + edges.size, 0), 'distinct edges');
});

test('a type-only return edge closes a cycle and an any cast is refused', () => {
  const forward = dependencies(parse('run.ts', "export { retarget } from './retarget.ts';"));
  const back = dependencies(parse('retarget.ts', "import type { RunResult } from './run.ts';"));
  expect(() => checkGraph(new Map([['run.ts', forward], ['retarget.ts', back]]))).toThrow('Cycle:');
  expect(() => dependencies(parse('run.ts', 'const x = 1 as any;'))).toThrow('explicit any');
});
