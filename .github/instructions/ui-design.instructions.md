---
description: Visual rhythm, spacing and alignment rules for the app shell and panels, derived from Figma's inspector.
applyTo: 'apps/web/src/**'
---

# Interface rhythm (Figma-derived)

Figma's inspector is the reference for how our side panels should feel: a generous amount of air, one left edge, and a steady vertical rhythm. Apply these rules when adding or restyling panels, forms, lists and toolbars.

## Principles

1. **One left edge.** Tabs, section headers, field labels and list rows all start on the same vertical line. The right panel content is inset **14px**; the left tree rows are inset **10px**. Do not give a tab or a header its own extra inset — the active pill may start a few pixels earlier, but its text must line up with the labels below.
2. **Air before separators.** Increase the vertical gap first; add a dividing rule only when the extra space is not enough. Prefer whitespace over borders.
3. **Rhythm on a 4px scale.** Use 6px for label→control, 8px for icon→text and header→content, 12px between fields, 16px before a section divider, 20–24px between independent groups.
4. **Hierarchy by type, not by boxes.** `--text` for section titles, `--text-dim` for values, `--text-faint` for labels and hints. Borders stay quiet; the accent appears on hover and focus.
5. **Muted, sentence-case headings.** Section titles: 11px, weight 600, normal case, no letter-spacing theatre.
6. **One control height.** Inputs, selects, pickers, dimension fields and buttons are **30px** tall with a 6px radius and 9px horizontal padding. A row of mixed controls must share the same baseline and height.
7. **Labels sit above controls** at 11px/400 in `--text-faint`, with a 6px gap to the control.
8. **Rows breathe.** Tree and list rows are 32px tall with 8px gaps between icon and text, and 10px horizontal inset.

## Concrete tokens used in `styles.css`

| Element              | Value / rule                                             |
| -------------------- | -------------------------------------------------------- |
| Right panel inset    | 14px                                                     |
| Left tree inset      | 10px                                                     |
| Dock tabs padding    | `12px 8px 6px`, tab padding `0 6px` (text lands at 14px) |
| Section padding      | `12px 14px 6px`; `16px` bottom before a divider          |
| Field gap / margin   | `6px` label→control, `12px` between fields               |
| Control height       | 30px                                                     |
| Panel header height  | 38px                                                     |
| List/tree row height | 32px                                                     |

## Do / don't

- **Do** align the tab label with the field labels below it. **Don't** centre tabs or give the first tab extra padding.
- **Do** give a new block 12px of top padding and 8px under its heading. **Don't** stack compact 4px rows.
- **Do** reuse the 30px control height. **Don't** mix 26px and 28px controls in one form.
- **Do** keep the dock resize grip on the panel's **inner** edge (computed from the dock width). **Don't** anchor it to the screen edge: `.dock` is a zero-width anchor.

## Dock resizing

The grip (`.dock-resize`) is positioned from the dock width, not from the anchor edge. It only exists above the narrow breakpoint (700px) and only while the panel is open. Keep it at the inner edge and above the panel surface in z-order.
