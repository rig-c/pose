import { isObject } from './problems.ts';

type Copy = (value: unknown) => unknown;

// Validate and copy the same own fields, including unknown keys for diagnostics.
// Follow only the containers the reader inspects, never arbitrary input depth.
function fields(children: Record<string, Copy> = {}): Copy {
  return value => {
    if (!isObject(value)) return value;
    const out: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(value)) {
      out[key] = Object.hasOwn(children, key) ? children[key]!(value[key]) : value[key];
    }
    return out;
  };
}

// Present a hole as a missing value at its index, so even forEach-based
// readers (including the measured hip runs) diagnose it.
function items(copy: Copy = value => value): Copy {
  return value => {
    if (!Array.isArray(value)) return value;
    const out: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      if (!Object.hasOwn(value, i)) {
        // A sparse length can be much larger than the supplied data. Report
        // the first missing row without expanding the rest of the array.
        out.push(undefined);
        break;
      }
      out.push(copy(value[i]));
    }
    return out;
  };
}

const runs = items(items());
const hipsInferred = fields({
  fit: fields(), read: runs, interpolated: runs, scaled: runs, held: runs, unmeasured: runs,
  declined: items(fields({ frames: items() })),
});

export const recordInput = fields({
  params: fields({ hipsInferred, hold: fields(), pelvis: fields(), depth: fields() }),
  spikes: fields({ found: items(fields()), untested: items() }),
  jitter: fields(),
  holds: items(fields({ frames: items(), excursion: items(), jitter: fields() })),
  unheld: items(fields({ frames: items() })),
  seams: items(fields()),
});
