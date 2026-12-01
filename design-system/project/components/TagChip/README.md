# TagChip

A tag on a record, shown in the color the person gave it in Gramps.

- A filled pill in the tag's own color, its name in black or white,
  whichever reads better on that color (`readableTextOn()` in
  `app/src/components/related/color.ts`). A tag with no color is gray.
- Clicking the chip opens the tag and everything tagged with it. Editors
  get a small − on each chip to remove it, and an add control after the
  last one.
- Don't recolor tags to fit a palette: the color is the person's data, the
  same color they see in Gramps desktop.

Static rendition of the Tags section (`related/sections/TagsSection.tsx`,
Mantine Badge). The colors shown are examples.
