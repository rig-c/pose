/** Read one positive camera scale for each frame of the reference pose. */
export function cameraScales(raw: unknown, file: string, n: number, posePath: string): number[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${file} must be a JSON object`);
  }
  const obj = raw as Record<string, unknown>;
  if (obj.spec !== 'rig-pose-camera/1') {
    throw new Error(`${file} "spec" is ${JSON.stringify(obj.spec)}; expected "rig-pose-camera/1"`);
  }
  if (!Array.isArray(obj.frames) || obj.frames.length !== n) {
    throw new Error(`${file} "frames" has length ${Array.isArray(obj.frames) ? obj.frames.length : typeof obj.frames}; expected ${n} (matching ${posePath})`);
  }
  return Array.from(obj.frames, (entry: unknown, i: number) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`${file} "frames"[${i}] is not an object`);
    }
    const f = entry as Record<string, unknown>;
    if (f.frame !== i) {
      throw new Error(`${file} "frames"[${i}].frame is ${JSON.stringify(f.frame)}; expected ${i}`);
    }
    if (typeof f.s !== 'number' || !Number.isFinite(f.s) || !(f.s > 0)) {
      throw new Error(`${file} "frames"[${i}].s is ${JSON.stringify(f.s)}; expected a finite number > 0`);
    }
    return f.s;
  });
}
