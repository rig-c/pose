import { axisRefusal } from './face-inputs.ts';
import type { BodyReading, FaceAxisReading, FaceReading, FaceSpan } from './face-model.ts';
import { corrOf, r3, spanOf } from './face-stats.ts';

function checkSpan(where: string, span: FaceSpan): void {
  for (const field of ['min', 'max', 'range'] as const) {
    if (!Number.isFinite(span[field])) {
      throw axisRefusal(`${where} ${field} is ${span[field]}, expected a finite rounded value`);
    }
  }
}

export function checkMappedAxis(reading: FaceAxisReading): void {
  const where = reading.sliderTrack === undefined ? `bone "${reading.bone}"` : `slider "${reading.sliderTrack}"`;
  for (const [i, key] of reading.keys.entries()) {
    if (!Number.isFinite(key)) {
      throw axisRefusal(`${where} frame ${i} mapped key is ${key}, expected a finite rounded value`);
    }
  }
  checkSpan(`${where} read`, reading.read);
  checkSpan(`${where} mapped`, reading.mapped);
  for (const [label, value] of [
    ['knee lower', reading.knee[0]],
    ['knee upper', reading.knee[1]],
    ['scale negative', reading.scale[0]],
    ['scale positive', reading.scale[1]],
    ['correlation', reading.corr],
  ] as const) {
    if (!Number.isFinite(value)) {
      throw axisRefusal(`${where} ${label} is ${value}, expected a finite reading`);
    }
  }
}

/** Preserve the base pitch on frames where the nod clamp contributed zero. */
export function keepBasePitch(
  mapped: FaceAxisReading, base: FaceAxisReading, residual: readonly number[],
): FaceAxisReading {
  const keys = mapped.keys.map((v, i) => (residual[i]! === 0 ? base.keys[i]! : v));
  const reading = { ...mapped, mapped: spanOf(keys), corr: corrOf(mapped.raw, keys), keys };
  checkSpan(`bone "${reading.bone}" mapped pitch`, reading.mapped);
  return reading;
}

export function couplePitch(pitch: number[], residual: readonly number[] | null | undefined, gain: number): number[] {
  if (residual === undefined || residual === null || residual.length !== pitch.length || gain === 0) return pitch;
  return pitch.map((p, i) => {
    const r = residual[i]!;
    if (!Object.hasOwn(residual, i)) {
      throw axisRefusal(`frame ${i} nod residual is ${r}, expected an own finite reading`);
    }
    const coupled = r === 0 ? p : p + gain * r;
    if (!Number.isFinite(coupled)) {
      throw axisRefusal(`frame ${i} coupled pitch is ${coupled}, expected finite degrees (pitch ${p}, nod residual ${r}, gain ${gain})`);
    }
    return coupled;
  });
}

export function faceReadings(yaw: number[], pitch: number[]): FaceReading['read'] {
  const read = { yaw: spanOf(yaw), pitch: spanOf(pitch), rawYaw: yaw, rawPitch: pitch };
  checkSpan('face pitch', read.pitch);
  return read;
}

export function bodyReadings(yaw: number[]): BodyReading['read'] {
  const openN = Math.min(yaw.length, 48);
  return { yaw: spanOf(yaw), opening: spanOf(yaw.slice(0, openN)), rawYaw: yaw.map(r3) };
}
