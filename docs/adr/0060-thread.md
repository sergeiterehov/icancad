# ADR 0060 — Thread operation

Status: accepted

## Context

The memo asks for a thread tool: pick one or more cylindrical faces, cut or add
the thread, choose a standard or a custom profile, set the length and a start
offset that may run past the face, and invert the direction. The first naive
kernel attempts were too slow: a ten-turn thread took several seconds, because
OCCT's boolean over a helical tool dominates the rebuild.

Two more facts shaped the design. A picked cylindrical face may be a boss or a
hole, and the thread is made by removing a groove from a boss but by growing a
rib from a root-diameter shaft; both are the same profile against opposite
material. And a profile measured in the axial plane is the one a machinist reads,
while a pipe sweep with a Frenet frame twists the section over several turns.

## Decisions

| Area          | Decision                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selection     | Thread runs on full cylindrical faces of solid bodies. The exact cylinder (axis, radius, axial range, external/internal) is added to the tessellation as `faceCylinders`, so the tool rail, the inspector and the handles read it without another kernel query. Partial faces are rejected with `THREAD_NOT_CYLINDRICAL`.                                                                                 |
| Material side | The face normal decides whether material is inside or outside. `cut` removes a helical groove into the material; `add` grows a helical rib out of it. **The default is always cut** — growing a thread is a choice the user turns on, not the mode a picked side imposes.                                                                                                                                       |
| Profile       | A parametric profile: pitch, included angle, radial height, crest flat, root rounding and clearance. The groove bottom follows from `p = c + 2h·tan(α/2) + r`. ISO metric sizes are presets of these fields, read-only in the inspector; a custom profile edits them.                                                                                                                                    |
| Standards     | ISO metric (coarse and common fine pitches) and custom profiles are in the first version. UNC/UNF, Whitworth and trapezoidal threads fit the same parametric profile later; NPT/BSPT need a cone and stay out of scope.                                                                                                                                                                                   |
| Size          | A preset is the size, not a suggestion: the thread is M8 whatever face it lands on. A cut turns a fatter shaft down to the crest (or bores a hole out to the root) over the thread span before cutting; an add builds a thinner shaft up to the root first. Both are a plain cylinder ring, done as a **pass of its own** before the groove — in one boolean the ring and the helical tool intersect each other on the crest and the intersector stalls. Stock that cannot carry the size (an M10 cut into a Ø6 shaft) keeps the face and says so in the inspector. The custom fields are hidden while a preset owns the profile. |
| Placement     | `length` is measured along the axis and a zero length — which the field draws as an empty field with the placeholder «на всю грань» — means the whole remaining face, so an empty length, a zero and the absent switch all say the same thing; `through` uses the rest of the face, and `offset` is signed: a negative offset starts the thread before the face or chamfer. `second` is the other direction: the first section sits exactly at the start of the picked cylinder and the second walks the same groove the other way, which is how a chamfer at the base is threaded without working out an offset by hand; it is 0 by default, and `offset` stays as the finer placement of the start. `inverted` starts from the other end and flips both the axial and angular directions, so the hand is preserved. A separate hand switch sets right or left. The tool runs past the face only where the thread reaches the end of it, by `max(pitch, 2·height)`, so the groove opens out through a chamfer instead of stopping on a skin. How far it may run is not free: the intersector fails silently at some run-offs and not others — on one M10 nut 0, 1.5, 3 and 4.5 mm cut cleanly while 0.1, 0.75, 1.62 and 2.25 mm cut nothing, and a chamfered shaft wants 0.75 rather than 1.5 — so the run-off is tried in a short list and the first body that passes the checks wins. `planThreadSpan` in the renderer derives the same span, so the preview and the cut start and stop together. |
| Tool          | The profile is swept along the helix with `BRepOffsetAPI_MakePipeShell`, one fit of the spine per turn joined into one wire, so a whole thread is a **single** pipe with a cap only at its two ends. A single fit over many turns drifts and a butt-jointed per-turn tool leaves a flat cap at every joint that the cut keeps as a wall across the groove; the per-turn wire and the per-turn compound are kept only as fallbacks. No vertex of the profile may rest on the surface being threaded: such a corner is a tangential contact that OCCT cannot classify, and the cut then silently removes nothing. The flanks are run on past the surface by `pitch/1000` (0.0015 mm at 1.5 mm pitch), which keeps the included angle exact because the flanks are extended, not the profile widened. A tool that reaches past the ends of the face by more than the intended run-off is trimmed back, or a negative offset (a thread starting before the face) also cuts nothing. The trim is widened by the run-off and by the lead the second direction asks for, so the walk past the start is not trimmed away. A cut the nominal size leaves alone sits at the **face** radius: a tool placed at the nominal radius floats in the bore it would fit and removes nothing. |
| Boolean       | One list boolean per body (`BRepAlgoAPI_Cut_1`/`Fuse_1`), all face tools at once. Faces the operation does not touch keep their owners through `facesFromBase`; new faces belong to the thread. A helical cut never reports its own failure — a tool that grazes the surface returns the body it started from, sometimes with holes — so every result is checked: the shell has to close and the body has to have exchanged the volume of the tool (0.3–1.1 of it). The geometric B-rep check is deliberately left out; a swept helical face trips it on parameter agreement even when the body it leaves is exact. A failed attempt must not be retried on the argument it just had: `BRepAlgoAPI_Cut` splits its argument in place and `SetNonDestructive` is not bound in this wasm build, so the body it works on changes underneath it (a retry list drove one body from 3432.55 to 3415.19 mm³ while every attempt was rejected) and each attempt runs on its own `BRepBuilderAPI_Copy_2(shape, true, true)`. |
| Delta         | While the operation is edited the kernel is not called at all: the renderer sweeps the tool section into a mesh (`threadMesh.ts`) and draws it over the untouched body, plus a plain tube when a nominal size turns the body down or builds it up. The angle of a station is worked out once and scaled per section point, so a whole preview costs about 0.5 ms and the update is one frame. The exact body is built only when the operation is committed. Two things keep the ghost honest. It starts where the kernel's tool starts, run-off included: that lead also sets the phase of the helix, so a preview that began at the offset drew its turns a fraction of a turn away from the groove. And it is clipped (`clipMeshToSlab`) to the body's own extent along the axis, because the run-off past an end of the face removes nothing there — drawn whole it was a red band hanging in the air past the end of the part. |
| Data          | `ThreadFeature` stores the picked `BodyFaceRef`s, the mode, the hand, the profile and the placement. Schema 10 adds the type; version 8 and 9 projects keep loading.                                                                                                                                                                                                                                      |
| UI            | A screw button in the tool rail and a self-contained `ThreadSection` inspector: direction (right/left), material side (cut/add, with the icons extrusion uses), then one «Профиль» block — the size list whose custom entry is «Настроить», with the numbers the preset stands for behind a question mark (a popover, not a block of read-only rows), and, while the profile is custom, the editable fields as two rows (pitch and angle, then height, crest flat and clearance). A length row holds the first direction, the second direction and the inversion toggle; «Смещение начала» has a section of its own, so the two lines read as two settings. Lengths read to a hundredth of a millimetre. Along the axis the two directions are solid arrows in both senses from the real start, and the start itself is a ball you drag — the distance it travels is the offset. Three dashed rings are drawn on the surface of the cylinder: one at the end of the face the thread starts from (the zero of the offset), and one at each end of the cut, offset by half the groove mouth, because that is where the material is really touched and not necessarily where the sweep nominally begins. Picked faces are listed as «Грань N» in the colour of their body; the same colouring reaches the other pickers. Picking cylindrical faces closes the other pickers, like shell and edge treatment. |
| Test models   | `test-models/threads.icad` holds seven named models: bolt cut, bolt cut with a negative offset, bolt add, bolt inverted, bolt left-hand, nut cut and nut add. Kernel tests cover the same cases plus an internal add, two faces on one body, a chamfered rim and a mating check.                                                                                                                          |

## Performance

Measured with the Node OCCT build, Ø10 × 30 mm, M8×1.25 (24 turns):

| Path | Time | Faces |
| --- | --- | --- |
| preview (mesh in the renderer) | < 10 ms | — |
| surface build (full-length, plain cylinder) | **1.6 s** | 6 |
| boolean, 5 turns (Ø10, M8×1.25 profile) | **2.9 s** | 16 |
| boolean, 7.5 turns (Ø8, M10×1.5 profile) | **2.4 s** | 16 |
| boolean, two faces on one body | 5.0 s | ~30 |
| boolean, 24 turns (before the profile clearance) | ~16 s | ~150 |

The surface build is `threadScrewSolid`: four ruled strips between helices (the flanks, the
root and the crest land), copied per radius, trimmed by the two end planes, capped with faces
made from the trim curves and sewn into a solid. No helical face is ever intersected with the
cylinder, which is where the boolean spends all of its time.

The boolean is linear in turns at ~0.5 s per turn and does not respond to any knob the build
exposes (`SetFuzzyValue`, `SetNonDestructive`, `SetToFillHistory`, `SetCheckInverted`,
`SetRunParallel`, inflated face tolerances, `SetGlue`), nor to the number of tool faces. Cutting
a plain cylinder with a coaxial cylinder, a box or a torus takes 20–160 ms, so the cost is the
helical surface against the cylinder: OCCT falls back to the implicit/parametric intersector for
every BSpline-to-quadric pair.

## Consequences

- The default mode is cut everywhere; add is a switch. A preset owns its size: the body is turned down or built up to it first, as a separate boolean, and stock that cannot carry the size keeps the face and says so.
- The preview and the commit share one span calculation (`planThreadSpan`), so the delta starts and stops where the groove does, and a nominal size draws its turned-down tube as well.
- The tool is correct for external/internal cut and add, offsets in both directions, inversion, left hand, two faces on one body and a chamfered rim. The kernel tests assert one solid, a valid B-rep, a radial range that reaches the thread depth, and a full hole after a boolean.
- Root rounding is stored but not yet used by the geometry; the next profile step is to replace the sharp root corners with arcs.
- Only ISO metric presets are exposed; the parametric profile already carries UNC/Tr.
- Multiple bodies in one operation are not in this version; multiple faces of one body are.
- The surface build covers only a full-length external thread on a body that is exactly that cylinder; a partial thread, an internal thread and any other body still take the boolean, and so still cost about half a second per turn.
- The groove has no wall at a turn joint and no hole: a single sweep over the whole helix caps only at its ends, and the profile clearance keeps the intersector off a tangential contact. The cut now leaves 16 faces where the per-turn tool left 57, eight of them flat membranes across the groove.
- A standard size is brought to the body as a ring of its own: a radial difference under a tenth of the thread height is skipped, because boring a hole out by 0.06 mm is not a turning job and the extra boolean is where the intersector gives up.
- The preview is the tool, clipped to the material: two arrows for the two directions, rings for the start and the ends, a ball for the start, and the groove the boolean cuts — the same span, the same lead and the same surface, so a drag never shows a thread the commit will not make.
- A span the user asks for stays on the ghost even when it leaves the body — a thread put past the end of the part is worth seeing — while the tool the kernel cuts with is trimmed to the face plus its run-off, because the volume outside the material is one the intersector refuses. The preview samples its stations on the swept length, run-off included, so a long second direction stays a coil.
- The second direction is cut in the same boolean as the rest of the thread, with no pass of its own, so it is either right or the operation fails as a whole; there is no half-built thread and no flag saying one end was dropped.
- A cut of a nominal size that needs no ring is placed at the face radius, not at the nominal one, or the tool floats inside the bore it was about to fit and removes nothing.
- Every boolean attempt starts from a fresh copy of the body: the argument is mutated in place, so retrying on it silently subtracts from a destroyed body.
- The profile clearance is a geometric rule, not a fudge: a tool vertex lying on the surface it works on is an unclassifiable contact for any boundary-representation boolean, and OCC returns the untouched body instead of an error.
