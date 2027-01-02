/**
 * Shared pure 2D geometry and `rig-pose-sequence/1` fixture builders for `examples/walk/`.
 * Intentionally free of `@rig-c/core/plate` so pure data generators stay lightweight.
 */
export type Pt = [number, number];

export const RAD = Math.PI / 180;
export const FPS = 24;
export const CANVAS = { width: 400, height: 600 } as const;

/** A segment of `len` px at `deg` (Spine sense: counter-clockwise, y up), in picture px (y down). */
export const dir = (deg: number, len: number): Pt => [len * Math.cos(deg * RAD), -len * Math.sin(deg * RAD)];
export const addPt = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
export const addAll = (...ps: Pt[]): Pt => ps.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0] as Pt);
export const r2 = (v: number): number => Math.round(v * 100) / 100;
export const r2Pt = (p: Pt): Pt => [r2(p[0]), r2(p[1])];

/** Wrap a cycle of joint frames as a `rig-pose-sequence/1` document, before clean. */
export function poseSequenceDoc(
  cycle: ReadonlyArray<{ joints: Record<string, Pt> }>,
  source: string,
): Record<string, unknown> {
  return {
    spec: 'rig-pose-sequence/1',
    space: { units: 'picture-px', origin: 'top-left', y: 'down' },
    width: CANVAS.width,
    height: CANVAS.height,
    source,
    frames: cycle.map((f, i) => ({
      t: Math.round((i / FPS) * 1e6) / 1e6,
      people: [{
        id: 'a',
        joints: Object.fromEntries(
          Object.entries(f.joints).map(([n, p]) => [n, { state: 'observed', at: r2Pt(p), score: 1 }]),
        ),
      }],
    })),
  };
}
