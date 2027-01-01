import type { Body18 } from './joints.ts';
import { type Pt, type RGB, type Frame, type Reading, FIGURE_DIFF, GARMENT_DIFF, HOLD, DITHER_RADIUS, MIN_SPAN, LEG_AT, LEAVE, diff, median } from './pelvis-frame.ts';
import { pictureAngle } from './retarget-geometry.ts';

const inFrame = (f: Frame, x: number, y: number): boolean => x >= 0 && y >= 0 && x < f.w && y < f.h;

/** The mean colour of the unmasked pixels in the window `DITHER_RADIUS` either side of (x, y), or null when all are masked. Cached per frame. */
export function meanOf(f: Frame): (x: number, y: number) => RGB | null {
  const cache = new Map<number, RGB | null>();
  return (x, y) => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inFrame(f, x, y)) return null;
    const key = y * f.w + x;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const s: RGB = [0, 0, 0];
    let n = 0;
    for (let v = Math.max(0, y - DITHER_RADIUS); v <= Math.min(f.h - 1, y + DITHER_RADIUS); v++) {
      for (let u = Math.max(0, x - DITHER_RADIUS); u <= Math.min(f.w - 1, x + DITHER_RADIUS); u++) {
        if (f.masked(u, v)) continue;
        const p = f.rgb(u, v);
        s[0] += p[0];
        s[1] += p[1];
        s[2] += p[2];
        n++;
      }
    }
    const m: RGB | null = n === 0 ? null : [s[0] / n, s[1] / n, s[2] / n];
    cache.set(key, m);
    return m;
  };
}

interface Garment {
  frame: Frame;
  mean: ReturnType<typeof meanOf>;
  g: RGB;
  hip: Record<'r' | 'l', Pt>;
  knee: Record<'r' | 'l', Pt | null>;
  legs: Record<'r' | 'l', RGB | null>;
  isGarment: (x: number, y: number) => boolean | null;
}

/** Sample the garment and legs for the hem and thigh-root cues. */
export function readGarment(f: Frame, c: Pt, span: number, rHip: Pt, lHip: Pt, pt: (n: Body18) => Pt | null): Garment | { reading: Reading; detail: null } {
  const r = Math.max(2, 0.3 * span);
  const mean = meanOf(f);
  const eachInDisc = (at: Pt, visit: (p: RGB) => void): void => {
    const x0 = Math.max(0, Math.floor(at[0] - r));
    const x1 = Math.min(f.w - 1, Math.ceil(at[0] + r));
    const y0 = Math.max(0, Math.floor(at[1] - r));
    const y1 = Math.min(f.h - 1, Math.ceil(at[1] + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (Math.hypot(x - at[0], y - at[1]) > r || f.masked(x, y)) continue;
        const p = mean(x, y);
        if (p !== null) visit(p);
      }
    }
  };
  const disc = (at: Pt): RGB | null => {
    const ps: RGB[] = [];
    eachInDisc(at, (p) => ps.push(p));
    return ps.length === 0 ? null : ([0, 1, 2].map((k) => median(ps.map((p) => p[k]!))) as RGB);
  };
  const holds = (at: Pt, g: RGB) => {
    let n = 0;
    let k = 0;
    eachInDisc(at, (p) => {
      n++;
      if (diff(p, g) <= GARMENT_DIFF) k++;
    });
    return n > 0 && k >= HOLD * n;
  };
  const mid = disc(c);
  if (mid === null) return { reading: { kind: 'hips behind a forearm', why: 'the hips\' midpoint is covered by a forearm; no garment colour to read' }, detail: null };
  let g: RGB = mid;
  for (const drop of [0, r, 2 * r]) {
    const at: Pt = [c[0], c[1] + drop];
    const p = drop === 0 ? mid : disc(at);
    if (p !== null && diff(p, f.bg) > FIGURE_DIFF && holds(at, p)) {
      g = p;
      break;
    }
  }
  if (diff(g, f.bg) <= FIGURE_DIFF) return { reading: { kind: 'no garment over the hips', why: `the colour at the hips' midpoint (${g.map((v) => v.toFixed(0)).join(', ')}) is the background's (${f.bg.map((v) => v.toFixed(0)).join(', ')})` }, detail: null };
  const knee = { r: pt('r_knee'), l: pt('l_knee') };
  const hip = { r: rHip, l: lHip };
  const legs = { r: null as RGB | null, l: null as RGB | null };
  for (const s of ['r', 'l'] as const) {
    const k = knee[s];
    if (k === null) continue;
    const L = disc([hip[s][0] + LEG_AT * (k[0] - hip[s][0]), hip[s][1] + LEG_AT * (k[1] - hip[s][1])]);
    if (L !== null && diff(L, g) > GARMENT_DIFF) legs[s] = L;
  }
  const others = [f.bg, ...(legs.r !== null ? [legs.r] : []), ...(legs.l !== null ? [legs.l] : [])];
  if (others.length === 1) return { reading: { kind: 'no leg below the garment', why: `neither thigh carries a colour of its own ${LEG_AT} of the way to its knee (${knee.r === null || knee.l === null ? 'a knee has no position' : 'both within ' + GARMENT_DIFF + ' of the garment\'s'}); nothing below the garment to tell its hem by` }, detail: null };
  // Garment: nearest the garment's colour among it, the legs' and the ground's (a tie is garment). Null where every pixel of the window is masked.
  const isGarment = (x: number, y: number): boolean | null => {
    if (!inFrame(f, x, y) || f.masked(x, y)) return null;
    const p = mean(x, y);
    if (p === null) return null;
    return diff(p, g) <= Math.min(...others.map((o) => diff(p, o)));
  };
  return { frame: f, mean, g, hip, knee, legs, isGarment };
}

export function hemPoints(f: Frame, c: Pt, span: number, x0: number, x1: number, isGarment: Garment['isGarment']): Pt[] {
  const hemPts: Pt[] = [];
  const yEnd = Math.min(f.h - 1, Math.floor(c[1] + 2.5 * span));
  for (let x = x0; x <= x1; x++) {
    let inside = false;
    let last = -1;
    let out = 0;
    for (let y = Math.max(0, Math.round(c[1])); y <= yEnd; y++) {
      const gm = isGarment(x, y);
      if (gm === null) {
        if (inside) break;
        continue;
      }
      if (gm) {
        inside = true;
        last = y;
        out = 0;
      } else if (inside && ++out >= LEAVE) {
        hemPts.push([x, last]);
        break;
      }
    }
  }
  return hemPts;
}

export function thighRoots({ frame, knee, hip, isGarment }: Garment) {
  const root = { r: null as Pt | null, l: null as Pt | null };
  const rootWhy: string[] = [];
  const paths: Array<[Pt, Pt]> = [];
  for (const s of ['r', 'l'] as const) {
    const k = knee[s];
    if (k === null) {
      rootWhy.push(`${s}_knee has no position`);
      continue;
    }
    const h = hip[s];
    paths.push([h, k]);
    const dx = k[0] - h[0];
    const dy = k[1] - h[1];
    const len = Math.hypot(dx, dy);
    const n = Math.ceil(len / 0.5);
    if (n < 1 || !Number.isSafeInteger(n)) {
      rootWhy.push(`the ${s} thigh is ${len} px long; its root needs a positive thigh length with a safe integer step count`);
      continue;
    }
    let inside = false;
    let last: Pt | null = null;
    let out = 0;
    let stopped: string | undefined;
    for (let i = 0; i <= n; i++) {
      const p: Pt = [h[0] + (i / n) * dx, h[1] + (i / n) * dy];
      const x = Math.round(p[0]);
      const y = Math.round(p[1]);
      if (!inFrame(frame, x, y)) {
        if (inside) {
          stopped = `the ${s} thigh leaves the frame at (${x}, ${y}) before its root can be read`;
          break;
        }
        // A sample moving away from a crossed edge cannot reach the picture later.
        if ((x < 0 && dx <= 0) || (x >= frame.w && dx >= 0) || (y < 0 && dy <= 0) || (y >= frame.h && dy >= 0)) break;
        continue;
      }
      const gm = isGarment(x, y);
      if (gm === null) {
        if (inside) {
          stopped = `the ${s} thigh's root is behind a forearm`;
          break;
        }
        continue;
      }
      if (gm) {
        inside = true;
        last = p;
        out = 0;
      } else if (inside && ++out * (len / n) >= LEAVE) {
        root[s] = last;
        break;
      }
    }
    if (root[s] === null) rootWhy.push(stopped ?? (inside ? `the ${s} thigh does not leave the garment before its knee` : `the ${s} thigh's path carries no garment`));
  }
  let roots: number | null = null;
  if (root.r !== null && root.l !== null) {
    if (Math.abs(root.l[0] - root.r[0]) < MIN_SPAN) rootWhy.push(`the roots are ${Math.abs(root.l[0] - root.r[0]).toFixed(1)} px apart across (< ${MIN_SPAN})`);
    else roots = pictureAngle(root.r, root.l);
  }
  return { root, paths, roots, rootWhy };
}
