# ADR 0061 — Sketch, menu and view details from the memo

Status: accepted

## Context

A pass over the interaction details left in the memo found six things that read
wrong in use: a face had no way into a sketch of its own, a curve needed three
clicks to get the dimension that describes it, an action sat in the middle of a
panel heading, the extrude methods wore icons that did not say what they do, a
panel renamed from its menu stayed open after the input was gone, and a turn of
the view begun on a section cap pivoted on the wall behind it.

## Decisions

| Area                    | Decision                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sketch on a face        | The right click on a body reports the face under the pointer, not just the body. A **selected planar face** gets a menu of its own with "Create sketch on face"; anything else keeps the object menu.                                                                          |
| The plane               | The plane is read from the face (`sketchPlaneFromFace`), the same way the sketch tool reads the selected face, so both doors place the sketch identically. A placed sketch opens at once and is as fresh as a datum one.                                                       |
| Double click a curve    | With the select tool a double click on one entity adds its own dimension and opens its value for typing: a line gets its length, a circle or an arc its radius, an elliptical arc its angle, a point a fix. Nothing is added when it is already there.                         |
| What it leaves alone    | Projected geometry and the origin are not the user's to constrain, and shapes without a dimension (an ellipse, a Bézier) keep the catalog for everything they can take.                                                                                                        |
| Panel heading           | The heading takes the room the actions leave, so every action sits at the far edge of the header instead of the last one landing in the middle.                                                                                                                                |
| Extrude methods         | Blind is `arrows-up-from-line`, symmetric `arrow-up-down`, revolve `rotate-cw`, to body `search`.                                                                                                                                                                              |
| A panel whose form ends | The pointer's departure is not the only way a panel is given back: when the focus leaves the panel and the pointer is not on it, the same pause runs. A rename opened from the menu is worked with the cursor in the scene, and its end used to leave the panel open for good. |
| A turn on a section     | The pivot of an orbit is the visible surface under the pointer. A section cap is that surface where the ray crosses it, so the cap wins over the material the cut hides behind it.                                                                                             |

## Consequences

- A face is one right click away from a sketch, without the sketch tool and its
  face picker.
- A dimension is one double click away from being typed, and a second double
  click adds nothing.
- The panel is not left hovering after a rename that was worked from the menu;
  it goes away with the same delay a departure gives it.
- Turning the view while pointing at a cut turns it around the cut, which is
  where the pointer is, so the model does not swing around a point behind it.
- The quick dimension list is `QUICK_CONSTRAINTS` in
  `apps/web/src/sketch/constraintModel.ts`; a new entity type gets its dimension
  by one entry there.
