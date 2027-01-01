import { Usage, num } from './cli-values.ts';

export function flipOf(f: Map<string, string>): number | 'off' {
  if (!f.has('flip') || f.get('flip') === 'off') return 'off';
  return num(f, 'flip', 90, (v) => v > 0 && v < 180, 'off, or degrees in (0, 180) — a one-frame turn is never more than 180°');
}

export function shortOf(f: Map<string, string>): number | 'off' {
  if (!f.has('short') || f.get('short') === 'off') return 'off';
  return num(f, 'short', 0.35, (v) => v > 0 && v < 1, 'off, or a fraction in (0, 1) of the segment\'s median picture length');
}

export function legScaleOf(f: Map<string, string>): [number, number] | 'off' {
  const v = f.get('leg-scale');
  if (v === undefined || v === 'off') return 'off';
  const parts = v.split(',').map((x) => (x.trim() === '' ? NaN : Number(x)));
  if (parts.length !== 2 || !parts.every((x) => Number.isFinite(x)) || !(parts[0]! > 0) || parts[0]! > 1 || parts[1]! < 1) {
    throw new Usage(`--leg-scale is "${v}"; it must be off, or min,max with 0 < min ≤ 1 ≤ max (the scale of a leg segment against its straight length, e.g. 0.8,1.05)`);
  }
  return [parts[0]!, parts[1]!];
}

export function depthShadeOf(f: Map<string, string>): number {
  const raw = f.get('depth-shade')!;
  const k = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(k) || k < 0 || k > 1) throw new Usage(`--depth-shade is "${raw}"; expected a finite RGB multiplier in [0, 1]`);
  return k;
}

export function depthShadeChainsOf(raw: string): string[] {
  const names = raw.split(',').map(name => name.trim());
  if (names.some(name => name === '')) throw new Usage(`--depth-shade-chains is "${raw}"; expected nonempty comma-separated map chain names`);
  return [...new Set(names)];
}

export function depthScaleOf(f: Map<string, string>): [number, number] {
  const v = f.get('depth-scale')!;
  const parts = v.split(',').map(x => x.trim() === '' ? NaN : Number(x));
  if (parts.length !== 2 || !parts.every(Number.isFinite) || !(parts[0]! > 0 && parts[0]! <= 1 && parts[1]! >= 1)) throw new Usage(`--depth-scale is "${v}"; expected min,max with 0 < min <= 1 <= max`);
  return [parts[0]!, parts[1]!];
}

/** --stance (rig-c/pose#60): off unless given, and only with --plant-feet. */
export function stanceOf(f: Map<string, string>): number | 'off' {
  if (!f.has('stance') || f.get('stance') === 'off') return 'off';
  const v = num(f, 'stance', 0, (n) => n > 0 && n < 1, 'off, or leg lengths in (0, 1)');
  if (!f.has('plant-feet')) throw new Usage(`--stance is "${f.get('stance')}" without --plant-feet; it plants the free foot beside the supporting one that --plant-feet holds`);
  return v;
}

/** --floor (rig-c/pose#85): the floor's world y, only with --plant-feet; absent, the median of the spans' planted heights. */
export function floorOf(f: Map<string, string>): { floor?: number } {
  if (!f.has('floor')) return {};
  const v = num(f, 'floor', 0, () => true, 'a world y in rig units (a finite number)');
  if (!f.has('plant-feet')) throw new Usage(`--floor is "${f.get('floor')}" without --plant-feet; it is the floor --plant-feet plants every support span on`);
  return { floor: v };
}

/** --reduce and --reduce-hip (rig-c/pose#32): off unless given; the hip only with the bones. --reduce-keep-planted (rig-c/pose#251): only with both --reduce and --plant-feet. */
export function reduceOf(f: Map<string, string>): { reduce?: number; reduceChains?: Record<string, number>; reduceHip?: number; reduceKeepPlanted?: true } {
  if (f.has('reduce-keep-planted')) {
    const missing = ['reduce', 'plant-feet'].filter((x) => !f.has(x));
    if (missing.length > 0) throw new Usage(`--reduce-keep-planted is given without ${missing.map((x) => `--${x}`).join(' and ')}; it keeps the support spans --plant-feet reads at dense keys inside the reduction --reduce makes`);
  }
  if (!f.has('reduce')) {
    if (f.has('reduce-hip')) throw new Usage('--reduce-hip is given without --reduce; the hip is thinned with the bones, not alone');
    return {};
  }
  const keep = f.has('reduce-keep-planted') ? { reduceKeepPlanted: true as const } : {};
  // rig-c/pose#283: "<deg>,<chain>=<deg>,…" — the first item every chain's tolerance, then a map chain's own.
  const [head, ...rest] = f.get('reduce')!.split(',');
  const reduce = rest.length === 0 ? num(f, 'reduce', 0, (n) => n > 0 && n < 180, 'degrees in (0, 180)') : Number(head);
  if (rest.length > 0 && (head === '' || !(reduce > 0 && reduce < 180))) throw new Usage(`--reduce is "${f.get('reduce')}"; its first item "${head}" must be degrees in (0, 180), every chain's tolerance, before any <chain>=<deg>`);
  const chains: Record<string, number> = Object.create(null);
  for (const item of rest) {
    const m = /^([^=\s]+)=(.*)$/.exec(item);
    if (m === null) throw new Usage(`--reduce is "${f.get('reduce')}"; "${item}" is not <chain>=<deg> (a chain the map names, then its tolerance in degrees)`);
    if (Object.hasOwn(chains, m[1]!)) throw new Usage(`--reduce is "${f.get('reduce')}"; chain "${m[1]}" is given twice`);
    const v = Number(m[2]);
    if (m[2] === '' || !Number.isFinite(v) || !(v > 0 && v < 180)) throw new Usage(`--reduce is "${f.get('reduce')}"; chain "${m[1]}" is "${m[2]}", and it must be degrees in (0, 180)`);
    chains[m[1]!] = v;
  }
  const per = rest.length === 0 ? {} : { reduceChains: chains };
  return f.has('reduce-hip') ? { reduce, ...per, reduceHip: num(f, 'reduce-hip', 0, (n) => n > 0, 'rig units > 0'), ...keep } : { reduce, ...per, ...keep };
}
