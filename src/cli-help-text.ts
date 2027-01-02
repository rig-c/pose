import { RETARGET_HELP } from './cli-help-retarget.ts';

export function buildHelp(version: string): string {
  return `rig-pose ${version} — motion from a pose sequence onto a rig-c rig

Usage:
  rig-pose extract --model <skeleton.model.json> --map <extract-map.json> --animation <name|all> --fps <rate> --out <pose.json|dir> [--loop]
  rig-pose pelvis --pose <pose.json> --out <pose.pelvis.json> (--frames <dir> [--mode silhouette|waistband|below-cover] | --pelvis-keys <keys.json>) [--person <id>]
  rig-pose clean --pose <pose.json> --out <pose.clean.json> [--loop] [--legs 5] [--rest 7] [--hold off] [--depth walk|run] [--coco] [--person <id>]
  rig-pose retarget --rig <rig> --map <map.json> --sequence <pose.json> --out <motion.json> [--animation dance] [flags]
  rig-pose convert --coco <coco17.json> --out <pose.json>
  rig-pose compare --reference <pose.json> --render <pose.json> --map <map.json> [flags]
  rig-pose cloth (--rig <rig> --map <map.json> --skirt-slots <s1,s2,...> [--animation dance] [--fps 24] | --frames <dir> --pose <pose.json> [--person <id>] [--alpha-min 16]) [--windows <t0-t1,...>] --out <cloth.json>
  rig-pose --version | --help

extract (compiled source landmarks; clean the output before retarget)
  --model <file>       compiled skeleton.model.json; raw Spine is refused with the rigc ingest/build remedy
  --map <file>         rig-pose-extract-map/1: sidedness and explicit joint/bone/origin-or-tip rows
  --animation <name|all>  one source animation, or all in source order (numbered files under --out)
  --fps <rate>         required positive frame rate; nonloop ends on the first sample at/after duration
  --out <file|dir>     pose sequence and <file>.extract.json provenance; a directory for all
  --loop               one fixed-rate cycle, endpoint excluded; source duration must agree with N/fps

pelvis (before clean; rig-c/pose#288)
  --pose <file>         rig-pose-sequence/1 as a scan wrote it, before clean (a cleaned one is refused,
                        PELVIS_AFTER_CLEAN: clean must smooth the track this writes)
  --out <file>          the same sequence with the pelvis track: "pelvisTilt" on every frame and "pelvisSource",
                        written as rig-pose-sequence/1.1. pelvisTilt is Spine degrees (counter-clockwise, y up) of
                        the direction from the figure's right hip to its left — the angle retarget reads off
                        r_hip → l_hip, about 0 facing the camera — or null on a frame the reading declined
  --frames <dir>        the picture: one PNG per sequence frame, in file-name order, the sequence's size (no video;
                        extract the frames first). The hip keypoints place the reading; their angle is not read
  --mode silhouette|waistband|below-cover
                        silhouette (default): the straightest edge of the drawn figure across the hip span (between
                        the two hip keypoints), within 40° of level and one hip width of the hips' height — a drawn
                        pelvis line or the edge of a drawn hip. waistband: the top edge of a garment covering the hips
                        (skirt, shorts) — the colour at the hips' midpoint, its first row in each column of the span.
                        below-cover: for a garment whose top is hidden under another (a sweater's hem over a skirt)
                        — the bottomwear's lower hem across the span, where each thigh leaves it, and the band's top
                        only where nothing covers it; the mean of those cues, declined when they differ by more
                        than 8° (a CUES line per frame; the hip keypoints are printed there, not fitted).
                        Forearms (elbow → wrist) and hands are masked. A frame either cannot read (the pelvis blank,
                        no garment, no straight edge over 60% of the span) is declined, named on a DECLINED line,
                        and written null: marked, not guessed
  --pelvis-keys <file>  the hand override, instead of --frames: rig-pose-pelvis-keys/1, { "spec":
                        "rig-pose-pelvis-keys/1", "keys": [{ "frame", "deg" }], "note"? } — the tilt in pelvisTilt's
                        sense at frames, linear between keys (the short way round) and held outside them;
                        pelvisSource "keys". A frame may be fractional (a drawn key between scan frames,
                        rig-c/pose#294); frames strictly increase within [0, last frame], one outside is refused
  --person <id>         the person to read when the sequence holds more than one; only that person is written

  clean then smooths pelvisTilt as its own track (the legs' window, wrapped with --loop), and retarget keys
  the map's pelvis chain (one bone, joints r_hip → l_hip) from it, printing PELVIS: from <source>, swing N°.

clean (required before retarget; rig-c/pose#67)
  --pose <file>         rig-pose-sequence/1 as a scan wrote it, or COCO-17 with --coco
  --out <file>          the cleaned rig-pose-sequence/1, carrying the record of what was done ("cleaned");
                        also writes <out>.figure-scale.json, an external measured input-scale diagnostic
  --coco                read --pose as coco17-sequence/1 and convert it first (neck = the shoulders' midpoint)
  --person <id>         the person to clean when the sequence holds more than one; only that person is written
  --loop                the sequence is one cycle (a gait's strike to strike): every window wraps, last frame
                        to first, and the floor is re-pinned; the sequence is written with "travel": "in-place"
                        (rig-c/pose#92)
  --legs <n>            Savitzky–Golay window over the legs — both hips, knees and ankles (default: 5)
  --rest <n>            Savitzky–Golay window over every other joint (default: 7)
                        n is 1 (none), or odd and ≥ 5: a quadratic through 3 points passes through all three
  --hips-inferred       declare the hips inferred (rig-c/pose#63): r_hip and l_hip are marked "inferred" — a
                        position the detector supplied but did not see — on every frame where they have one, and
                        the record says so (hipsInferred: { by: "declared" }). Positions are unchanged, so retarget's
                        keys are too; its POSTURE line does not read the hip tilt ("hip tilt not read: hips inferred")
  --hold off            turn the stillness hold off (rig-c/pose#91); recorded as hold: "off"
  --hold-speed <n>      the hold's speed limit, trunk lengths per frame (default: 0.015)
  --hold-reach <n>      how far a held joint may lie from its span median, trunk lengths (default: 0.03)
  --depth walk|run      derive each limb segment's depth on every frame (rig-c/pose#281; off by default, and
                        without it the output is unchanged): "depth": { "<segment>": { ratio, sign, source:
                        "derived" } }, written as rig-pose-sequence/1.2. ratio = drawn length ÷ rest length (the
                        larger side's 95th-percentile length over the clip); sign +1 when the segment's far end is
                        nearer the camera, -1 farther, 0 flat (ratio within 0.95–1.05, or above it) or undecided
                        (the trunk side-on). Which way a foreshortened segment leans comes from the body, with
                        "forward" the trunk's facing: thigh and forearm forward (a hip flexes forward, an elbow
                        bends back); an upper arm with the opposite leg (forward when the other thigh is the more
                        foreshortened); a shin back (a knee folds it back) — the same in a walk and a run, after
                        the owner's two statements (rig-c/pose#336): a walk's lifted foot is behind the supporting
                        leg, a run's lifted leg is in front, its knee protruding. The gait is this flag's value and
                        decides the joint --draw-order depth reads. tools/skeleton.ts colours the segments
                        by it, and retarget --report orders the limbs front to back by it (layers)

  In order, each step printed with its figures: (1) spikes — a joint more than 0.2 trunk lengths
  (neck → mid_hip, the median over the clip) from its 5-frame median takes the median, each listed by
  frame and joint; without --loop the first and last two frames, whose window a clip end cuts, are not
  tested and are listed as untested; (2) occlusion — a joint not "observed", or scored under 0.3, takes its 3-frame median;
  (3) a quadratic Savitzky–Golay per joint, the window cut at the ends (wrapped with --loop); (4) with
  --loop, the figure moved in y so the lowest ankle over the cycle is where it was before smoothing.
  A median is per coordinate over the window's frames where the joint has a position. A joint with no
  position on a frame is left without one (retarget holds it). States and scores are written as read.
  Jitter: the mean |second difference| of y over every joint, px/f², before and after.
  (5) the stillness hold (rig-c/pose#91), per joint, on the cleaned positions: a span of ≥ 0.5 s where the
  joint's 5-frame median speed (its movement from the frame before, in trunk lengths) is under --hold-speed and
  it stays within --hold-reach of its own span median is written as that median, blended in linearly over the
  6 frames before and out over the 6 after (two holds of a joint back to back, or under 6 frames apart, cross-fade
  over the 6 frames plus the gap, centred on it, SEAM); each hold is printed (HOLD) and recorded with its jitter before and
  after, and the joints not held where others are are named with the test each fails (UNHELD).
${RETARGET_HELP}
convert
  --coco <file>         coco17-sequence/1: { format, width, height, source, frames: [{ t, keypoints }] },
                        keypoints in COCO's order as 17 [x, y, score] or 51 numbers, or null
  --out <file>          the rig-pose-sequence/1 it becomes; neck = the shoulders' midpoint

compare
  --reference <file>    rig-pose-sequence/1: the source video's keypoints
  --render <file>       rig-pose-sequence/1: the same detector on rigc's render of the retargeted motion,
                        rendered at the reference's rate — same frame count, times within 1 ms
  --map <map.json>      rig-pose-map/1: its arm and leg segments are compared
  --retarget-report <f> the retarget's --report: a limb finding inside a set's span suggests paint, outside rig
  --reference-hands <f> --render-hands <f>
                        COCO-WholeBody keypoints ({ frames: [{ t, points: [[x, y, score] x 133] }] }) for
                        hand visibility from the 21 hand points; without them, from the wrist scores
  --cloth-reference <f> --cloth-render <f> --cloth-windows <t0-t1,...>
                        cloth tracks (rig-c-cloth-track/0: hip_x and hem_mid per frame, in hip widths) and
                        the windows, in seconds, #34's lag, swing ratio and overshoot are read over; a render
                        track in rig world units needs --retarget-report (its scale); without the tracks,
                        cloth reads "not measured"
  --report <file>       write the comparison as JSON (rig-pose-compare/1)
  --sheet <png>         draw the reference and render skeletons side by side at each finding's worst frame

  A finding is a run of frames over a bar lasting >= 0.15 s (gaps of one frame merged), worst first.
  The bars (docs/REFERENCE.md, "Compare"): arm and leg segment direction > 20 deg; hand visibility reference >= 0.6
  while render < 0.4; foot plant render > 0.05 while reference < 0.02 hip widths/frame; eye-line tilt
  > 15 deg; torso length and hip height range under 0.5 x the reference's; cloth outside #34's bands.
  Exit 0 whenever it compared, findings or not.

cloth (rig-c/pose#34)
  --rig <path>          the built rig (skeleton.model.json, its build directory, or a rig.json / rig directory):
                        stepped at --fps through rig-c's core poser (poseRawAnimationEach with physicsClockStep)
                        to measure the skirt slots in rig world units
  --map <map.json>      with --rig: rig-pose-map/1, naming the two hip points (the hip line's "a>b" aim, or the
                        first bones of the chains starting at r_hip and l_hip) that set the hip width and mid-hip
  --skirt-slots <list>  with --rig: comma-separated slot names whose drawn attachments form the skirt
  --animation <name>    with --rig: the animation to step (default: dance)
  --fps <n>             with --rig: the stepping rate in frames per second (default: 24)
  --frames <dir>        instead of --rig: one isolated skirt PNG per frame of --pose, in file-name order, the
                        sequence's picture size, measured in picture px
  --pose <file>         with --frames: rig-pose-sequence/1 whose r_hip and l_hip set the hip width and mid-hip
  --person <id>         with --frames: the person to read when --pose holds more than one
  --alpha-min <1..255>  with --frames: the alpha threshold for skirt pixels on transparent PNGs, and the RGB
                        colour-distance threshold from the border median on opaque-background PNGs such as
                        rigc render --slot (default: 16; a skirt within < --alpha-min of the background is
                        refused as CLOTH_EMPTY_FRAME)
  --windows <t0-t1,...> optional windows in seconds (named A, B, ...) over which #34's lag, swing ratio and
                        overshoot are computed (stroke threshold 0.2 hip widths) and written under "skirtSwing"
  --out <file>          where the rig-c-cloth-track/0 JSON is written, ready for rig-pose compare

Exit codes: 0 written (compare: compared), 1 refused (every reason printed), 2 bad invocation.
`;
}
