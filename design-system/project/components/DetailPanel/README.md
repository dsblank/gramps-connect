# DetailPanel

The pane beside a list that shows the selected record: its name, what you
can do with it, and everything linked to it, one section per kind.

- **Header:** the record's one-line summary as an h4 (a person's name with
  a ♂/♀ sign), a bookmark star, and a lock when the record is private. A
  person's first photo appears to the left when there is one.
- **Actions** as small default buttons in a row: Edit, Discuss, History,
  Merge, Delete. Only the ones the person's role allows are shown.
- **Sections** (Events, Tags, Media, Parents, Families, Notes, Citations,
  ...) in a fixed order per record type, each a bold `text-md` label with
  its rows indented `gc-spacing-md` below. Empty sections are left out.
- **Parents and Families** on a person: each family is one CardButton that
  opens the family, with its people as plain text.
- **Other rows** are links in `gc-link` that open that record, preceded by its
  Gramps type icon. Event rows read "Birth: 1809-02-12". The row for the
  record already on screen is bold text, not a link.

Static rendition of `RelatedPanel` (`app/src/components/RelatedPanel.tsx`
and `related/sections/`). The app shows a Gramps icon before each row;
the preview leaves them out. The tag colors here are examples of colors a
person picked.
