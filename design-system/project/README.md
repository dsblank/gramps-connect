# Gramps Connect

Gramps Connect is a web app for working on a family tree together. It is a
browser front end for the free genealogy program Gramps, talking to a Gramps
Web API server. Its look is quiet and practical: white or dark-gray pages,
one blue for everything you can act on, and color saved for data (charts,
maps, tags).

**Where this comes from.** Every value here is generated from
`app/src/design/tokens.ts` in the
[gramps-connect repository](https://github.com/dsblank/gramps-connect). The
same values reach the app (through its Mantine theme), the blog and landing
page (through `app/src/design/tokens.css`), and this system (through
`tokens.json`), under the same `--gc-*` names. To change a value, change
`tokens.ts` and run `npm run build:tokens` in `app/`; an edit made only here
is overwritten at the next update.

## Who it's for

Gramps Connect has two audiences, and every screen should work for both.

- **Gramps users** know the desktop program: its layout, its words (events,
  citations, references, Gramps IDs) and its data model. The full editors and
  lists keep that, so the app feels familiar.
- **Family members** on a shared tree may never have used Gramps. Where a
  task is something a relative would do — add a photo, share a memory,
  correct a date, tag a face — design that path in plain words around what
  they are trying to do.

People who shouldn't edit the tree directly *suggest* a change, and an
editor accepts, edits or rejects it. Prefer designs that keep this
possible.

## Words

- **Plain words, no jargon**, in the app and in help text. Say "the people in
  this photo", not "media references".
- **Gramps' own names for Gramps things** in the editors and lists: Person,
  Family, Event, Place, Source, Citation, Repository, Media, Note, Gramps ID.
- **"Gramps Web API server"** for the server. *Gramps Web* is a different
  product.
- **Say exactly what will happen.** A confirmation names counts and names
  ("Delete 3 people: Abraham Lincoln, Mary Todd, Robert Todd Lincoln"), never
  just "Are you sure?".
- **Sentence case** for buttons, titles and menu items ("Move to folder…",
  "Add a person's story"), keeping capitals only for the names of Gramps
  things ("New Gramplet", "New Filter").
- **No version numbers in prose** that outlives a release; link to the latest
  release instead.

## Every change can be taken back

A shared tree is only safe if mistakes can be undone. After anything that
deletes, merges or changes many records, show a short notice with an
**Undo** link (see *UndoNotice*) rather than a "This cannot be undone"
warning. When undoing truly isn't possible, the confirmation says exactly
what will be lost, and large irreversible actions ask for more than one
click.

## Color

Color has two jobs, kept apart:

1. **The interface**: mostly neutral, with one blue.
   - `gc-surface` is the page, `gc-surface-alt` sets things apart (table
     headers, code, a card on the page), `gc-border` draws hairlines.
   - `gc-text` for text; `gc-text-muted` for dates, captions and hints. Both
     clear 4.5:1 on both surfaces in both modes, so muted text is fine at
     body size.
   - `gc-accent` fills buttons and the active nav item, with `gc-on-accent`
     text. `gc-link` is for links on the page. `gc-selection` is the
     highlighted row in a list.
   - `gc-accent-tint` is the pale blue behind light buttons and behind a
     card that is itself a button (see *CardButton*). It means "you can
     click this", so don't use it to decorate.
   - `gc-danger` is for Delete buttons and errors, never decoration. White
     text on it clears 4.5:1.
   - Filled colors pick black or white text by lightness (white on blue and
     red, black on yellow), the same rule as tags.
   - Don't use the brand steps (`gc-brand-0` to `gc-brand-9`) directly in UI
     when a role token fits; they are for tints, the logo and charts.
2. **Data**: the eight chart colors `gc-series-1` to `gc-series-8`, taken in
   order from slot 1. The first three stay distinct with every pair on
   screen; past three, use them only side by side (bars, stacks, lines), or
   fold the rest into "Other". Numbers use the one-hue ramp
   `gc-sequential-1` to `-3`. People and places with nothing to show are
   `gc-no-data`.
   - Gender accents (`gc-gender-female`, `gc-gender-male`) and event colors
     (`gc-event-birth`, `-death`, `-marriage`) are fixed slots of that
     palette, so a birth is the same blue everywhere.
   - Never use the accent blue for a chart mark: it isn't checked against
     the other marks.

**Light and dark.** Every color token has a light and a dark value; the app
follows the computer's setting unless the person picks one. Dark mode keeps
the same accent blue (step 6) because the darker step Mantine would use
disappears against the dark page.

**A person's own colors.** Tags carry colors people pick in Gramps. Show
them as given (a dot or a chip), with text in black or white, whichever
reads better on that color.

## Type

One family for everything, headings included: the system's own UI font
(`system-ui`), so the app looks native on every computer. Most interface text is **text-sm** (14px); stories and
notes use **text-md** (16px). Headings h1 to h6 follow Mantine's scale at
weight 700. Code, GOQL queries and Gramplet source use the monospace stack.

## Spacing and shape

Spacing steps `gc-spacing-xs` (10px) to `gc-spacing-xl` (32px). Corners are
small: `gc-radius-sm` (4px) is the default for buttons, inputs, cards and
menus; larger radii are for pills and photos. Lists are dense — 28px rows —
because genealogists scan long lists; don't pad them out.

## Iconography

The logo (see *Logos*) is a pedigree chart cut to three boxes: one person,
a bracket, the generation before. In the app, record types (Person, Family,
Event, ...) use the Gramps desktop program's own icons so Gramps users
recognize them; general actions use simple line icons. An icon that does
something has a tooltip and an accessible name.

## Not included yet

- **Components are static renditions.** The app's components are React and
  Mantine; the previews here are plain HTML drawn with these tokens, to show
  how a component looks, not to be imported.
- **Mantine's other color scales** (grays, reds, ...) that the app uses
  directly are not listed as tokens.
- **The Evidence Board's corkboard look** and the fan chart's named palettes
  are deliberately their own and not part of this system.
