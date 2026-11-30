# ADR 0062 — Names in the menu, a live timeline and section plane grips

Status: accepted

## Context

The memo's improvements listed four things that made the app slower to use than
it should be. The picture carries no labels, so the context menu of an object
never said which object it was about, and a rename was only a double click in
the tree. A quick gesture created its operation in the live document, so the
sketch it consumed stayed on screen after the operation closed. The timeline
carets were shut while an operation was edited, which is exactly when the user
wants to look at another place in the history. And sections could only be
configured by numbers in a panel: choosing a plane took four buttons, a face
could not be dropped once picked, and a plane could not be turned at all.

## Decisions

| Area                    | Decision                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The first item          | The menu opens with what a double click does: the operation behind the geometry, under its own name and nothing else. Both ways into the operation are then one gesture apart.                                                                                                                                                                                                                 |
| The name in the menu    | The object's name is a row of its own, and the pencil at its right renames it. The menu is the only place in the picture that can say which object it is about.                                                                                                                                                                                                                                |
| Rename from the 3D view | The pencil opens the left dock and puts the tree's own field in the row, so there is one rename in the app, not a second dialog. The field lives in the UI store, not in the tree. The pencil is an ordinary icon button, a square the height of the row it rides in; only an action that destroys something is red, and a menu row now says so itself.                                        |
| An edge or a vertex     | A right click that lands on an edge or a vertex of a solid is about the same body as the face beside it, and the menu opens on the body. A thread is thousands of faces a pixel wide, so nearly every click on one is an edge, and the menu used to open on none of them.                                                                                                                      |
| A fresh operation       | The live document is committed with the feature it has just added marked as fresh, the same mark a toolbar-created operation gets. The sketch an extrude consumes then hides when the operation closes, quick or not.                                                                                                                                                                          |
| The caret while editing | Only the sketch editor shuts the carets: a sketch owns the cursor. While an operation is edited every caret stays live, the one in front of the operation included, so the cursor can be set in front of it. Taking one ends the edit through `setHistoryEnd`.                                                                                                                                 |
| The focus is the cursor | The settings of an operation belong to the focus, and the focus is the 3D standing in front of it: moving the cursor takes the operation out of the selection as well, so the inspector speaks about the model and not about an operation that is no longer there.                                                                                                                             |
| Section grips           | A visible plane of a world axis or of a face offers one arrow along its normal that slides the cut, and two rings around the plane's own tangents that tilt it. The rings ride outside the arrow so the pointer never has to pick between them.                                                                                                                                                |
| Grips and operations    | The grips are only drawn while no operation is selected: an operation being configured owns the handles of the view, and the two sets would stand in the same place and fight for the pointer.                                                                                                                                                                                                 |
| A face section          | Picking a face starts the cut a millimetre inside the material, so the section shows a cut rather than the face itself, and it drops a turn of the pose it had before.                                                                                                                                                                                                                         |
| Turning sections on     | Sections are configured in the inspector, so switching them on brings the right panel out the way a hover would. It steps back on the same pause when the pointer is elsewhere, the way a panel left alone goes.                                                                                                                                                                               |
| The grips toggle        | The section header carries a handles button, on by default. It is a session setting: switching sections off and on keeps it, while removing the last plane brings the grips back for the first one that follows.                                                                                                                                                                               |
| Writing the drag        | A drag writes the planes directly — a section is view state and is redrawn from clip planes without a kernel rebuild — and Escape puts back the planes the grab found.                                                                                                                                                                                                                         |
| The plane row, one line | The eye, a narrow plane dropdown (X, Y, Z or a face), the offset, the flip, the turn reset and the bin. The dropdown and the picker sit on the same backing as the offset, without a frame of their own, and the offset takes the room the dropdown gave up. In face mode the picker takes that room, says "face" in a word, and carries a cross from the start; the cross returns to plane X. |
| The turn                | A plane remembers its axis or face pose and an optional turn in degrees on top of it, so the dropdown keeps naming the pose the user chose. The reset icon sits left of the bin, in the accent colour, while a turn is on.                                                                                                                                                                     |
| The eye                 | It looks like the tree's: a plain eye while the plane cuts, a crossed one while it does not. A hidden plane disables the dropdown, the picker, the offset and the flip; only the eye and the bin stay live.                                                                                                                                                                                    |

## Consequences

- The model is named where the user right-clicks it, and a rename no longer
  needs the tree to be found first.
- The menu opens on anything the pointer can be trusted to be on: a threaded
  body included, whose surface is edges more than it is faces.
- A sketch used up by a quick extrude hides exactly like one used up by the
  extrude tool.
- Looking through the history while an operation is open is one click, and the
  operation is left cleanly on the way.
- A section can be aimed by hand: slid along its normal and tilted, with the
  panel still holding the exact numbers and one way back to the untouched pose.
  Its grips step aside whenever an operation is being configured.
- A face section opens on a cut instead of on the face, and turning sections on
  shows the inspector they live in without pinning it there.
- The model, not the history, is what the inspector talks about once the cursor
  moved away from the operation that was open.
- The turn is stored in the project file as an optional field, so documents
  written before it parse as planes without a turn.
