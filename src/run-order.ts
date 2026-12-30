import { depthLine, layersOf, type FrameLayers } from './depth.ts';
import { drawGapLines, drawOrderFromDepth, drawOrderLines, type DrawOrderReading } from './draworder.ts';
import { groupLines, keyGroups, missingLayoutGroups, resolveGroups, type GroupOrder } from './layout.ts';
import { orderFromSwing, swingLines } from './swing.ts';
import type { RunInputs } from './run-inputs.ts';
import type { SolvedPose } from './run-solve.ts';

export function resolveDrawOrder(inputs: RunInputs, solved: SolvedPose, say: (line: string) => void) {
  const { a, seq, frames, map, input, layout } = inputs;
  const { doc0, rest, slots, r } = solved;
  // rig-c/pose#281: the limbs' front-to-back order from the sequence's depth, only when it carries depth.
  const layers: FrameLayers[] | null = seq.frames.some((x) => x.depth !== undefined) ? frames.map((j, i) => layersOf(j, seq.frames[i]!.depth ?? {})) : null;
  if (layers !== null) say(`  ${depthLine(layers, seq.frames, seq.cleaned!.params.depth?.gait ?? null)}`);
  // rig-c/pose#304: with --draw-order depth, the legs' draw order keyed from the depth (#336: at the joint the recorded gait names).
  const legOrder: DrawOrderReading | null = a.drawOrder === 'depth' && layers !== null ? drawOrderFromDepth(layers, frames, seq.frames.map((x) => x.depth), r.times, map, rest, doc0.slots, input.sets, seq.cleaned!.params.loop, seq.cleaned!.params.depth?.gait ?? null) : null;
  // rig-c/pose#346: each bound layout group (a forearm) against its target, merged into the legs' timeline.
  let drawOrder = legOrder;
  let layoutGroups: GroupOrder[] | null = null;
  if (legOrder !== null && layout !== null) {
    const names = doc0.slots.map((x) => x.name);
    const legRuns = legOrder.pairs.filter((x) => x.keyed).flatMap((x): Array<[number, number]> => {
      const ix = [...x.slots.a, ...x.slots.b].map((n) => names.indexOf(n)).sort((u, v) => u - v);
      const runs: Array<[number, number]> = [];
      for (const i of ix) {
        const last = runs[runs.length - 1];
        if (last !== undefined && i === last[1] + 1) last[1] = i;
        else runs.push([i, i]);
      }
      return runs;
    });
    const resolved = resolveGroups(layout, map.layout ?? [], map, rest, doc0.slots, legRuns);
    resolved.problems.throwIfAny();
    const keyed = keyGroups(legOrder, resolved.groups, frames, seq.frames.map((x) => x.depth), r.times, doc0.slots, seq.cleaned!.params.loop);
    drawOrder = keyed.reading;
    layoutGroups = keyed.groups;
  }
  if (legOrder !== null && layout === null) layoutGroups = missingLayoutGroups(map, rest, doc0.slots, r.times.length);
  if (legOrder !== null) for (const l of [...drawOrderLines(legOrder), ...drawGapLines(legOrder)]) say(`  ${l}`);
  if (layoutGroups !== null && drawOrder !== null) for (const l of groupLines(layoutGroups, drawOrder.keys)) say(`  ${l}`);
  const authoredOrder = orderFromSwing(drawOrder, map, rest, doc0.slots, slots, r.shown, r.slotSets, r.times);
  drawOrder = authoredOrder.reading;
  for (const line of swingLines(authoredOrder.swings)) say(`  SWING  ${line}`);
  return { layers, drawOrder, layoutGroups, authoredOrder };
}
