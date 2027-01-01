import { Refusal } from './problems.ts';

export const refuse = (code: string, text: string): never => { throw new Refusal([{ code, text: `--depth-shade: ${text}` }]); };
export function shadeLimit(k: number): void {
  if (!Number.isFinite(k) || k < 0 || k > 1) refuse('DEPTH_SHADE_RANGE', `k ${k} must be a finite RGB multiplier in [0, 1]`);
}
