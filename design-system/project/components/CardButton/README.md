# CardButton

A block of content that is one button: clicking anywhere on it opens the
thing it describes: each family under Parents and Families on a person's
page, each name in the Identify people panel, a person or family card in an
article.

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

Not for a list where one option is picked (citation templates, a story's
slides): there the same blue marks the selected one, so options that aren't
selected stay plain.

Use it when several names or lines lead to one place. When each name leads
somewhere of its own, use a list of links instead (see DetailPanel).

Static rendition of `CardButton` (`app/src/components/CardButton.tsx`) as
`FamilyCard` uses it (`related/sections/shared.tsx`). The app shows a Gramps
icon before each name; the preview leaves them out.
