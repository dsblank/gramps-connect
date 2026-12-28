# CardButton

A block of content that is one button: clicking anywhere on it opens the
thing it describes. On a person's page, each family under Parents and
Families is one.

- `gc-accent-tint` background, `gc-accent-tint-hover` under the pointer,
  corners `gc-radius-sm`, no outline and no arrow. The blue says "click me",
  as it does on the light buttons (see Button).
- Its text is plain `gc-text`, never `gc-link`: a blue name would promise to
  open that person, but the click opens the family.
- As wide as its content, not the whole pane.
- Nothing clickable inside it. Its own actions (−, "Add a mother") sit
  beside it.
- When it stands for the record already on screen, it is not a button: a
  `gc-border` outline, no tint, and a bold label.

Use it when several names or lines lead to one place. When each name leads
somewhere of its own, use a list of links instead (see DetailPanel).

Static rendition of `FamilyCard`
(`app/src/components/related/sections/shared.tsx`). The app shows a Gramps
icon before each name; the preview leaves them out.
