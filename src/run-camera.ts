import { writeFileSync } from 'node:fs';
import type { CameraFrame, PoseSequence } from './pose.ts';
import type { Retarget } from './retarget.ts';
import type { RigInput } from './rigc.ts';
import type { RetargetArgs } from './run-types.ts';

export function writeCamera(a: RetargetArgs, input: RigInput, seq: PoseSequence, r: Retarget) {
  if (a.camera !== undefined) {
    const ss = r.figureScale.frames.map((x) => x.s);
    const minS = ss.length === 0 ? 1 : Math.min(...ss);
    const maxS = ss.length === 0 ? 1 : Math.max(...ss);
    writeFileSync(a.camera, `${JSON.stringify({
      spec: 'rig-pose-camera/1',
      rig: input.name,
      animation: a.name,
      frames: r.figureScale.frames.map((f, i) => {
        const cam = seq.camera?.[i];
        const camS = cam?.s ?? 1;
        return {
          frame: f.frame,
          t: f.t,
          s: f.s,
          rawS: f.rawS,
          tx: cam?.tx ?? 0,
          ty: cam?.ty ?? 0,
          videoS: Number((f.s * camS).toFixed(6)),
        };
      }),
      summary: {
        minS,
        maxS,
        maxStep: r.figureScale.maxStep,
        endOverStart: r.figureScale.endOverStart,
      },
    }, null, 2)}\n`);
  }
}

/**
 * The CAMERA line (#63): where the camera came from (the sequence's
 * `cameraSource`, or "(source not stated)"), the scale's range over the sequence, and the three
 * frame-to-frame changes of s largest in size (ties to the earlier frame).
 */
export function cameraLine(camera: readonly CameraFrame[], times: readonly number[], source: string | undefined): string {
  const ss = camera.map((c) => c.s);
  const lo = ss.reduce((m, x, i) => (x < ss[m]! ? i : m), 0);
  const hi = ss.reduce((m, x, i) => (x > ss[m]! ? i : m), 0);
  const steps = ss.slice(1).map((x, k) => ({ to: k + 1, d: x - ss[k]! }));
  const fastest = [...steps].sort((x, y) => Math.abs(y.d) - Math.abs(x.d) || x.to - y.to).slice(0, 3);
  const sign = (d: number) => `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(4)}`;
  const inl = camera.reduce((m, c) => Math.min(m, c.inliers), Infinity);
  return `${source ?? '(source not stated)'}: the sequence carries the picture's camera against frame 0's; its joints are normalised by it (p′ = (p − t) / s): s ${ss[lo]!.toFixed(4)} (frame ${lo}) … ${ss[hi]!.toFixed(4)} (frame ${hi}) over ${camera.length} frames; s changes fastest at ${fastest.map((x) => `frame ${x.to - 1}→${x.to} (t=${times[x.to]!.toFixed(3)}s) ${sign(x.d)}`).join(', ') || 'no frame (one frame only)'}${source?.startsWith('hand') === true ? '' : `; fewest background inliers ${inl}`}`;
}
