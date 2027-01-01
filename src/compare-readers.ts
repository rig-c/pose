import { type HandScores, type ClothTrack, type Span, type ClothWindow } from './compare-model.ts';
import { parseJson, Problems, isObject, typeName, refuseUnknownKeys } from './problems.ts';

// --- readers ---------------------------------------------------------------
export const HANDS_SPEC = 'coco-wholebody-133';

/** COCO-WholeBody's hand points: the subject's left hand 91–111, the right 112–132. */
export const HAND_POINTS = { l: [91, 111], r: [112, 132] } as const;

/**
 * A COCO-WholeBody keypoint file, as HQ's extraction writes it:
 * `{ spec?: "coco-wholebody-133", fps?, width?, height?, source?, frames: [{ t, points: [[x, y, score] × 133] | null }] }`.
 * Only the hands' scores are read.
 */
export function readHands(text: string, where: string): HandScores {
  const doc = parseJson(text, where, 'COMPARE_HANDS_JSON');
  const p = new Problems();
  if (!isObject(doc)) {
    p.add('COMPARE_HANDS', `${where} is ${typeName(doc)}; a hands file is an object { frames: [{ t, points }] }`);
    p.throwIfAny();
  }
  const d = doc as Record<string, unknown>;
  refuseUnknownKeys(p, 'COMPARE_HANDS', where, d, ['spec', 'fps', 'width', 'height', 'source', 'frames']);
  if ('spec' in d && d.spec !== HANDS_SPEC) p.add('COMPARE_HANDS', `${where} "spec" is ${typeName(d.spec)}; this reader reads "${HANDS_SPEC}" (133 points, hands at 91–132)`);
  const out: HandScores = { where, times: [], r: [], l: [] };
  if (!Array.isArray(d.frames) || d.frames.length === 0) {
    p.add('COMPARE_HANDS', `${where} "frames" is ${typeName(d.frames)}; it must be a non-empty array of { t, points }`);
  } else {
    d.frames.forEach((f: unknown, i: number) => {
      const fw = `${where} frames[${i}]`;
      if (!isObject(f) || typeof f.t !== 'number' || !Number.isFinite(f.t)) {
        p.add('COMPARE_HANDS', `${fw} is ${isObject(f) ? `{ t: ${typeName(f.t)} }` : typeName(f)}; a frame is { t: seconds, points }`);
        return;
      }
      refuseUnknownKeys(p, 'COMPARE_HANDS', fw, f, ['t', 'points']);
      const time = f.t;
      const previous = out.times.at(-1);
      if (previous !== undefined && time <= previous) p.add('COMPARE_HANDS', `${fw} time ${time}s must be after ${previous}s`);
      out.times.push(time);
      if (f.points === null) {
        out.r.push(null);
        out.l.push(null);
        return;
      }
      const pts = f.points;
      if (!Array.isArray(pts) || pts.length !== 133 || !pts.every((q) => Array.isArray(q) && q.length === 3 && q.every((v) => typeof v === 'number' && Number.isFinite(v)))) {
        p.add('COMPARE_HANDS', `${fw} "points" is ${typeName(pts)}${Array.isArray(pts) ? ` of ${pts.length}` : ''}; it must be 133 [x, y, score] triples (COCO-WholeBody), or null`);
        out.r.push(null);
        out.l.push(null);
        return;
      }
      const mean = (hand: keyof typeof HAND_POINTS): number | null => {
        const [a, b] = HAND_POINTS[hand];
        let s = 0;
        for (let k = a; k <= b; k++) s += (pts[k] as number[])[2]!;
        if (!Number.isFinite(s)) {
          p.add('COMPARE_HANDS', `${fw} hand_${hand} points ${a}–${b} have score sum ${s}; the mean needs a finite sum`);
          return null;
        }
        return s / (b - a + 1);
      };
      out.r.push(mean('r'));
      out.l.push(mean('l'));
    });
  }
  p.throwIfAny();
  return out;
}

export const CLOTH_SPEC = 'rig-c-cloth-track/0';

const CLOTH_TOP = ['spec', 'subject', 'method', 'source', 'fps', 'frames_count', 'units', 'hipWidth', 'origin', 'axes', 'skirtSwing', 'frames'];

const CLOTH_FRAME = ['i', 't', 'hip_x', 'hip_y', 'hip_w', 'tilt_deg', 'hem_mid', 'hem_l', 'hem_r', 'hem_l_y', 'hem_r_y', 'hem_band_cx', 'skirt_cx', 'skirt_top', 'skirt_bottom'];

/** The units a track's median hip width may be stated in. */
export const CLOTH_UNITS = ['picture px', 'rig world units'] as const;

/**
 * A cloth track, HQ's `rig-c-cloth-track/0` (#34's skirt measure): per frame `{ i, t, hip_x, hip_y, hip_w, tilt_deg,
 * hem_mid, hem_l, hem_r, … }`, every position already divided by the subject's own median hip width, origin at its
 * median mid-hip, x right, y down; `hipWidth: { median, unit }` says what that width was. Only `t`, `hip_x` (the
 * hips' midpoint) and `hem_mid` (the midpoint of the hem's leftmost and rightmost points, #34's hem) are read; the
 * other keys are known and checked to be numbers, and an unknown key is refused.
 */
export function readCloth(text: string, where: string): ClothTrack {
  const doc = parseJson(text, where, 'COMPARE_CLOTH_JSON');
  const p = new Problems();
  if (!isObject(doc)) {
    p.add('COMPARE_CLOTH', `${where} is ${typeName(doc)}; a cloth track (${CLOTH_SPEC}) is an object`);
    p.throwIfAny();
  }
  const d = doc as Record<string, unknown>;
  refuseUnknownKeys(p, 'COMPARE_CLOTH', where, d, CLOTH_TOP);
  if (d.spec !== CLOTH_SPEC) p.add('COMPARE_CLOTH', `${where} "spec" is ${typeName(d.spec)}; --cloth-reference and --cloth-render read "${CLOTH_SPEC}"`);
  let hipWidth = NaN;
  let unit: ClothTrack['unit'] = 'picture px';
  const hw = d.hipWidth;
  if (!isObject(hw) || typeof hw.median !== 'number' || !(hw.median > 0) || !Number.isFinite(hw.median) || typeof hw.unit !== 'string' || !(CLOTH_UNITS as readonly string[]).includes(hw.unit)) {
    p.add('COMPARE_CLOTH', `${where} "hipWidth" is ${JSON.stringify(hw) ?? typeName(hw)}; it must be { median: > 0, unit: ${CLOTH_UNITS.map((u) => `"${u}"`).join(' or ')} }`);
  } else {
    hipWidth = hw.median;
    unit = hw.unit as ClothTrack['unit'];
  }
  const out: ClothTrack = { where, unit, hipWidth, times: [], hip: [], hem: [] };
  if (!Array.isArray(d.frames) || d.frames.length === 0) {
    p.add('COMPARE_CLOTH', `${where} "frames" is ${typeName(d.frames)}; it must be a non-empty array of { i, t, hip_x, hem_mid, … }`);
  } else {
    if ('frames_count' in d && d.frames_count !== d.frames.length) p.add('COMPARE_CLOTH', `${where} "frames_count" is ${typeName(d.frames_count)} and "frames" holds ${d.frames.length}`);
    d.frames.forEach((f: unknown, i: number) => {
      const fw = `${where} frames[${i}]`;
      if (!isObject(f)) {
        p.add('COMPARE_CLOTH', `${fw} is ${typeName(f)}; a frame is { i, t, hip_x, hem_mid, … }`);
        return;
      }
      refuseUnknownKeys(p, 'COMPARE_CLOTH', fw, f, CLOTH_FRAME);
      const bad: string[] = [];
      for (const k of ['t', 'hip_x', 'hem_mid']) if (typeof f[k] !== 'number' || !Number.isFinite(f[k])) bad.push(`"${k}" is ${typeName(f[k])}`);
      for (const k of CLOTH_FRAME) if (k in f && !['t', 'hip_x', 'hem_mid'].includes(k) && (typeof f[k] !== 'number' || !Number.isFinite(f[k]))) bad.push(`"${k}" is ${typeName(f[k])}`);
      if (bad.length > 0) {
        p.add('COMPARE_CLOTH', `${fw}: ${bad.join(', ')}; every value is a finite number (t in seconds, positions in hip widths)`);
        return;
      }
      out.times.push(f.t as number);
      out.hip.push(f.hip_x as number);
      out.hem.push(f.hem_mid as number);
    });
  }
  p.throwIfAny();
  return out;
}

/** The spans of a `rig-pose-report/1` (`switches[].{ set, chains, frames }`), how many frames it ran over, and its `scale.factor` (null when the map had no translate). */
export function readSpans(text: string, where: string): { frames: number; spans: Span[]; scale: number | null } {
  const doc = parseJson(text, where, 'COMPARE_REPORT_JSON');
  const p = new Problems();
  if (!isObject(doc)) {
    p.add('COMPARE_REPORT', `${where} is ${typeName(doc)}; a retarget report (rig-pose-report/1) is an object`);
    p.throwIfAny();
  }
  const d = doc as Record<string, unknown>;
  if (d.spec !== 'rig-pose-report/1') p.add('COMPARE_REPORT', `${where} "spec" is ${typeName(d.spec)}; --retarget-report reads "rig-pose-report/1" (rig-pose retarget --report)`);
  if (!Number.isSafeInteger(d.frames) || (d.frames as number) < 1) p.add('COMPARE_REPORT', `${where} "frames" is ${typeName(d.frames)}; a retarget report states its frame count as a positive safe integer`);
  const spans: Span[] = [];
  if (!Array.isArray(d.switches)) {
    p.add('COMPARE_REPORT', `${where} "switches" is ${typeName(d.switches)}; it must be the array the retarget wrote (empty when nothing switched)`);
  } else {
    d.switches.forEach((s: unknown, i: number) => {
      const sw = `${where} switches[${i}]`;
      if (!isObject(s) || typeof s.set !== 'string' || !Array.isArray(s.chains) || !s.chains.every((c) => typeof c === 'string')
        || !Array.isArray(s.frames) || s.frames.length !== 2 || !s.frames.every((v) => Number.isInteger(v)) || (s.frames[0] as number) > (s.frames[1] as number)) {
        p.add('COMPARE_REPORT', `${sw} is not { set: string, chains: [string], frames: [first, last] }`);
        return;
      }
      if (s.frames[0] < 0 || s.frames[1] >= (d.frames as number)) {
        p.add('COMPARE_REPORT', `${sw} covers frames ${s.frames[0]}–${s.frames[1]}; both indices must fall within the report's ${d.frames} frames, starting at 0`);
        return;
      }
      spans.push({ set: s.set, chains: s.chains as string[], frames: [s.frames[0] as number, s.frames[1] as number] });
    });
  }
  let scale: number | null = null;
  if (d.scale !== undefined && d.scale !== null) {
    const factor = isObject(d.scale) ? d.scale.factor : undefined;
    if (typeof factor === 'number' && factor > 0 && Number.isFinite(factor)) scale = factor;
    else p.add('COMPARE_REPORT', `${where} scale.factor is ${typeName(factor)} (scale is ${typeName(d.scale)}); expected a positive finite number when scale is supplied`);
  }
  p.throwIfAny();
  return { frames: d.frames as number, spans, scale };
}

/** `--cloth-windows`: `t0-t1[,t0-t1…]` in seconds, named A, B, C… in the order given. */
export function parseWindows(text: string): ClothWindow[] | string {
  const out: ClothWindow[] = [];
  const parts = text.split(',');
  for (const [i, part] of parts.entries()) {
    const m = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(part);
    if (m === null) return `"${part}" is not t0-t1 in seconds`;
    const from = Number(m[1]);
    const to = Number(m[2]);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return `"${part}" must have finite endpoints in seconds`;
    if (!(to > from)) return `"${part}" does not end after it starts`;
    if (i >= 26) return 'more than 26 windows';
    out.push({ name: String.fromCharCode(65 + i), from, to });
  }
  return out;
}
