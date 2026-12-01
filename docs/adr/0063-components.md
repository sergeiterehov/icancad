# ADR 0063 — Components: a parameterised model and its instances

Status: accepted

## Context

A project could hold several models (ADR 0025), and an array could repeat bodies or the
material of operations (ADR 0029), but there was no way to say "this part is one design, and
the model is many copies of it". Each copy had to be rebuilt by hand, and there was no place
for the inputs a copy may differ in. The memo calls the next level of aggregation a
**component**: a super-object that is a model plus a form, where every instance is one
operation of a consuming model that replays the component's operations.

Two questions shaped the design. What does an instance insert — only material, or every
object? And how does an author say which of those objects leave the component?

## Decisions

| Area                 | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data                 | A component is a `Model` with `type: 'component'` and two extra fields: `parameters` and `presets`. Keeping one shape means the whole editor, the history, the body list and the metadata work unchanged; the `SuperObject` schema still discriminates by `type`, so an assembly can join later.                                                                                                                                                                                                                                                                                                                                                                |
| Parameters           | `ComponentParameter { id, name, title, type, default }`. `name` is the Python identifier formulas read, `title` is what the UI shows, `type` is `number` or `string`, and `default` is an expression (number) or text (string). A parameter is declared before the variables, so a variable may read it. Names are unique inside the component and must not shadow a project or component variable.                                                                                                                                                                                                                                                             |
| Presets              | `ComponentPreset { id, name, values }` stores parameter overrides for previewing a variant of the component while editing it. The chosen preset is view state in `uiStore`: it is not saved and not an undo step. Instances never read presets.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Instance             | `ComponentInstanceFeature { type: 'component', componentId, parameters?, transform }`. An absent parameter value means the component's default. A number parameter may be a formula; it resolves in the scope of the model that holds the instance, like any other operation parameter.                                                                                                                                                                                                                                                                                                                                                                         |
| Publication          | There is no publication step. **What is not hidden is published**: the instances insert the objects that exist after all of the component's operations and are visible. Hiding an object in the component editor is the one deliberate way to keep it inside. The timeline cursor does not change what the component offers.                                                                                                                                                                                                                                                                                                                                    |
| What is inserted     | Solid bodies become bodies of the model (`<instance>:part-<body>`), imported meshes become mesh objects of the same scope, and visible sketches become **sketch objects** — geometry, not operations. A sketch object is drawn, picked, measured and usable as a projection source, but it has no editor and no profile for an extrude in this version.                                                                                                                                                                                                                                                                                                         |
| Identity             | Every inserted object id is the instance id and the object id inside the component. Bodies are copied with `transform-shape`, whose `nameScope` puts the persistent face and edge names of the copy into the instance's scope, so a face of one instance never resolves to a face of another.                                                                                                                                                                                                                                                                                                                                                                   |
| Build                | A variant of a component is built by the same `evaluateFeature` pipeline, in a `RebuildState` of its own; nested instances recurse. The result of a variant is cached and every instance copies from it, so N instances of one component build the component once.                                                                                                                                                                                                                                                                                                                                                                                              |
| Formulas             | The scope of a component: project variables, then its parameters (project scope, so variables read them), then its own variables (model scope), then its operations. An instance's overrides are resolved by the consuming model first; the resolved values become the variant key `componentId + values`. Variants of nested components are resolved the same way, breadth-first over the resolved features.                                                                                                                                                                                                                                                   |
| Cache                | A variant is keyed by its component and values, and the fingerprint of the component (its JSON without folders) guards it. The fingerprint is part of the rebuild input key, and a changed fingerprint clears the rebuild snapshots of every model: a component is not an operation of the model that uses it, so no feature object would otherwise report the edit.                                                                                                                                                                                                                                                                                            |
| Commands             | `component/convert-model` turns a model into a component in place and leaves an instance of it in a new model, which becomes active. Adding, replacing and removing parameters and presets are project commands. `model/remove` refuses a component an instance uses (`COMPONENT_IN_USE`) and refuses to leave a project without a model (`LAST_MODEL`).                                                                                                                                                                                                                                                                                                        |
| Project-level checks | A component reference must exist (`UNKNOWN_COMPONENT`), the component graph must be acyclic (`COMPONENT_CYCLE`), an instance may only set parameters the component declares (`UNKNOWN_PARAMETER`), and parameter names must be valid and free (`COMPONENT_PARAMETER_CONFLICT`). A project that already carries an issue stays editable; only a new one is refused.                                                                                                                                                                                                                                                                                              |
| UI                   | The super-object switcher offers "Model" and "Component", converts a model through its row menu, and edits a component in the same workspace. The primitives menu lists the project's components behind a separator and a "Components" heading; an instance is placed at the origin and opens its settings. The instance panel carries its parameter overrides and its transform. The right panel is a row of settings tabs, named after the kind of thing they configure rather than after the object: the picked subject ("Body", "Sketch", "Mesh", "Operation"), the super-object ("Model", "Component") and "Project", with the sections behind a symbol at the right edge. The parameters of a component are a table and its presets a section of the super-object tab, not popovers. |
| Schema               | `PROJECT_SCHEMA_VERSION` becomes 12. A parameter carries its `unit` — `mm`, `deg`, or `none` for a bare number — and a document written before units existed reads its number parameters as millimetres and its text parameters as unitless. A version 11 document reads as version 12 unchanged; a version 10 document reads as version 11 unchanged. A component is the only kind that carries a form, so a plain model never stores an empty one. |
## Consequences

- Converting a model keeps its operations and object ids, so a part becomes a component
  without a rebuild, and the instance the conversion leaves behind shows the same geometry.
- Hiding an object is a metadata edit, so it costs no kernel work of its own; the instance
  that loses it rebuilds because the component fingerprint is part of the build input.
- N instances of one component cost one build of the component plus one copy per body, which
  is the same order as an array of bodies.
- A component may hold instances of other components, but never of itself; the cycle check
  keeps the recursion finite.
- Sketches are inserted as objects, not operations. That keeps one chip per instance in the
  timeline, but an inserted sketch cannot be extruded directly in this version: the extrude
  input is an operation of the model. Projecting from it, measuring it and selecting it work.
- The mesh of a component is copied from the tessellation the component already built, so a
  mesh instance costs no kernel call.
- A component's own timeline cursor is the author's place to work: rolling it back never
  changes what the instances insert.
- An instance is placed at the origin and moved, turned and scaled from its inspector in this
  version. On-screen handles are a later addition, like the size handles of a primitive.

## Amendments

- Publication started as an explicit list edited from a right-hand button in the operations
  strip. The step was removed in review: visibility already meant "does the user see it", and
  a second list of the same objects was a second answer to one question.
- A component made from a model is named after it with a prefix ("Component Model"), and the
  model that keeps the original name is the one the user goes on editing. The row menu is
  neutral for both kinds: "Rename" and "Delete".
- The parameter row is a type, a code (the formula identifier), a default with a required
  mark and a help button. The visible name and the description live behind that button, so
  the row stays short; a parameter without a code is being written and is not offered to
  instances until it has one. An empty default means zero for a number.
- Preview presets moved to a button of their own beside the parameters button, before the
  divider of the strip. A preset opens into the same values block an instance uses, so the
  way a value is typed is written once.
- Sections and their switches belong to a super-object: section planes already lived in the
  model's view, and the on/off, handle and sketch-plane switches now follow the edited
  super-object as well. A component keeps its own sections while a model is being built.
- A component cannot be inserted into itself or into a component that already holds it; the
  primitives menu drops such entries and the project check refuses the cycle anyway.
- A popover of the component editor follows the inspector, which is where the app's fields are
  already drawn: a small-capitals heading over a hairline, a label above every field, and one
  box per value (30px, filled, 6px radius) with its marks inside — the required star before the
  text, the type after it. Popovers carry no hints of their own; the examples in them are
  placeholders. This is the reference for every popover added later (recorded on review).
- Those fields are the app's controls, not a set of their own: `DraftField` (a value edited as
  a draft in the `.dimension-field` frame), `FieldMark` (a star, a type icon) and `FieldAction`
  (a button inside a frame) live in `Controls.tsx` beside `NumberField` and `ParamField`, and
  the popovers only compose them. A new screen adds a control there or reuses one; it does not
  draw its own field.
- The panel's way of drawing a control is the popover's way too: a filled surface without an
  outline, `--panel-3` while focused and no border on hover, the same 30px height, the same
  8px inset, rules across the whole card and a 12px radius. The "filled, not outlined" rule
  was written for the right panel and now covers `.kernel-popover` as well, so the same form
  does not look like two forms depending on where it opens.
- The presets menu lists the component itself first ("Default"), then the presets without a
  heading of their own, then "Add" — and the line above the presets goes away when there are
  none. Choosing "Default" still shows the parameters, filled in and disabled, so the untweaked
  component reads as a preset too.
- A component turns back into a model from the same row menu that makes a component out of a
  model, behind a confirmation; a component an instance uses cannot be turned back, because the
  instance would lose the form it reads.
- A variant of a component is built with the same operation ids as every other variant, so
  the kernel shapes of one variant would overwrite the shapes of another. A built variant is
  therefore copied into a scope of its own before it is cached, and each instance copies only
  from those shapes. Two instances with different parameter values build differently.
- The right panel shows the settings of one thing at a time, and its tabs are the surfaces that
  are available right now: the picked subject, the super-object, the project, and the sections.
  A tab is named after the kind of thing it configures, never after the object, so the row reads
  the same in every project and nothing on it is a title of what is selected. The subject tab
  exists while something is selected and opens by itself when the selection changes — but not
  while a face is being picked for a section plane, because that click is a value for the form
  on screen, not a change of subject. Sections are a fixture, switched on and off by a switch
  that closes their own header, so the switch never moves when the buttons beside it come and go.
- Both side docks resize by their inner edge and remember their width, and the settings row
  scrolls: the panel is the user's room, and a long name does not push the tabs out of it.
- The parameters of a component are a table with a header row — type and unit, code, default —
  and the presets are a section below it, so the form is read once and edited in place. A
  component without parameters has no presets to offer, so the presets section stays out.
- A list with nothing in it is its heading and the button that fills it: no "nothing here yet"
  line and no counter. The rows themselves say how many there are.
- A control that cannot be used says why in its tooltip — a component that would be inserted
  into itself, a model an instance uses, a sketch with no related geometry. A disabled control
  without a reason is a bug.
- An instance is placed by the same grips a transform operation offers — the three arrows, the
  ball that moves it in the view plane and the three rotation rings — without the scale grip: an
  instance is placed, not resized, because its size follows the component. The grips sit on the
  instance's own origin, the point its position fields measure, and turn with it. A drag writes
  the position and the turn through the same live preview a transform uses, so the meshes the
  instance published follow the pointer before the rebuild publishes them again.
