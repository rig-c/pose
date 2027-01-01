import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync, type BigIntStats } from 'node:fs';
import { relative, resolve } from 'node:path';
import { Refusal } from './problems.ts';
import type { ReportInput } from './report.ts';

/** File-bound identities come from the bytes read through a single descriptor. */
export interface ReportInputSnapshot {
  file: string;
  bytes: Buffer;
  identity: ReportInput;
  size: number;
  mtimeMs: number;
}

function sameRead(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

export function readReportInput(file: string): ReportInputSnapshot {
  try {
    const absolute = resolve(file);
    const path = realpathSync(absolute);
    // Classify the open file without blocking if the path names a pipe.
    const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    try {
      const before = fstatSync(descriptor, { bigint: true });
      if (!before.isFile()) throw new Error('expected a regular file');
      const bytes = readFileSync(descriptor);
      const after = fstatSync(descriptor, { bigint: true });
      const current = realpathSync(absolute);
      if (current !== path || !sameRead(before, after) || !sameRead(after, statSync(current, { bigint: true })) || BigInt(bytes.length) !== after.size) {
        throw new Error('input changed while reading; expected one stable regular file');
      }
      const identity = { path: relative(process.cwd(), path).split('\\').join('/'), sha256: createHash('sha256').update(bytes).digest('hex') };
      return { file: absolute, bytes, identity, size: Number(after.size), mtimeMs: Number(after.mtimeNs) / 1e6 };
    } finally {
      closeSync(descriptor);
    }
  } catch (error) {
    throw new Refusal([{ code: 'REPORT_INPUTS', text: `${file}: cannot read input: ${(error as Error).message}` }]);
  }
}

export function assertReportInputs(inputs: readonly ReportInputSnapshot[]): void {
  for (const expected of inputs) {
    const changed = (text: string): never => {
      throw new Refusal([{ code: 'REPORT_INPUTS_CHANGED', text: `${expected.identity.path}: consumed input changed before output writes; ${text}` }]);
    };
    let current: ReportInputSnapshot;
    try {
      current = readReportInput(expected.file);
    } catch (error) {
      return changed(`cannot re-read: ${(error as Error).message}`);
    }
    if (current.identity.path !== expected.identity.path) changed(`the input path now resolves to ${current.identity.path}`);
    if (current.identity.sha256 !== expected.identity.sha256) changed(`expected SHA-256 ${expected.identity.sha256}, found ${current.identity.sha256}`);
  }
}
