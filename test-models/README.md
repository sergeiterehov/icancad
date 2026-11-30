# Thread test models

Open `threads.icad` in the app and step through the models.

- **Bolt cut** — external cut on Ø10, M10×1.5, full length.
- **Bolt cut · offset −1 mm** — the thread starts before the face.
- **Bolt add** — external rib grown from Ø8.16 to Ø10.
- **Bolt inverted** — the thread starts from the other end.
- **Bolt left hand** — the same profile wound the other way.
- **Nut cut** — internal groove in a Ø8.5 hole; the groove root reaches about Ø10.1 because the profile is anchored to the picked surface.
- **Nut add** — internal rib grown from a Ø10 hole to the Ø8.16 root.

Check:

1. one solid per body;
2. no hanging pieces or thin films at the rims;
3. the thread starts cleanly at a face or chamfer with the negative offset;
4. the bolt and nut pairs have opposite material where they meet.
