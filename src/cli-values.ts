export class Usage extends Error {}

export function need(f: Map<string, string>, name: string, alias?: string): string {
  const v = f.get(name);
  if (v === undefined) throw new Usage(alias === undefined ? `--${name} is required` : `--${alias} (or --${name}) is required`);
  return v;
}

export function num(f: Map<string, string>, name: string, dflt: number, ok: (n: number) => boolean, what: string): number {
  const v = f.get(name);
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!Number.isFinite(n) || !ok(n)) throw new Usage(`--${name} is "${v}"; it must be ${what}`);
  return n;
}
