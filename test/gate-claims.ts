import { wrap, type RefRunOutput } from './gate-fixture.ts';
import { trackId, type ContinuityVerdict } from './gate-continuity.ts';

export interface TrackClaim {
  ref: string; // 'dancer' | 'second' | '*'
  track: string; // e.g. 'sleeve_r1.rotate' or '*'
  frames: [number, number] | '*';
  issue: string; // e.g. '#206'
}

/**
 * Parse `Claim-Track: <ref> <track> <start>..<end>|* #<issue>` lines from PR body / commit messages.
 */
export function parseTrackClaims(text: string): TrackClaim[] {
  const claims: TrackClaim[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const m = /^\s*Claim-Track:\s*(\S+)\s+(\S+)\s+(\*|\d+\.\.\d+|\d+)\s+(#\d+)\s*$/i.exec(rawLine);
    if (m === null) continue;
    const [, ref, track, rangeStr, issue] = m as unknown as [string, string, string, string, string];
    let frames: [number, number] | '*';
    if (rangeStr === '*') {
      frames = '*';
    } else if (rangeStr.includes('..')) {
      const [lo, hi] = rangeStr.split('..').map((x) => Number.parseInt(x, 10)) as [number, number];
      frames = [lo, hi];
    } else {
      const f = Number.parseInt(rangeStr, 10);
      frames = [f, f];
    }
    claims.push({ ref, track, frames, issue });
  }
  return claims;
}

function isFrameClaimed(claims: readonly TrackClaim[], ref: string, track: string, frame: number): boolean {
  for (const c of claims) {
    if (c.ref !== '*' && c.ref !== ref) continue;
    if (c.track !== '*' && c.track !== track) continue;
    if (c.frames === '*' || (frame >= c.frames[0] && frame <= c.frames[1])) return true;
  }
  return false;
}

export interface RefDiffVerdict {
  ref: string;
  totalTracks: number;
  movedTracks: string[];
  claimedTracks: string[];
  unclaimedTracks: string[];
  failures: string[];
}

/**
 * Compare every track of `candidate` against `base` on one reference scan.
 * Unclaimed track changes (or non-byte-identical tracks outside claimed frames) are refused as `GATE_UNCLAIMED_TRACK`.
 */
export function diffReferenceTracks(base: RefRunOutput, candidate: RefRunOutput, claims: readonly TrackClaim[]): RefDiffVerdict {
  const ref = candidate.ref.name;
  const baseMap = new Map(base.tracks.map((t) => [trackId(t), t]));
  const candMap = new Map(candidate.tracks.map((t) => [trackId(t), t]));
  const allIds = [...new Set([...baseMap.keys(), ...candMap.keys()])];

  const movedTracks: string[] = [];
  const claimedTracks: string[] = [];
  const unclaimedTracks: string[] = [];
  const failures: string[] = [];

  for (const id of allIds) {
    const bt = baseMap.get(id);
    const ct = candMap.get(id);
    if (bt === undefined || ct === undefined) {
      movedTracks.push(id);
      if (isFrameClaimed(claims, ref, id, 0)) {
        claimedTracks.push(id);
      } else {
        unclaimedTracks.push(id);
        failures.push(`GATE_UNCLAIMED_TRACK: ${ref} track "${id}" was ${bt === undefined ? 'added' : 'removed'} without a Claim-Track declaration`);
      }
      continue;
    }
    if (JSON.stringify(bt) === JSON.stringify(ct)) continue;

    movedTracks.push(id);
    const len = Math.max(bt.keys.length, ct.keys.length);
    const unclaimedFrames: number[] = [];
    let maxDiff = 0;
    for (let f = 0; f < len; f++) {
      const bk = bt.keys[f];
      const ck = ct.keys[f];
      if (JSON.stringify(bk) === JSON.stringify(ck)) continue;
      if (bk !== undefined && ck !== undefined && Array.isArray(bk.v) && Array.isArray(ck.v)) {
        for (let k = 0; k < Math.min(bk.v.length, ck.v.length); k++) {
          const bv = bk.v[k];
          const cv = ck.v[k];
          if (typeof bv === 'number' && typeof cv === 'number') {
            const d = bt.property === 'rotate' ? Math.abs(wrap(cv - bv)) : Math.abs(cv - bv);
            if (d > maxDiff) maxDiff = d;
          }
        }
      }
      if (!isFrameClaimed(claims, ref, id, f)) {
        unclaimedFrames.push(f);
      }
    }
    if (unclaimedFrames.length === 0) {
      claimedTracks.push(id);
    } else {
      unclaimedTracks.push(id);
      const span =
        unclaimedFrames.length === 1
          ? `${unclaimedFrames[0]}`
          : `${unclaimedFrames[0]}..${unclaimedFrames[unclaimedFrames.length - 1]} (${unclaimedFrames.length}f)`;
      failures.push(
        `GATE_UNCLAIMED_TRACK: ${ref} track "${id}" moved on unclaimed frame(s) ${span} (max |Δ| = ${maxDiff.toFixed(2)}) — declare "Claim-Track: ${ref} ${id} ${unclaimedFrames[0]}..${unclaimedFrames[unclaimedFrames.length - 1]} #<issue>" in the PR body if intentional`,
      );
    }
  }

  return {
    ref,
    totalTracks: allIds.length,
    movedTracks,
    claimedTracks,
    unclaimedTracks,
    failures,
  };
}

export function formatGateTable(rows: ReadonlyArray<{ diff?: RefDiffVerdict; cont: ContinuityVerdict }>): string {
  const header =
    'ref      | tracks | moved | claimed | unclaimed | max |Δ| (°/f)              | max bridge |elbow| | max switch |Δ| | clamp sat | folds';
  const sep =
    '---------+--------+-------+---------+-----------+----------------------------+--------------------+----------------+-----------+---------';
  const body = rows.map(({ diff, cont }) => {
    if (diff === undefined) {
      return `${cont.ref.padEnd(8)} |   SKIP |  SKIP |    SKIP |      SKIP | ${`${cont.maxDelta.toFixed(2)}° (${cont.maxDeltaWhere})`.padEnd(26)} | ${cont.maxBridgeElbow.toFixed(2)}° | ${cont.maxSwitchDelta.toFixed(2)}° | ${cont.clampSaturations} | ${cont.foldsStatus}`;
    }
    const cRef = diff.ref.padEnd(8);
    const cTr = String(diff.totalTracks).padStart(6);
    const cMv = String(diff.movedTracks.length).padStart(5);
    const cCl = String(diff.claimedTracks.length).padStart(7);
    const cUn = String(diff.unclaimedTracks.length).padStart(9);
    const cDl = `${cont.maxDelta.toFixed(2)}° (${cont.maxDeltaWhere})`.padEnd(26);
    const cBr = `${cont.maxBridgeElbow.toFixed(2)}°`.padStart(18);
    const cSw = `${cont.maxSwitchDelta.toFixed(2)}°`.padStart(14);
    const cSa = String(cont.clampSaturations).padStart(9);
    const cFo = (cont.foldsStatus === 'SKIP' ? 'SKIP' : `${cont.foldedFrames}/${cont.meshCount}m`).padStart(8);
    return `${cRef} | ${cTr} | ${cMv} | ${cCl} | ${cUn} | ${cDl} | ${cBr} | ${cSw} | ${cSa} | ${cFo}`;
  });
  return [header, sep, ...body].join('\n');
}
