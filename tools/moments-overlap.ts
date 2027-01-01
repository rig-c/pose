/** Connect inclusive frame ranges sharing a body part, preserving input order
 * both within components and by each component's first member. */
export function overlappingMoments<T extends { from: number; to: number; groups: readonly string[] }>(moments: readonly T[]): T[][] {
  const parent = moments.map((_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };

  // In start order, all earlier ranges still active for a part overlap one
  // another at this start. The last to end represents that entire component.
  const latest = new Map<string, number>();
  const order = parent.slice().sort((a, b) => moments[a]!.from - moments[b]!.from);
  for (const i of order) {
    const m = moments[i]!;
    for (const group of m.groups) {
      const j = latest.get(group);
      if (j !== undefined && moments[j]!.to >= m.from) parent[root(i)] = root(j);
      if (j === undefined || m.to > moments[j]!.to) latest.set(group, i);
    }
  }

  const components = new Map<number, T[]>();
  moments.forEach((m, i) => {
    const r = root(i);
    const members = components.get(r);
    if (members === undefined) components.set(r, [m]);
    else members.push(m);
  });
  return [...components.values()];
}
