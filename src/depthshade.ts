/** Slot light RGB from signed gait depth (#446); pure and opt-in. */
export type {
  ShadeTrack, ShadeSelection, ShadeCleanParams, ShadeHeldSpan, ShadeUnreadSpan,
  ShadeSegmentReading, ShadeLimb, ShadeReconstruction,
} from './depthshade-model.ts';
export { depthShadeTracks, shadeReconstruction } from './depthshade-output.ts';
export { shadeLimit } from './depthshade-problems.ts';
export { readDepthShade } from './depthshade-read.ts';
export { selectShadeChains, shadeSlots } from './depthshade-selection.ts';
export { heldShadeSigns } from './depthshade-signs.ts';
