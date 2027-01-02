const COMMAND_SWITCHES: Readonly<Record<string, ReadonlySet<string>>> = {
  extract: new Set(['loop']),
  pelvis: new Set(),
  clean: new Set(['loop', 'coco', 'hips-inferred']),
  retarget: new Set(['coco', 'plant-feet', 'carry-idle', 'raised-by-head', 'reduce-keep-planted', 'verbose', 'summary']),
  convert: new Set(),
  compare: new Set(),
  cloth: new Set(),
};

/**
 * Return true only when `--help` appears as a standalone flag on a known
 * command, never as the value of a value-taking flag and never when preceded
 * by a switch flag that does not belong to that command.
 */
export function hasStandaloneHelp(cmd: string, rest: readonly string[]): boolean {
  if (!Object.hasOwn(COMMAND_SWITCHES, cmd)) return false;
  const switches = COMMAND_SWITCHES[cmd]!;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--help') return true;
    if (a.startsWith('--') && !switches.has(a.slice(2))) i++;
  }
  return false;
}
