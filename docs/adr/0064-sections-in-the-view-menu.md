# ADR 0064 — Sections in the view menu, a sketch placed from a menu, and the panels around them

Status: accepted

## Context

The memo collected a pass over the interface rather than over the kernel: the panels were
tighter than the reference design, the sections had a panel of their own that repeated what a
view setting does, a sketch on a face began by selecting the face, and an empty sketch made
from a face stayed in the history. A component also cost a full rebuild of every model when
one of its operations changed, because nothing said which part of a history a component edit
could reach.

## Decisions

| Area | Decision |
| --- | --- |
| Sections live in the view | The sections are a setting of the view, so they moved into the menu of the navigation cube. There is no "Sections" tab and no on/off switch for the whole set: each plane carries its own visibility, and a hidden plane cuts nothing. |
| The list | One row per plane: a check that turns it on and off, its name, and the flip and the bin at the right. The row keeps the menu open, so a plane is switched back and forth in place. |
| Adding | "Add plane" is the last row of the menu, under a separator: the list is what the menu is usually opened for. A plane starts on the coordinate plane looking along Y and is then placed by its grips, so the datum pose is a starting point and not a subject of the form. |
| A plane without a face | `face: undefined` is a datum plane: its own origin and normal are the pose. `face: null` stays "waiting for a face" and cuts nothing. A datum plane is therefore active from the moment it is added. |
| Resting grips | A visible plane shows a dashed square drawn **in its own plane** with a dot in the middle, and nothing else. The grips — the arrow that slides the cut and the two rings that tilt it — appear when the pointer comes within 10 px of the dot and stay while it is inside the radius the rings reach (76 px). Stepping outside takes them away. |
| The square | 40 px across, dashes measured per side: a closed loop would measure its length from the first corner and the last side would end up out of step with the other three. |
| One control | The square, the dot, the arrow and the rings light up together: pointing at any of them lifts the whole set, and a grab keeps it on screen until the release. The square is the resting place of the same control, not a handle of its own. |
| The arrow | Half its old length, and it always points along the normal: the cut runs that way whether the offset is positive or negative, so the arrow marks the side rather than the sign of the number. The rings came in by 30%. |
| The grips' menu | A right click on a grip opens the plane's own row, the same row the list shows, without a trailing separator: the menu is the row, so deleting the plane closes the menu instead of leaving an empty panel. The hit test for a menu is strict — a grip, not the area a section keeps open for its grips. |
| A sketch from a menu | A right click on a body names the face under the pointer, so a planar face offers "Create sketch on face" and "Show/Add section" without the face being selected first. Hovering either row lights that face up, because the menu covers the place the pointer would otherwise aim at; closing the menu takes the light away. |
| A sketch a tool was waiting for | The plane a tool picks for the sketch it has just created is part of creating it: after the placement the sketch is marked fresh again, so leaving it without a curve takes it off the timeline, exactly like a datum sketch. |
| Hidden objects | A hidden object that is selected is drawn as a translucent reveal, for bodies and for sketches alike: the tree is the only place that can select what the picture cannot show. |
| The panels | More air, one inset for the controls' labels and the tabs (14 px), the tab strip and the field labels on one line, list rows highlighted from edge to edge rather than inside their padding, and both docks resized by their inner edge with a grip that is invisible until it is used. |
| Duplicating a super-object | A copy keeps every id inside itself and gets new ones outside, so a duplicated component has its own form and a duplicated model its own histories. |
| Usage | The tab of a super-object lists the super-objects that use it, one click away from the operation that does, and a control that cannot be used says why in its tooltip. |
| A component edit | The build input keeps the components' fingerprints apart, so editing a component invalidates the snapshots from the first instance of that component — and of the components that use it — instead of the whole history of every model. |
| The turn of a sketch | The sketch setting is named "Rotation" in the panel ("Вращение"): the axis fields below it take their own label, so the transform and instance panels keep the word they had. |

## Consequences

- A section is one row in the menu of the view and one resting grip in the picture; there is
  no second place where "all sections" is turned on or off.
- The grips of several planes do not clutter the view: only the plane under the pointer shows
  them, and they stay through a drag.
- A sketch on a face is two gestures from the pointer to the editor, and a sketch left empty
  leaves no trace of itself in the history.
- The panels read as one rhythm, and their width is the user's.
- Editing a component rebuilds from its first instance instead of from the beginning of the
  history; a component that uses the edited one moves with it.
