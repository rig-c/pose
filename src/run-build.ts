import { lstatSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Refusal } from './problems.ts';

/** Keep the previous build recoverable until the replacement and its record are ready. */
export function replaceBuild(out: string, write: (out: string) => void): void {
  const backup = lstatSync(out, { throwIfNoEntry: false }) === undefined
    ? null
    : mkdtempSync(join(dirname(out), '.rig-pose-build-'));
  const prior = backup === null ? null : join(backup, 'previous');
  if (backup !== null) {
    try {
      renameSync(out, prior!);
    } catch (error) {
      rmSync(backup, { recursive: true, force: true });
      throw error;
    }
  }
  try {
    write(out);
  } catch (error) {
    // On a first build, retain the green model as evidence of what the gate
    // consumed if the inputs changed. It has no provenance record or report.
    if (prior === null && error instanceof Refusal && error.problems.some((p) => p.code === 'REPORT_INPUTS_CHANGED')) throw error;
    try {
      rmSync(out, { recursive: true, force: true });
      if (prior !== null) renameSync(prior, out);
    } catch (restoreError) {
      const original = error instanceof Refusal ? error.problems : [{ code: 'RIG_BUILD', text: String(error) }];
      throw new Refusal([...original, { code: 'ARG_PATH', text: `--build ${out}: could not roll back the failed build${prior === null ? '' : `; the previous build is at ${prior}`}: ${String(restoreError)}` }]);
    }
    if (backup !== null) rmSync(backup, { recursive: true, force: true });
    throw error;
  }
  if (backup !== null) rmSync(backup, { recursive: true, force: true });
}
