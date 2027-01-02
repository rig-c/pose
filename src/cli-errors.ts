import { Usage } from './cli-values.ts';
import { figureScalePath } from './figurescalerecord.ts';
import { Refusal, lineOf } from './problems.ts';

export function formatCliError(cmd: string, rest: readonly string[], verbose: boolean, error: unknown): number {
  let e = error;
  if ((cmd === 'clean' || cmd === 'pelvis') && error instanceof Error && 'syscall' in error && 'path' in error) {
    const flag = ['--pose', '--out', '--pelvis-keys', '--frames'].find((name) => {
      const i = rest.indexOf(name);
      if (i < 0) return false;
      const target = rest[i + 1];
      if (target === error.path) return true;
      return cmd === 'clean' && name === '--out' && target !== undefined && figureScalePath(target) === error.path;
    });
    if (flag) e = new Refusal([{ code: 'ARG_PATH', text: `${flag} ${error.path} — ${error.message}` }]);
  }
  if (e instanceof Usage) {
    process.stderr.write(`rig-pose ${cmd}: ${e.message} (rig-pose --help)\n`);
    return 2;
  }
  if (e instanceof Refusal) {
    for (const p of e.problems) {
      if (verbose) for (const d of p.detail ?? []) process.stderr.write(`FAIL  ${lineOf(d)}\n`);
      process.stderr.write(`FAIL  ${lineOf(p)}\n`);
    }
    process.stderr.write(`rig-pose ${cmd}: ${e.problems.length} problem(s) — ${cmd === 'compare' ? 'not compared' : 'nothing written'}\n`);
    return 1;
  }
  throw e;
}
