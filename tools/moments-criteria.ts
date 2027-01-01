// --- the fixed criteria (v2) ---------------------------------------------

export const TURN_RATIO = 0.75;
export const DEPTH_RATIO = 0.7;
export const FACE_UNITS = 1.0;
export const CROSS_PAST = 0.25;
export const MEET_GAP = 0.5;
export const HAND_SCORE = 0.5;
export const GAP = 2;
export const MIN_FRAMES = 3;

export type Reason = 'turn' | 'depth' | 'order' | 'hand' | 'fold';
export const REASONS: readonly Reason[] = ['turn', 'depth', 'order', 'hand', 'fold'];
export const WHY: Record<Reason, string> = {
  turn: 'body rotation — the painting is one view of the body; a turned torso or pelvis needs another view, and bones only turn in the picture plane',
  depth: 'foreshortening — a bone keeps its length; a limb pointing toward or away from the camera is shorter in the picture, and the rig cannot shorten it',
  order: 'draw order — a limb in front of or behind the face, or across the torso, changes which part covers which; the rig draws in one fixed order',
  hand: 'hand shape — the rig has no finger bones; the painted hand keeps its painted shape (a candidate: the hand is raised and seen, its shape is not read)',
  fold: 'the rig itself folds — a mesh turns inside out under these keys (rig-side evidence, from rigc render --folds)',
};

export const r4 = (v: number) => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};
