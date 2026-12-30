import { Problems, refuseUnknownKeys as refuseKeys, isObject, typeName } from './problems.ts';
import { type Run } from './pose-model.ts';

/** `hipsInferred`: { by: "declared" } or the measured record (the shape at `HipsInferred`), refused by name otherwise. */
export function readHipsInferred(p: Problems, hw: string, h: unknown, frames: number | null, note: string): void {
  const refuseUnknownKeys = (q: Problems, code: string, w: string, o: Record<string, unknown>, known: readonly string[]) => refuseKeys(q, code, w, o, known, note);
  const measuredShape = '{ by: "measured", method, read, interpolated, held: [[first, last]], declined: [{ frames: [first, last], why }] }';
  if (!isObject(h)) {
    p.add('POSE_CLEANED', `${hw} is ${typeName(h)}; it must be { by: "declared" } or ${measuredShape}`);
    return;
  }
  if (h.by === 'declared') {
    refuseUnknownKeys(p, 'POSE_CLEANED', hw, h, ['by']);
    return;
  }
  if (h.by !== 'measured') {
    refuseUnknownKeys(p, 'POSE_CLEANED', hw, h, ['by']);
    p.add('POSE_CLEANED', `${hw} "by" is ${typeName(h.by)}; this reader reads "declared" (the person running rig-pose clean --hips-inferred said so) or "measured" (a tool read the pelvis line off the picture, tools/pelvis.py)`);
    return;
  }
  const before = p.list.length;
  const REQ_CLASSES = ['read', 'interpolated', 'held'] as const;
  const ALL_CLASSES = ['read', 'interpolated', 'scaled', 'held', 'unmeasured'] as const;
  refuseUnknownKeys(p, 'POSE_CLEANED', hw, h, ['by', 'method', 'fit', ...ALL_CLASSES, 'declined']);
  for (const k of ['method', ...REQ_CLASSES, 'declined']) if (!(k in h)) p.add('POSE_CLEANED', `${hw} has no "${k}"; a measured record is ${measuredShape}`);
  if ('method' in h && !(typeof h.method === 'string' && h.method.trim() !== '')) p.add('POSE_CLEANED', `${hw} "method" is ${typeName(h.method)}; it must be a non-empty string naming the reading`);
  if ('fit' in h) {
    const f = h.fit;
    const fw = `${hw} "fit"`;
    if (!isObject(f)) p.add('POSE_CLEANED', `${fw} is ${typeName(f)}; it must be { frames, gain, corr }`);
    else {
      refuseUnknownKeys(p, 'POSE_CLEANED', fw, f, ['frames', 'gain', 'corr']);
      if (!(Number.isInteger(f.frames) && (f.frames as number) >= 0)) p.add('POSE_CLEANED', `${fw} "frames" is ${typeName(f.frames)}; it must be a whole number of frames ≥ 0`);
      if (!(f.gain === null || (typeof f.gain === 'number' && Number.isFinite(f.gain)))) p.add('POSE_CLEANED', `${fw} "gain" is ${typeName(f.gain)}; it must be a finite number or null`);
      if (!(f.corr === null || (typeof f.corr === 'number' && Number.isFinite(f.corr) && f.corr >= -1 && f.corr <= 1))) p.add('POSE_CLEANED', `${fw} "corr" is ${typeName(f.corr)}; it must be a correlation in [-1, 1] or null`);
    }
  }
  const range = `[0, ${frames === null ? 'the frame count' : frames - 1}]`;
  /** A run [first, last], or null after naming what is wrong with it. */
  const run = (v: unknown, rw: string): Run | null => {
    if (!(Array.isArray(v) && v.length === 2)) {
      p.add('POSE_CLEANED', `${rw} is ${typeName(v)}; a run is [first, last], two frame indices`);
      return null;
    }
    let ok = true;
    v.forEach((f: unknown, k: number) => {
      if (!(Number.isInteger(f) && (f as number) >= 0 && (frames === null || (f as number) < frames))) {
        p.add('POSE_CLEANED', `${rw}[${k}] is ${typeName(f)}; it must be a frame index in ${range}`);
        ok = false;
      }
    });
    if (!ok) return null;
    const [a, b] = v as Run;
    if (a > b) {
      p.add('POSE_CLEANED', `${rw} is [${a}, ${b}]; a run's first frame must not come after its last`);
      return null;
    }
    return [a, b];
  };
  type Named = { r: Run; w: string };
  /** Runs in order and apart: each starts after the previous one ends. */
  const ordered = (rs: Named[], what: string) => {
    for (let k = 1; k < rs.length; k++) {
      const prev = rs[k - 1]!;
      const cur = rs[k]!;
      if (cur.r[0] <= prev.r[1]) p.add('POSE_CLEANED', `${cur.w} [${cur.r[0]}, ${cur.r[1]}] starts at or before the end of ${prev.w} [${prev.r[0]}, ${prev.r[1]}]; ${what} runs must increase and not overlap`);
    }
  };
  const classes: Record<(typeof ALL_CLASSES)[number], Named[]> = { read: [], interpolated: [], scaled: [], held: [], unmeasured: [] };
  for (const c of ALL_CLASSES) {
    if (!(c in h)) continue;
    const list = h[c];
    if (!Array.isArray(list)) {
      p.add('POSE_CLEANED', `${hw} "${c}" is ${typeName(list)}; it must be an array of runs [first, last]`);
      continue;
    }
    list.forEach((v: unknown, k: number) => {
      const w = `${hw} ${c}[${k}]`;
      const r = run(v, w);
      if (r !== null) classes[c].push({ r, w });
    });
    ordered(classes[c], c);
  }
  const declined: Named[] = [];
  if ('declined' in h) {
    if (!Array.isArray(h.declined)) p.add('POSE_CLEANED', `${hw} "declined" is ${typeName(h.declined)}; it must be an array of { frames: [first, last], why }`);
    else h.declined.forEach((d: unknown, k: number) => {
      const w = `${hw} declined[${k}]`;
      if (!isObject(d)) {
        p.add('POSE_CLEANED', `${w} is ${typeName(d)}; a declined run is { frames: [first, last], why }`);
        return;
      }
      refuseUnknownKeys(p, 'POSE_CLEANED', w, d, ['frames', 'why']);
      if (!('why' in d)) p.add('POSE_CLEANED', `${w} has no "why"; a declined run says why, a non-empty string`);
      else if (!(typeof d.why === 'string' && d.why.trim() !== '')) p.add('POSE_CLEANED', `${w} "why" is ${typeName(d.why)}; a declined run says why, a non-empty string`);
      if (!('frames' in d)) {
        p.add('POSE_CLEANED', `${w} has no "frames"; a declined run is { frames: [first, last], why }`);
        return;
      }
      const r = run(d.frames, `${w} "frames"`);
      if (r !== null) declined.push({ r, w: `${w} "frames"` });
    });
    ordered(declined, 'declined');
  }
  const has106 = 'scaled' in h || 'unmeasured' in h || 'fit' in h;
  const classListLabel = has106 ? 'read, interpolated, scaled, held and unmeasured' : 'read, interpolated and held';
  const filledLabel = has106 ? 'interpolated, scaled, held or unmeasured' : 'interpolated or held';
  // Across lists: the classes are disjoint, they cover every frame, and declined is exactly the non-read classes.
  for (let x = 0; x < ALL_CLASSES.length; x++) {
    for (let y = x + 1; y < ALL_CLASSES.length; y++) {
      for (const a of classes[ALL_CLASSES[x]!]) {
        for (const b of classes[ALL_CLASSES[y]!]) {
          if (a.r[0] <= b.r[1] && b.r[0] <= a.r[1]) p.add('POSE_CLEANED', `${a.w} [${a.r[0]}, ${a.r[1]}] and ${b.w} [${b.r[0]}, ${b.r[1]}] share frame(s) ${Math.max(a.r[0], b.r[0])}–${Math.min(a.r[1], b.r[1])}; a frame is one of ${classListLabel}`);
        }
      }
    }
  }
  if (p.list.length > before) return;
  const set = (rs: Named[]) => {
    const out = new Set<number>();
    for (const { r } of rs) for (let f = r[0]; f <= r[1]; f++) out.add(f);
    return out;
  };
  const spans = (fs: number[]) => {
    const out: Run[] = [];
    for (const f of fs) {
      const last = out[out.length - 1];
      if (last !== undefined && f === last[1] + 1) last[1] = f;
      else out.push([f, f]);
    }
    return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
  };
  const read = set(classes.read);
  const nonRead = set([...classes.interpolated, ...classes.scaled, ...classes.held, ...classes.unmeasured]);
  const dec = set(declined);
  if (frames !== null) {
    const none = Array.from({ length: frames }, (_, f) => f).filter((f) => !read.has(f) && !nonRead.has(f));
    if (none.length > 0) p.add('POSE_CLEANED', `${hw}: frame(s) ${spans(none)} are in none of ${classListLabel}; every frame of the sequence is one of them`);
  }
  const both = [...dec].filter((f) => read.has(f)).sort((a, b) => a - b);
  if (both.length > 0) p.add('POSE_CLEANED', `${hw}: frame(s) ${spans(both)} are both read and declined; a frame is read or declined, not both`);
  const unfilled = [...dec].filter((f) => !read.has(f) && !nonRead.has(f)).sort((a, b) => a - b);
  if (unfilled.length > 0) p.add('POSE_CLEANED', `${hw}: frame(s) ${spans(unfilled)} are declined but neither ${filledLabel}; a declined frame takes one of them`);
  const undeclared = [...nonRead].filter((f) => !dec.has(f)).sort((a, b) => a - b);
  if (undeclared.length > 0) p.add('POSE_CLEANED', `${hw}: frame(s) ${spans(undeclared)} are ${filledLabel} but not declined; only a frame the reading declined is filled, and "declined" says why`);
}
