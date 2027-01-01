import type { Chain } from './map-model.ts';

/** Iterate indices explicitly. Array.every skips holes in in-memory inputs. */
export function denseList<T>(raw: unknown, accepts: (value: unknown) => value is T): raw is T[] {
  if (!Array.isArray(raw)) return false;
  for (let i = 0; i < raw.length; i++) if (!Object.hasOwn(raw, i) || !accepts(raw[i])) return false;
  return true;
}

export function namesOf(raw: unknown): string[] | null {
  return denseList(raw, (x): x is string => typeof x === 'string' && x !== '') ? raw : null;
}

/** The map reader supplies dense chains. Protect direct callers from holes in the same lists. */
export function missingChain(chains: readonly Chain[]): string | undefined {
  for (const [i, c] of chains.entries()) {
    if (!Object.hasOwn(chains, i) || !c) return `chains[${i}] is missing; each entry must name a chain`;
    for (const key of ['bones', 'joints'] as const) {
      const list = c[key];
      for (let j = 0; j < list.length; j++) {
        if (!Object.hasOwn(list, j)) return `chain "${c.name}" has no ${key}[${j}]; each entry needs a name`;
      }
    }
  }
}

export function finitePair(raw: unknown): raw is [number, number] {
  return Array.isArray(raw) && raw.length === 2 && Object.hasOwn(raw, 0) && Object.hasOwn(raw, 1)
    && Number.isFinite(raw[0]) && Number.isFinite(raw[1]);
}
