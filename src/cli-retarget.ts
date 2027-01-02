import { Usage, animationNameOf, need, num, skirtSlotsOf, windowsOf } from './cli-values.ts';
import { PROVENANCE_FILE } from './provenance.ts';
import type { RetargetArgs } from './run-types.ts';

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
  const [rawHead, ...rest] = f.get('reduce')!.split(',');
  const head = rawHead!.trim();
  const reduce = rest.length === 0 ? num(f, 'reduce', 0, (n) => n > 0 && n < 180, 'degrees in (0, 180)') : Number(head);
  if (rest.length > 0 && (head === '' || !Number.isFinite(reduce) || !(reduce > 0 && reduce < 180))) throw new Usage(`--reduce is "${f.get('reduce')}"; its first item "${rawHead}" must be degrees in (0, 180), every chain's tolerance, before any <chain>=<deg>`);
  const chains: Record<string, number> = Object.create(null);
  for (const item of rest) {
    const m = /^([^=\s]+)=(.*)$/.exec(item);
    if (m === null) throw new Usage(`--reduce is "${f.get('reduce')}"; "${item}" is not <chain>=<deg> (a chain the map names, then its tolerance in degrees)`);
    if (Object.hasOwn(chains, m[1]!)) throw new Usage(`--reduce is "${f.get('reduce')}"; chain "${m[1]}" is given twice`);
    const rawVal = m[2]!.trim();
    const v = Number(rawVal);
    if (rawVal === '' || !Number.isFinite(v) || !(v > 0 && v < 180)) throw new Usage(`--reduce is "${f.get('reduce')}"; chain "${m[1]}" is "${m[2]}", and it must be degrees in (0, 180)`);
    chains[m[1]!] = v;
  }
  const per = rest.length === 0 ? {} : { reduceChains: chains };
  return f.has('reduce-hip') ? { reduce, ...per, reduceHip: num(f, 'reduce-hip', 0, (n) => n > 0, 'rig units > 0'), ...keep } : { reduce, ...per, ...keep };
}

export function buildRetargetArgs(f: Map<string, string>, profile: RetargetArgs['profile'], nameFlag: '--name' | '--animation'): RetargetArgs {
  if (f.has('depth-shade-chains') && !f.has('depth-shade')) throw new Usage('--depth-shade-chains needs --depth-shade; it selects the mapped limb chains to shade');
  if (f.has('verbose') && f.has('summary')) throw new Usage('--verbose and --summary are both given; --verbose prints every line in full and --summary one line per measure, so give one');
  if (f.has('reference') && !f.has('build')) throw new Usage(`--reference needs --build: the record it goes in is written beside the build (${PROVENANCE_FILE})`);
  if (f.has('cloth-windows') && !f.has('cloth-track')) throw new Usage('--cloth-windows is given without --cloth-track; it names the windows --cloth-track fits over');
  if (f.has('skirt-slots') && !f.has('cloth-track')) throw new Usage('--skirt-slots is given without --cloth-track; it names the skirt slots --cloth-track measures');
  const clothWindows = f.has('cloth-windows') ? windowsOf(f.get('cloth-windows')!, '--cloth-windows') : undefined;
  const skirtSlots = f.has('skirt-slots') ? skirtSlotsOf(f.get('skirt-slots')!) : undefined;
  const bends = f.get('bends') ?? 'refuse';
  if (bends !== 'refuse' && bends !== 'clamp') throw new Usage(`--bends is "${bends}"; it must be refuse or clamp`);
  const switchAt = f.get('switch-at') ?? 'first';
  if (switchAt !== 'peak' && switchAt !== 'first') throw new Usage(`--switch-at is "${switchAt}"; it must be peak or first`);
  const drawOrder = f.get('draw-order');
  if (drawOrder !== undefined && drawOrder !== 'depth') throw new Usage(`--draw-order is "${drawOrder}"; it must be depth (the order is keyed from the sequence's depth, rig-c/pose#304)`);
  const name = animationNameOf(f.get('name') ?? 'dance', nameFlag);
  return {
    rig: need(f, 'rig'),
    map: need(f, 'map'),
    pose: need(f, 'pose', 'sequence'),
    out: need(f, 'out'),
    name,
    coco: f.has('coco'),
    person: f.get('person'),
    baseMotion: f.get('base-motion'),
    images: f.get('images'),
    minScore: num(f, 'min-score', 0.3, (n) => n >= 0, 'a number ≥ 0'),
    smoothAlias: f.get('smooth'),
    flip: flipOf(f),
    short: shortOf(f),
    legScale: legScaleOf(f),
    ...(f.has('depth-scale') ? { depthScale: depthScaleOf(f) } : {}),
    ...(f.has('depth-shade') ? { depthShade: depthShadeOf(f) } : {}),
    ...(f.has('depth-shade-chains') ? { depthShadeChains: depthShadeChainsOf(f.get('depth-shade-chains')!) } : {}),
    plantFeet: f.has('plant-feet'),
    stance: stanceOf(f),
    ...floorOf(f),
    raisedByHead: f.has('raised-by-head'),
    bends,
    bendTolerance: num(f, 'bend-tolerance', 0, (n) => n >= 0 && n < 180, 'degrees in [0, 180)'),
    switchTolerance: num(f, 'switch-tolerance', 25, (n) => n >= 0 && n < 180, 'degrees in [0, 180)'),
    switchMin: num(f, 'switch-min', 0.25, (n) => n >= 0, 'seconds ≥ 0'),
    switchAt,
    profile,
    build: f.get('build'),
    reference: f.get('reference'),
    render: f.get('render'),
    parts: f.get('parts'),
    report: f.get('report'),
    camera: f.get('camera'),
    idle: f.get('idle'),
    carryIdle: f.has('carry-idle'),
    merge: f.get('merge'),
    ...reduceOf(f),
    output: f.has('verbose') ? 'verbose' : f.has('summary') ? 'summary' : 'default',
    ...(drawOrder !== undefined ? { drawOrder: 'depth' as const } : {}),
    ...(f.has('shoulder-lift') ? { shoulderLiftFile: f.get('shoulder-lift')! } : {}),
    ...(f.has('contact-keys') ? { contactKeysFile: f.get('contact-keys')! } : {}),
    ...(f.has('cloth-track') ? { clothTrackFile: f.get('cloth-track')! } : {}),
    ...(clothWindows !== undefined ? { clothWindows } : {}),
    ...(skirtSlots !== undefined ? { skirtSlots } : {}),
  };
}
