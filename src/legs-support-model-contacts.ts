import type { Side } from './legs-chains.ts';

/** A contact key's value: the foot down, both, or none (flight). */
export type ContactSide = Side | 'both' | 'none';

export interface ContactKeys {
  /** The file's keys, as read: strictly increasing frames within the sequence's span. */
  keys: Array<{ frame: number; side: ContactSide }>;
  /** Per frame, the key in force (the last key at or before the frame), or null before the first key. */
  key: Array<ContactSide | null>;
  /** The frames of keys no frame takes: the next key comes before the next whole frame (two keys between two frames). */
  unreached: number[];
}

/** rig-c/pose#303: what the contact keys did to a clip's support, set on `Feet` by `contactKeysOf`. */
export interface ContactKeysReading {
  keys: ContactKeys['keys'];
  /** Per frame, the key in force, or null before the first key. */
  key: Array<ContactSide | null>;
  /** The first frame a key covers; every frame from it to the last is covered. */
  from: number;
  /** Per frame, the support read without the keys (#280's or ankle height's). */
  before: Array<Side | null>;
  /** Per frame, whether a key decided its support (false outside the cover, and on a `both` run no side names, `kept`). */
  keyed: boolean[];
  /** The frames of `both` runs that keep the reading without keys: no keyed support before, no single-foot key after. */
  kept: number[];
  /** Runs of frames whose support the keys changed: the support without them (`was`) and with them (`now`; null: flight). */
  changed: Array<{ frames: [number, number]; was: Side | null; now: Side | null }>;
  /** As `ContactKeys.unreached`. */
  unreached: number[];
}
