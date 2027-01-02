import { Usage, need, windowsOf } from './cli-values.ts';
import type { CompareArgs } from './runcompare.ts';

export function buildCompareArgs(f: Map<string, string>): CompareArgs {
  const pair = (x: string, y: string) => {
    if (f.has(x) !== f.has(y)) throw new Usage(`--${f.has(x) ? x : y} is given without --${f.has(x) ? y : x}; the two are read together, so both sides are measured the same way`);
  };
  pair('reference-hands', 'render-hands');
  pair('cloth-reference', 'cloth-render');
  let clothWindows: CompareArgs['clothWindows'];
  if (f.has('cloth-reference') && !f.has('cloth-windows')) throw new Usage('--cloth-reference and --cloth-render need --cloth-windows <t0-t1,...>: the figures are read per window');
  if (f.has('cloth-windows')) {
    if (!f.has('cloth-reference')) throw new Usage('--cloth-windows is given without --cloth-reference and --cloth-render');
    clothWindows = windowsOf(f.get('cloth-windows')!, '--cloth-windows');
  }
  return {
    reference: need(f, 'reference'),
    render: need(f, 'render'),
    map: need(f, 'map'),
    retargetReport: f.get('retarget-report'),
    referenceHands: f.get('reference-hands'),
    renderHands: f.get('render-hands'),
    clothReference: f.get('cloth-reference'),
    clothRender: f.get('cloth-render'),
    clothWindows,
    report: f.get('report'),
    sheet: f.get('sheet'),
  };
}
