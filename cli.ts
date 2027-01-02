#!/usr/bin/env bun
/**
 * rig-pose — puts motion from a body-18 pose sequence onto a rig rig-c built.
 *
 * The command line is the interface for an agent that cannot see the rig: every
 * refusal names the rule, the object, the value found and the value required,
 * and the exit code says which kind of outcome it was.
 */
import pkg from './package.json' with { type: 'json' };
import { cleanFromFlags } from './src/cli-clean.ts';
import { buildClothArgs } from './src/cli-cloth.ts';
import { buildCompareArgs } from './src/cli-compare.ts';
import { runConvertFromFlags } from './src/cli-convert.ts';
import { formatCliError } from './src/cli-errors.ts';
import { runExtractFromFlags } from './src/cli-extract.ts';
import { hasStandaloneHelp } from './src/cli-help.ts';
import { buildHelp } from './src/cli-help-text.ts';
import { buildPelvisArgs } from './src/cli-pelvis.ts';
import { buildRetargetArgs } from './src/cli-retarget.ts';
import { Usage } from './src/cli-values.ts';
import { runCloth } from './src/cloth.ts';
import { runCompare, type CompareArgs } from './src/runcompare.ts';
import { runPelvis } from './src/pelvis.ts';
import { runRetarget, type RetargetArgs } from './src/run.ts';

const HELP = buildHelp(pkg.version);

/**
 * Reads `--flag value` pairs and `--switch`es. `aliases` maps a second name to the flag it stands for
 * (rig-c/pose#243): the value is stored under the flag's own name. A flag given twice is refused; a flag
 * and its alias given together are accepted when they agree and refused, naming both, when they differ.
 */
function parseFlags(argv: string[], flags: readonly string[], switches: readonly string[], aliases: Readonly<Record<string, string>> = {}): Map<string, string> {
  const out = new Map<string, string>();
  // An agreeing pair records null: both spellings have now been used.
  const spelled = new Map<string, string | null>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) throw new Usage(`unexpected argument "${a}"`);
    const name = a.slice(2);
    if (name.includes('=')) {
      const flag = name.slice(0, name.indexOf('='));
      throw new Usage(`unexpected "${a}"; pass "--${flag} <value>" instead of "--${flag}=<value>"`);
    }
    if (switches.includes(name)) {
      if (out.has(name)) throw new Usage(`${a} is given twice`);
      out.set(name, 'true');
      continue;
    }
    const flag = Object.hasOwn(aliases, name) ? aliases[name]! : name;
    if (!flags.includes(flag)) throw new Usage(`unknown flag ${a}; the flags are ${[...flags, ...Object.keys(aliases), ...switches].map((f) => `--${f}`).join(', ')}`);
    const v = argv[++i];
    if (v === undefined || (v === '' && flag !== 'depth-shade') || v.startsWith('--')) throw new Usage(`${a} needs a value`);
    const before = spelled.get(flag);
    if (before === a || before === null) throw new Usage(`${a} is given twice`);
    if (before !== undefined) {
      const prior = out.get(flag)!;
      if (prior === v) {
        spelled.set(flag, null);
        continue;
      }
      // One of the two is the flag's own name and the other its alias: the line names the flag first.
      const [own, ownV, alias, aliasV] = before === `--${flag}` ? [before, prior, a, v] : [a, v, before, prior];
      throw new Usage(`${own} "${ownV}" and ${alias} "${aliasV}" are both given and differ; ${alias} is another name for ${own}, so give one`);
    }
    spelled.set(flag, a);
    out.set(flag, v);
  }
  return out;
}

/**
 * rig-c/pose#243: the names the rest of the toolchain uses for the same inputs — `rigc render --animation`,
 * and the exam grader's `--sequence` — accepted beside this command's own.
 */
const RETARGET_ALIASES = { sequence: 'pose', animation: 'name' } as const;

function retargetArgs(argv: string[]): RetargetArgs {
  const f = parseFlags(argv, ['rig', 'map', 'pose', 'out', 'name', 'person', 'base-motion', 'images', 'min-score', 'smooth', 'flip', 'short', 'bends', 'bend-tolerance', 'switch-tolerance', 'switch-min', 'switch-at', 'profile', 'build', 'reference', 'render', 'parts', 'report', 'camera', 'leg-scale', 'depth-scale', 'depth-shade', 'depth-shade-chains', 'idle', 'merge', 'reduce', 'reduce-hip', 'stance', 'floor', 'draw-order', 'contact-keys', 'shoulder-lift', 'cloth-track', 'cloth-windows', 'skirt-slots'], ['coco', 'plant-feet', 'carry-idle', 'raised-by-head', 'reduce-keep-planted', 'verbose', 'summary'], RETARGET_ALIASES);
  const rawProfile = f.get('profile') ?? 'spine';
  if (rawProfile !== 'spine' && rawProfile !== 'rig-play' && rawProfile !== 'spine-html') {
    throw new Usage(`--profile is "${rawProfile}"; it must be spine or rig-play`);
  }
  const profile: RetargetArgs['profile'] = rawProfile === 'spine' ? 'spine' : 'rig-play';
  const nameFlag = argv.includes('--name') || !argv.includes('--animation') ? '--name' : '--animation';
  const parsed = buildRetargetArgs(f, profile, nameFlag);
  if (rawProfile === 'spine-html') {
    process.stderr.write('rig-pose: --profile spine-html is deprecated and reads as --profile rig-play, the same rules; it is accepted through 1.x — pass --profile rig-play\n');
  }
  return parsed;
}

function compareArgs(argv: string[]): CompareArgs {
  const f = parseFlags(argv, ['reference', 'render', 'map', 'retarget-report', 'reference-hands', 'render-hands', 'cloth-reference', 'cloth-render', 'cloth-windows', 'report', 'sheet'], []);
  return buildCompareArgs(f);
}

function runClean(argv: string[], say: (l: string) => void): void {
  const f = parseFlags(argv, ['pose', 'out', 'legs', 'rest', 'person', 'hold', 'hold-speed', 'hold-reach', 'depth'], ['loop', 'coco', 'hips-inferred']);
  cleanFromFlags(f, say);
}

export function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  if (cmd === undefined || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  if (cmd === '--version' || cmd === '-v') {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }
  /** retarget --verbose (rig-c/pose#238): a collapsed refusal prints the per-frame lines it stands for before itself. */
  let verbose = false;
  try {
    if (hasStandaloneHelp(cmd, rest)) {
      process.stdout.write(HELP);
      return 0;
    }
    if (cmd === 'retarget') {
      const ra = retargetArgs(rest);
      verbose = ra.output === 'verbose';
      runRetarget(ra, (l) => process.stdout.write(`${l}\n`));
      return 0;
    }
    if (cmd === 'compare') {
      runCompare(compareArgs(rest), (l) => process.stdout.write(`${l}\n`));
      return 0;
    }
    if (cmd === 'extract') {
      const f = parseFlags(rest, ['model', 'map', 'animation', 'fps', 'out'], ['loop']);
      runExtractFromFlags(f, (l) => process.stdout.write(`${l}\n`));
      return 0;
    }
    if (cmd === 'clean') {
      runClean(rest, (l) => process.stdout.write(`${l}\n`));
      return 0;
    }
    if (cmd === 'pelvis') {
      const f = parseFlags(rest, ['pose', 'out', 'frames', 'mode', 'pelvis-keys', 'person'], []);
      runPelvis(buildPelvisArgs(f), (l) => process.stdout.write(`${l}\n`));
      return 0;
    }
    if (cmd === 'convert') {
      const f = parseFlags(rest, ['coco', 'out'], []);
      runConvertFromFlags(f, (l) => process.stdout.write(`${l}\n`));
      return 0;
    }
    if (cmd === 'cloth') {
      const f = parseFlags(rest, ['rig', 'map', 'skirt-slots', 'animation', 'fps', 'frames', 'pose', 'person', 'alpha-min', 'windows', 'out'], []);
      runCloth(buildClothArgs(f), (l) => process.stdout.write(`${l}\n`));
      return 0;
    }
    process.stderr.write(`rig-pose: unknown command "${cmd}" — the commands are: extract, pelvis, clean, retarget, convert, compare, cloth\n`);
    return 2;
  } catch (error) {
    return formatCliError(cmd, rest, verbose, error);
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
