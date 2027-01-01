/** Closed shoulder configuration and the point vocabulary shared by its readers. */
import { isObject, parseJson, Problems, Refusal, refuseUnknownKeys, typeName } from './problems.ts';

export const SHOULDER_LIFT_SPEC = 'rig-pose-shoulder-lift/1';
export const SHOULDER_JOINTS = ['r_shoulder', 'l_shoulder', 'r_hip', 'l_hip', 'r_ear', 'l_ear'] as const;
type Name = typeof SHOULDER_JOINTS[number];
export type Pt = [number, number];
export type Points = Record<Name, Pt>;
export type States = Record<Name, 'observed' | 'inferred'>;
export interface Sampling { resolutionPx: number; pointErrorPx: number }
interface Calibration { value: number; absoluteError: number; source: string }
export interface ShoulderConfig {
  spec: typeof SHOULDER_LIFT_SPEC;
  sequenceSHA256: string;
  rigSHA256: string;
  person: string;
  camera: { mode: 'fixed' | 'normalised'; domain: string; source: string; residualPx: number };
  sampling: Sampling;
  rest: Sampling & { sequence: { path: string; sha256: string }; person: string; frames: number[]; armsDown: true };
  painting: Sampling & { path: string; sha256: string; width: number; height: number; armsDown: true; points: Points };
  calibration: { cameraToPainting: Calibration; paintingToRig: Calibration };
  target: { bone: string; shoulders: { r: string; l: string }; hips: { r: string; l: string }; ears: { r: string; l: string }; idle: 'add' };
}
const code = 'SHOULDER_LIFT_CONFIG';
export const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
export const pt = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && Object.hasOwn(v, 0) && Object.hasOwn(v, 1) && finite(v[0]) && finite(v[1]);
export const fail = (kind: string, message: string): never => { throw new Refusal([{ code: `SHOULDER_LIFT_${kind}`, text: `unknown — ${message}` }]); };

/** Every object is closed. A missing numeric bound is not a zero bound. */
export function readShoulderConfig(source: string, where: string): ShoulderConfig {
  let d: unknown;
  try { d = parseJson(source, where, code); } catch (e) { return fail('CONFIG', `${where}: ${String(e)}`); }
  const p = new Problems();
  checkShoulderConfig(d, where, p);
  p.throwIfAny();
  return d as ShoulderConfig;
}

function validIndices(values: unknown): boolean {
  if (!Array.isArray(values) || !values.length) return false;
  let last = -1;
  for (const [i, n] of values.entries()) {
    if (!Object.hasOwn(values, i) || !Number.isSafeInteger(n) || n <= last) return false;
    last = n;
  }
  return true;
}

/** Direct signal callers can supply arrays with holes, unlike parsed JSON. */
export function checkShoulderConfig(d: unknown, where: string, p: Problems): void {
  const obj = (v: unknown, path: string, keys: string[]): Record<string, unknown> => {
    if (!isObject(v)) { p.add(code, `unknown — ${where} ${path}: expected object with ${keys.join(', ')}`); return {}; }
    refuseUnknownKeys(p, code, `${where} ${path}`, v, keys);
    for (const k of keys) if (!Object.hasOwn(v, k)) p.add(code, `unknown — ${where} ${path}.${k}: required field missing`);
    return v;
  };
  const str = (v: unknown, at: string) => { if (!text(v)) p.add(code, `unknown — ${where} ${at}: expected nonempty supplied string`); };
  const num = (v: unknown, at: string, positive = false) => { if (!finite(v) || (positive ? v <= 0 : v < 0)) p.add(code, `unknown — ${where} ${at}: expected finite ${positive ? 'positive' : 'nonnegative'} number, found ${typeName(v)}`); };
  const hash = (v: unknown, at: string) => { if (typeof v !== 'string' || !/^[a-f0-9]{64}$/.test(v)) p.add(code, `unknown — ${where} ${at}: expected supplied SHA-256`); };
  const sample = (v: Record<string, unknown>, at: string) => { num(v.resolutionPx, `${at}.resolutionPx`, true); num(v.pointErrorPx, `${at}.pointErrorPx`); };
  const root = obj(d, '', ['spec', 'sequenceSHA256', 'rigSHA256', 'person', 'camera', 'sampling', 'rest', 'painting', 'calibration', 'target']);
  if (root.spec !== SHOULDER_LIFT_SPEC) p.add(code, `unknown — ${where} spec: expected ${SHOULDER_LIFT_SPEC}, found ${typeName(root.spec)}`);
  hash(root.sequenceSHA256, 'sequenceSHA256'); hash(root.rigSHA256, 'rigSHA256'); str(root.person, 'person');
  const camera = obj(root.camera, 'camera', ['mode', 'domain', 'source', 'residualPx']);
  if (camera.mode !== 'fixed' && camera.mode !== 'normalised') p.add(code, `unknown — ${where} camera.mode: expected fixed or normalised`);
  str(camera.domain, 'camera.domain'); str(camera.source, 'camera.source'); num(camera.residualPx, 'camera.residualPx');
  sample(obj(root.sampling, 'sampling', ['resolutionPx', 'pointErrorPx']), 'sampling');
  const rest = obj(root.rest, 'rest', ['sequence', 'person', 'frames', 'armsDown', 'resolutionPx', 'pointErrorPx']);
  sample(rest, 'rest'); str(rest.person, 'rest.person');
  const ri = obj(rest.sequence, 'rest.sequence', ['path', 'sha256']); str(ri.path, 'rest.sequence.path'); hash(ri.sha256, 'rest.sequence.sha256');
  if (rest.armsDown !== true) p.add(code, `unknown — ${where} rest.armsDown: explicit true declaration required`);
  if (!validIndices(rest.frames)) p.add(code, `unknown — ${where} rest.frames: expected nonempty strictly increasing nonnegative integer sample indices`);
  const painting = obj(root.painting, 'painting', ['path', 'sha256', 'width', 'height', 'armsDown', 'points', 'resolutionPx', 'pointErrorPx']);
  sample(painting, 'painting'); str(painting.path, 'painting.path'); hash(painting.sha256, 'painting.sha256'); num(painting.width, 'painting.width', true); num(painting.height, 'painting.height', true);
  if (painting.armsDown !== true) p.add(code, `unknown — ${where} painting.armsDown: explicit true declaration required`);
  const points = obj(painting.points, 'painting.points', [...SHOULDER_JOINTS]);
  for (const n of SHOULDER_JOINTS) if (!pt(points[n])) p.add(code, `unknown — ${where} painting.points.${n}: expected two finite picture coordinates`);
  const calibration = obj(root.calibration, 'calibration', ['cameraToPainting', 'paintingToRig']);
  for (const n of ['cameraToPainting', 'paintingToRig']) {
    const c = obj(calibration[n], `calibration.${n}`, ['value', 'absoluteError', 'source']);
    num(c.value, `${n}.value`, true); num(c.absoluteError, `${n}.absoluteError`); str(c.source, `${n}.source`);
    if (finite(c.value) && finite(c.absoluteError) && c.absoluteError >= c.value) p.add(code, `unknown — ${where} calibration.${n}: absoluteError must be smaller than value`);
  }
  const target = obj(root.target, 'target', ['bone', 'shoulders', 'hips', 'ears', 'idle']); str(target.bone, 'target.bone');
  if (target.idle !== 'add') p.add(code, `unknown — ${where} target.idle: expected explicit add`);
  for (const n of ['shoulders', 'hips', 'ears']) { const sides = obj(target[n], `target.${n}`, ['r', 'l']); str(sides.r, `target.${n}.r`); str(sides.l, `target.${n}.l`); }
}
