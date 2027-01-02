export const RETARGET_HELP = `
retarget
  --rig <path>          the rig spec rigc builds from: a rig.json, or a directory holding one
                        (with its motion.json beside it — @rig-c/parts writes the pair to <out>/rig/); naming
                        the rig.json reads no motion spec, so a rig that needs its motion is given as the directory
  --map <map.json>      rig-pose-map/1: which bones carry which joints
  --sequence <file>     rig-pose-sequence/1 (body-18 per frame) that rig-pose clean wrote; a sequence without
                        its "cleaned" record is refused (POSE_NOT_CLEANED), naming the clean command to run
  --pose <file>         the same flag under this command's first name (rig-c/pose#243); --sequence is the name
                        rig-c/exam's grader uses. Both given, they must name the same file
  --out <motion.json>   where the motion spec goes: the rig's own animations plus the new one,
                        ready for \`rigc build --rig <rig> --motion <motion.json>\`; a directory it names that is
                        not there yet is made once the run is green, and a "made directory" line says so
  --animation <name>    the new animation's name (default: dance); refused if the rig has one by that name
  --name <name>         the same flag under this command's first name (rig-c/pose#243); --animation is the name
                        rigc render uses. Both given, they must be the same name
  --coco                read --sequence as coco17-sequence/1: refused (POSE_NOT_CLEANED) — clean it with
                        rig-pose clean --coco, then retarget the cleaned file
  --person <id>         the person to follow when the sequence holds more than one
  --base-motion <path>  the rig's motion spec, when it is not motion.json beside rig.json
  --images <dir>        passed to rigc build: where the rig spec's images are, when its own "images" path
                        does not reach them (a rig.json copied away from its images)
  --shoulder-lift <file>  read supplied calibrated shoulder elevation relative to arms-down rest; unknown refuses
  --min-score <s>       a joint scored below s is not good on that frame and holds its last good
                        value (default: 0.3); a joint with no score is good
  --smooth <n>          an alias kept since rig-c/pose#67: the smoothing is clean's (--legs, --rest); retarget
                        prints "--smooth is carried by clean; ignored" and smooths nothing
  --flip <deg>|off      a segment that turns more than <deg> degrees in one frame of the pose is
                        spread over the frames around the jump, centred on it, and listed as FLIP
                        (default: off, every turn kept as the pose gives it; 90 is the measured setting)
  --short <f>|off       a segment whose picture length on a frame is under <f> of its median length
                        (seen end-on, or collapsed by blur) has its angle there interpolated from the
                        frames either side, before the flip guard, and listed as SHORT; a run under <f>
                        lasting ≥ 0.15 s is also listed as END-ON (default: off; 0.35 is the measured
                        setting, f in (0, 1))
  --bends refuse|clamp  a hinge (elbow, knee: any joint inside a chain) bent the wrong way refuses
                        the run (default), or is straightened on that frame and listed
  --bend-tolerance <d>  degrees past straight a hinge may bend the wrong way before it counts (default: 0)
  --leg-scale <min,max>|off
                        each leg segment (two of one side's hip, knee, ankle) is scaled along its own x axis
                        (a scalex key) by its picture length over its straight length — the 95th percentile of
                        its picture length, in px — clamped to [min, max], listed as LEG-SCALE with the frames
                        clamped, the limits in px, and on a free leg how far the clamps moved its ankle from the
                        picture's; min and max are shares of that segment's own straight length, not of FEET's
                        leg length (the median hip → ankle --stance is in). FEET prints every segment's picture
                        length ÷ straight (min · median · max) with or without this flag: read the minimum
                        before choosing min. A bone under a scaled one is keyed through its parent's scale
                        (default: off; 0.8,1.05 is the card's range, rig-c/pose#47, read off a dance whose leg
                        picture length ran 0.86–1.18 of its median — not a walk's)
  --depth-scale <min,max>
                        foot-only perspective from clean --depth walk|run (+ toward camera); 0 < min <= 1 <= max.
                        Walk uses ankle depth, run knee depth; affine clip extrema per side (zero span: 1). Requires
                        a foot bone at each ankle; scales x/y about its ankle, the sole follows. Keeps the anatomical
                        ankle. DEPTH-SCALE reports per-side min/median/max and clamped frames (default: off).
  --depth-shade <k>    leg slot RGB shade from clean --depth walk|run; k in [0,1], off unless given.
  --depth-shade-chains <list>  with --depth-shade: comma-separated mapped arm/leg chain names; default legs.
                        Mapped arm/leg chain slots only; behind-plane depth normalized per limb over the clip,
                        holds recorded signs and uses the recorded clean SG windows. Preserves alpha and setup RGB; k=1 is an identity.
                        Bone --reduce leaves these dense RGB tracks intact. No far depth: no RGB track.
  --plant-feet          the hip is placed so the supporting foot stays where it took support: the lower ankle
                        in the picture, changing after the other has been 0.02 leg lengths lower for 0.1 s,
                        blended over 3 frames; a jump (both ankles and mid_hip 0.05 leg lengths above their
                        rolling floor — the 95th-percentile y over ±1 s — for ≥ 2 frames) follows the pose's
                        travel and re-plants on landing; a supporting ankle moving > 0.03 leg lengths a frame
                        releases its plant to the other foot, or to the pose's travel, until it is still
                        (< 0.01 for 2 frames) (FEET lines). Every support span is planted on one floor: its
                        supporting ankle moved in y onto the median of the spans' planted heights (world y on
                        the rig, posed by rig-c), the hip and everything above with it; FEET lists each span's
                        shift. On the 3 blend frames the supporting leg's scalex is stretched (k within
                        [0.92, 1.08], past it listed) so its ankle stays on the floor (rig-c/pose#85).
                        On a sequence with "travel": "in-place" (rig-c/pose#92) each supporting foot follows its
                        own ankle's picture x, scaled, instead of being held, no step releases it, and the hip's x
                        drift from the first frame to the last is spread back over the frames, closing the loop
  --floor <y>           with --plant-feet: the floor's world y (rig units, y up) instead of the median
  --stance <leg lengths> with --plant-feet: on a frame outside the jumps, a free ankle within this many
                        leg lengths of the supporting one in the picture, above or below, is planted. The unit
                        is FEET's leg length — each side's median picture length hip → ankle, in px on the FEET
                        line — not LEG-SCALE's straight length (a 95th percentile); STANCE prints the tolerance
                        in px and as a share of the straight leg. Keep it below the lifted-foot threshold the
                        material is graded at: a lifted foot under it is planted
                        too — its leg's scalex keys stretched by k = (root y − floor y) / (root y − ankle y) until
                        the foot reaches the floor, raised or lowered, k within [min(0.92, the leg's own fold on
                        the frame), 1.08] (#95; past it, reported, not forced); above the tolerance the foot is
                        lifted and keeps the pose's height; below it, it is reported (past the tolerance below,
                        #114) and not planted; "the pose's height kept" is printed only on frames no
                        --leg-scale clamp moved the free ankle (STANCE lines; default: off; 0.07 is the card's,
                        rig-c/pose#60, measured on a dance's flat-footed span — not a walk's)
  --raised-by-head      while a set whose arm is drawn raised shows (its "drawn" upper arm within 30° of straight
                        up), that arm's wrist goes where the reference's is against the head, in eye distances:
                        rig head centre + (reference wrist − reference head centre) × rig eye distance ÷ the
                        reference's, per frame; each eye distance is its median over the span. The head centre is
                        the eyes' midpoint; the rig's eyes are the two points the head chain's "a>b" aim names
                        (refused without one, RAISED_HEAD), posed from the targets of the bones above. A target out
                        of the arm's reach, too far or too near, goes to the reach limit on the ray from the head
                        centre toward it and is graded at that placed distance (REACH lines, in eye distances). A
                        two-bone solve on the rig's own lengths keeps the pose's elbow side; when the set's "turn"
                        holds the upper arm the forearm is re-aimed at the wrist. ART-RANGE: a forearm still past
                        its turn, or a held arm leaving the wrist > 0.01 eye distances short of its placed point
                        (the shortfall listed). RAISED lines (default: off; rig-c/pose#62)
  --draw-order depth    key the legs' draw order from the sequence's depth (clean --depth; rig-c/pose#304): on
                        each frame the leg whose depth reads farther from the camera is drawn behind the other,
                        a tie (equal depths) holding the order before, in rig-c's drawOrder timeline. The depth is
                        read at the joint the gait names (rig-c/pose#336): a walk (clean --depth walk) by the ankle,
                        the lifted foot behind; a run by the knee, the lifted leg in front. The legs'
                        slots must fill one unbroken run of the setup draw order (else the pair is not keyed and
                        the line names the slot between); a set's slot goes with the leg it depicts. Refused on
                        a sequence without depth (DRAWORDER_NO_DEPTH), and on a walk cleaned before rig-c/pose#336
                        (a shin leaning forward: DEPTH_RECLEAN; clean it again). With a layout.json
                        (rig-parts-layout/1) beside the rig and the map's "layout" binding each group to
                        r_forearm | l_forearm against "trunk" (rig-c/pose#346), each forearm is also drawn in
                        front of its target where its depth leans toward the camera by the tie, behind it
                        otherwise; a placement with no binding is refused by name (LAYOUT_UNBOUND), and so is a
                        layout bound to other rig bytes (LAYOUT_RIG_SHA). DRAWORDER lines (default: off)
  --contact-keys <file> which foot supports, by hand (rig-c/pose#303): rig-pose-contact-keys/1, { "spec":
                        "rig-pose-contact-keys/1", "keys": [{ "frame", "side" }], "note"? }, side l | r | both |
                        none; frames the sequence's, fractional allowed, strictly increasing in [0, N − 1]. A key
                        holds until the next one (contact is a state, not interpolated); before the first key the
                        support is read as without it. On every frame they cover the keys decide, over the
                        vertical speed (#280) and ankle height: none is flight; both, the foot that landed. Malformed
                        keys are refused by name (CONTACT_KEYS). FEET support and stride lines (default: off)
  --cloth-track <file>  fit the skirt's physics constraints to a reference cloth track (rig-c-cloth-track/0,
                        rig-c/pose#34): steps the compiled animations at the track's fps through rig-c's core
                        poser (poseRawAnimationEach with physicsClockStep) over the rig's own values plus
                        SKIRT_PHYSICS_GRID, drops any candidate whose skirt mesh folds on any stepped frame of
                        any animation in motion.json (refusing CLOTH_FIT_FOLDS if all fold), scores lag, swing
                        ratio and overshoot on the retargeted animation against #34's bands, and emits t=0
                        physics timeline tracks (inertia, strength, damping, mass, mix) onto every animation in
                        motion.json so switching animations keeps the fitted physics. Prints CLOTH lines and
                        records clothFit in --report (default: off)
  --cloth-windows <w>   with --cloth-track: windows in seconds (t0-t1[,t0-t1...]) over which lag, swing ratio
                        and overshoot are scored (default: the reference track's skirtSwing windows; refused as
                        CLOTH_FIT_WINDOWS when none are given or recorded, when a window is ≤ 12 frames, or when
                        a window has no reference hip stroke)
  --skirt-slots <list>  with --cloth-track: comma-separated slot names whose mesh attachments form the skirt
                        (default: discovered from mesh slots matching /skirt|bottomwear|dress|hem|kilt|gown/i;
                        refused as CLOTH_FIT_SLOTS when none match, when a named slot is missing, or when a
                        named slot has no mesh attachment)
  --idle <name>         the rig's animation read as its idle (default: idle). Every idle track the new
                        animation does not key, on any channel, is listed as IDLE-DROPPED (a blink, a
                        breath); one it keys is IDLE-KEPT-OUT, naming the track that keys it, and so is a
                        rotate, scale or shear of a bone above a mapped bone (a translate of one is carried)
  --carry-idle          loop the IDLE-DROPPED tracks into the new animation: the idle's keys repeated
                        every idle duration and cut at the new animation's end, with the value
                        interpolated there (default: off — a blink keyed over a set's art is the author's call)
  --merge <file>        merge rig-pose-tracks/1 into the new animation: { "spec": "rig-pose-tracks/1",
                        "tracks": [ <rigc-motion track> … ] } at absolute times from its start (blinks read
                        off the video); a track on a target and property it already keys is refused
                        (MERGE_CONFLICT), and so is a key past its duration (MERGE_TIME)
  --reduce <deg>        thin each mapped bone's rotate keys to few keys with curves (linear, or one raw
                        Bezier per span with handles at its thirds), on the pose's own frame times, so every
                        bone's world aim stays within deg of the dense keys on every frame; fitted top-down,
                        each bone against its parent's reduced error, so errors do not pile up down a chain.
                        Kept regardless: the first and last frame, the frames either side of a switch boundary
                        on the chains it changes, and the edges of every FLIP spread, SHORT span and RANGE run
                        (REDUCE lines; default: off). It runs last, on the final keys: with --leg-scale,
                        --plant-feet and --stance, a scaled bone's scalex is thinned within 5e-5 of its setup
                        length, a bone under one is re-solved through its parent as reduced, and each ankle
                        is held to what the reduced bones above it may move it by (rig-c/pose#94), printed
                        at the end as "ankle drift allowed" in units and leg lengths (rig-c/pose#240).
                        --reduce <deg>,<chain>=<deg>,… gives a map chain its own tolerance, the first item every
                        other chain's (rig-c/pose#283): legs held tight against slide while the trunk is smoothed,
                        e.g. --reduce 3,leg_r=0.2,leg_l=0.2; each LAND line and ankle allowance follows its
                        chain's tolerance, and the run line, the REDUCE lines and the report name them
  --reduce-hip <units>  with --reduce, thin the hip's translate keys too, its world origin within units
                        of the dense keys (default: the hip stays dense)
  --reduce-keep-planted with --reduce and --plant-feet, keep every frame of each support span on the
                        supporting leg (each mapped bone from the hip down to its ankle) at its dense key, so the
                        planted ankle lands as dense on its support frames: its landing tolerance there is the
                        plant's plus the hip's --reduce-hip, off them --reduce's allowance (rig-c/pose#251)
  --switch-tolerance <d>  a set of alternate drawings (the map's "alternates") may show on a frame where
                        every segment of its chains is within d degrees of its key skeleton (default: 25), and
                        only where every bone it shows by its "drawn" angle unaided (no "turn", the set not
                        re-solved) is within d degrees of it; a set whose key and drawn angle disagree by more
                        than d on such a bone is refused (SET_KEY_DRAWN, rig-c/pose#355)
  --switch-min <s>      a run of one set shorter than s seconds is dropped (default: 0.25)
  --switch-at first|peak  where a switch is keyed: first (default) keeps the frame the selection gave it;
                        peak moves each boundary to the frame within ±switch-min/2 where the chains it
                        changes turn fastest, among those that newly show a set only on frames within
                        2 × the switch tolerance of its key skeleton (it stays when none qualifies)
  --profile spine|rig-play  rigc's gate profile (default: spine, rigc's own default; spine-html is a
                        deprecated alias for rig-play through 1.x)
  --build <dir>         keep the gated build (skeleton.json, .atlas, .model.json) here, with the record of
                        what made it beside it: retarget.json (rig-pose-retarget/1 — both versions, each input
                        as given with its sha256, the sequence's source, every option as resolved; rig-c/pose#270)
  --reference <path>    with --build: written into retarget.json as "reference", exactly as given — the
                        video or file the motion was made to match. Echoed, never read: the path is not
                        checked to exist. Without it the record has no "reference" (compare's --reference
                        is another flag)
  --render <dir>        keep rigc's render of the animation (frames, contact.png, folds.json) here
  --parts <path>        @rig-c/parts' parts.json, or the directory holding it (its build's --out, beside rig/):
                        the neighbour pairs the seam reading reads — each limb's consecutive segments. Each
                        pair is read by rigc render --seam over the new animation and every span of a gap or
                        a ghost thicker than one cell prints a SEAM line and a report seams row; a reading,
                        never a gate. Without it no pair is declared (a rig spec carries none): seams: []
  --report <file>       write the run's measurements (holds, short, endOn, flips, bends, landings, folds, seams,
                        switches, uncovered, turns, range, artRange, raised, byHip,
                        idleDropped, idleKeptOut, merged, reduce) as JSON (default: <out>.report.json beside
                        the motion, a trailing .json of --out replaced); its wrote line names the mtime of a
                        report it replaced
  --verbose             print every line in full (rig-c/pose#238): the CLEAN line with the stillness hold's
                        per-joint record, one BEND line per frame under --bends clamp, and before a collapsed
                        POSE_BEND_ONE_WAY refusal the per-frame refusals it stands for. Without it, the CLEAN line
                        counts the holds (the record: --report's cleaned.holds, cleaned.unheld, cleaned.seams)
                        and each hinge's wrong-way frames are one line: count, frame range, worst angle
  --summary             print only the run line, one line per measure — GATE, FEET (the posed build), LIFT
                        (the STANCE runs), JITTER (the worst ratio), LAND (each kind's worst) — and the wrote
                        lines: the lines two runs are compared on. Refusals print as without it
  --camera <file>       write the sequence's camera track (rig-pose-camera/1: continuous figure scale s,
                        raw standing height ratio, pan tx/ty, and composite videoS) as a sidecar JSON file
                        without changing motion.json (rig-c/pose#161)

  It writes nothing until rigc's gate is green with the animation in, every mapped bone lands on
  the angle the pose asks for (posed by rig-c's own poser), and no hinge bends the wrong way.
  \`rigc render --folds\` is a reading: the run lists every mesh that folds, and still writes.
  With "alternates" in the map, it keys attachment switches beside the bone keys (SWITCH lines)
  and lists every fold no switch covers (UNCOVERED lines). A chain's "range" clamps a rotate key
  outside the spans of a set depicting it (RANGE lines); inside one, a bone with a "drawn" angle
  turned past its range is listed (ART-RANGE). A line across the body (hips, shoulders, eyes)
  under 0.5 of its median picture length, or reversed, for ≥ 0.15 s is listed (TURN).
`;
