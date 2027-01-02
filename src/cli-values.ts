import { parseWindows, type ClothWindow } from './compare.ts';

export class Usage extends Error {}

export function need(f: Map<string, string>, name: string, alias?: string): string {
  const v = f.get(name);
  if (v === undefined) throw new Usage(alias === undefined ? `--${name} is required` : `--${alias} (or --${name}) is required`);
  return v;
}

export function num(f: Map<string, string>, name: string, dflt: number, ok: (n: number) => boolean, what: string): number {
  const v = f.get(name);
  if (v === undefined) return dflt;
  if (v.trim() === '') throw new Usage(`--${name} is blank; it must be a number`);
  const n = Number(v);
  if (!Number.isFinite(n) || !ok(n)) throw new Usage(`--${name} is "${v}"; it must be ${what}`);
  return n;
}

export function animationNameOf(name: string, flag = '--animation'): string {
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) {
    throw new Usage(`${flag} is "${name}"; an animation name here is letters, digits, _ . -`);
  }
  return name;
}

export function windowsOf(raw: string, flag: string): ClothWindow[] {
  const w = parseWindows(raw);
  if (typeof w === 'string') {
    throw new Usage(`${flag} is "${raw}": ${w}; it must be t0-t1[,t0-t1...] in seconds`);
  }
  return w;
}

export function skirtSlotsOf(raw: string, flag = '--skirt-slots'): string[] {
  const parts = raw.split(',').map((s) => s.trim());
  if (parts.length === 0 || parts.some((s) => s.length === 0)) {
    throw new Usage(`${flag} is "${raw}"; it must be one or more comma-separated slot names`);
  }
  return [...new Set(parts)];
}
