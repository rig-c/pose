import type { M2 } from './legs-model.ts';

/** A finite matrix can still lose an axis to underflow or a failed noScale normalization. */
export function posedMatrixProblem(
  bone: string, parent: string | null, world: M2, setup: M2, xScale: number | null,
): string | null {
  if (!world.every(Number.isFinite)) return `bone "${bone}" has posed world matrix [${world}]; the leg path needs finite components`;
  if (xScale !== null && xScale !== 0 && (setup[0] !== 0 || setup[2] !== 0) && world[0] === 0 && world[2] === 0) {
    const under = parent === null ? '' : ` under "${parent}"`;
    return `bone "${bone}" has a collapsed posed x axis${under} at x scale ${xScale}; the leg path needs a nonzero axis for a nonzero requested scale`;
  }
  return null;
}
