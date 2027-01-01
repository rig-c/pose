import type { AlternateSet, JointMap } from './map.ts';
import type { SwitchOptions } from './switch-types.ts';
import { Refusal } from './problems.ts';

export type ChainPicks = Map<string, Array<AlternateSet | null>>;

export interface GestureGap {
  set0: AlternateSet;
  set1: AlternateSet;
  g0: number;
  g1: number;
  chains: readonly string[];
  heldSetFor: (cn: string) => AlternateSet | null;
  cClamp: ChainPicks;
}

export interface BridgeInput {
  map: JointMap;
  targets: ReadonlyMap<string, readonly number[]>;
  times: readonly number[];
  opts: SwitchOptions;
  byChain: ReadonlyMap<string, ReadonlyMap<string, readonly number[]>>;
  distances: ReadonlyMap<string, readonly number[]>;
  hyst: number;
  n: number;
}

/** A missing drawing or slot is absent even when its name is inherited. */
export function ownValue<T>(record: Record<string, T>, name: string): T | undefined {
  return Object.hasOwn(record, name) ? record[name] : undefined;
}

export function refuseBridge(text: string, code = 'POSE_LANDS'): never {
  throw new Refusal([{ code, text: `gesture bridge: ${text}` }]);
}

export function finite(value: number | undefined, label: string): number {
  if (value === undefined || !Number.isFinite(value)) refuseBridge(`${label} is ${value}; required a finite number`);
  return value;
}

export function sample(series: readonly number[] | undefined, i: number, label: string): number {
  return finite(series && Object.hasOwn(series, i) ? series[i] : undefined, `${label} frame ${i}`);
}

export function distance(input: BridgeInput, set: AlternateSet, cn: string, i: number): number {
  return sample(input.byChain.get(set.name)?.get(cn), i, `set "${set.name}" chain "${cn}" distance`);
}

export function bridgeChain(map: JointMap, cn: string) {
  const chain = map.chains.find(c => c?.name === cn);
  if (!chain || !chain.bones.length || chain.bones.findIndex(b => !b) >= 0) {
    refuseBridge(`chain "${cn}" needs a nonempty list of mapped bones`);
  }
  return chain;
}

/** A null cell means unclaimed. An absent cell is never a claim or a hold. */
export function chainRow(rows: ChainPicks, cn: string, first: number, last: number) {
  const row = rows.get(cn);
  if (!row) refuseBridge(`chain "${cn}" has no row for frames ${first}–${last}`);
  for (let i = first; i <= last; i++) {
    if (!Object.hasOwn(row, i) || row[i] === undefined) refuseBridge(`chain "${cn}" frame ${i} needs a drawing or null`);
  }
  return row;
}

/** Every gap is strictly inside the sequence, with a switch on either side. */
export function checkGap({ g0, g1, chains }: GestureGap, { n, times, opts, hyst }: BridgeInput): void {
  if (n !== times.length || !Number.isInteger(g0) || !Number.isInteger(g1) || g0 < 1 || g1 < g0 || g1 >= n - 1) {
    refuseBridge(`gap ${g0}–${g1} needs two bordering frames within ${n} frames (${times.length} times)`, 'POSE_TIME');
  }
  for (let i = g0 - 1; i <= g1 + 1; i++) {
    const t = times[i]!;
    if (!Object.hasOwn(times, i) || !Number.isFinite(t) || t < 0 || (i >= g0 && t <= times[i - 1]!)) {
      refuseBridge(`frame ${i} time ${t}s; required finite, strictly increasing nonnegative times`, 'POSE_TIME');
    }
  }
  if (!chains.length) refuseBridge(`gap ${g0}–${g1} needs at least one chain`);
  for (const [label, value] of Object.entries({
    switchMin: opts.switchMin, switchTolerance: opts.switchTolerance, hysteresis: hyst, leaveTolerance: opts.switchTolerance + hyst,
  })) {
    if (!Number.isFinite(value) || value < 0) refuseBridge(`${label} is ${value}; expected a finite nonnegative value`);
  }
}
