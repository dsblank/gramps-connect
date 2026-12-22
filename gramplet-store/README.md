# Gramplet Store catalog source

Source content for gramps-connect's Gramplet Store (see the plan discussed
in project memory `project_gramplet_store_plan.md`). This directory is
published as-is (static files, e.g. via GitHub Pages) and fetched by the
running app at runtime -- it ships independently of gramps-connect's own
releases, not bundled into the app build.

## Adding or editing a Gramplet

One folder per Gramplet, named by its `id` (the folder name and the
manifest's own `id` field must match):

```
gramplet-store/source/
  <slug>/
    manifest.json   # required
    gramplet.py         # required -- the Gramplet's Python source
    screenshot.png      # a picture of it at work, shown on its Store card
    README.md       # optional -- how to use it, shown by its (?) button
    README.de.md    # optional -- the same in another language
```

`README.md` is Markdown explaining how to use the Gramplet and how to
read what it shows (what its colours and marks mean, what to do when it
shows nothing). Every installed Gramplet has a (?) button that shows it,
under the `description`, with the author, version and `help` link.
Write it for someone who has never seen the Gramplet before. Web links
open in a new tab, and `#/person/<handle>`-style links open a record in
the app; relative links and pictures don't work there, since the README
isn't shown next to the folder's other files.

`README.<lang>.md` (`README.de.md`, `README.zh_CN.md`, named like the
wiki's translated pages) is the same in another language; the app shows
the one in its own language, else `README.md`. A translation needs an
English `README.md` beside it. None of these become files in the
Gramplet: the build puts them into its `gramplet.json` (`readme`,
`readmeTranslations`), so a Gramplet that is only code stays a single
file. Changing or translating a README doesn't need a new `version`.

### The picture

`screenshot.png` shows people what a Gramplet does before they install it.
A good one:

- is 16:10, like 1600 × 1000 pixels: the card has that shape, and cuts off
  the bottom of a taller picture;
- shows only the Gramplet itself, not the rest of the app, in light mode;
- is taken at double resolution, so names and dates can be read when it's
  opened full size;
- shows a family from a tree that's fine to publish, never living people.

After adding or changing one, make the two versions the Store shows (small
for the card, full size after a click), then rebuild the catalog:

```
python3 scripts/store-screenshots.py <id>
npm --prefix app run build:gramplet-catalog
```

The picture isn't part of the installed Gramplet, so a new one doesn't need
a new `version`. Entries without a picture yet still show an `icon.svg`;
don't add one to a new entry.

### manifest.json

`manifest.json` fields:

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Must match the folder name. |
| `name` | yes | Shown as the entry's title in the Store. |
| `description` | yes | Shown under the name in the Store. |
| `version` | yes | Plain semver, e.g. `"1.0.0"` -- bump it whenever the Gramplet itself changes (`gramplet.py`, its other files, or a setting such as `views`), so installed copies can detect an update is available. Don't bump it for text alone: `name`, `description`, `translations` and the README files. |
| `added` | yes | The date it was first added to the Store, `"YYYY-MM-DD"`. Never changes after that. Someone whose first Store check is on a new computer is still told about Gramplets added in the last 30 days. |
| `category` | yes | A short tag (`"example"`, `"detail"`, `"utility"`, `"chart"`, ...) used to group/filter entries. |
| `views` | no | Which object-type views (`"person"`, `"family"`, ...) this Gramplet can be added to -- see `app/src/pyodidePoc/objectEndpoints.ts`'s `OBJECT_TYPES`. Omit for "every type". |
| `listensToSelection` | no | Whether this Gramplet should re-run when the selected record changes. |
| `listensToFilter` | no | Whether this Gramplet should re-run when the active filter changes. |
| `kind` | no | `"view"` (default) for a View Gramplet, shown in the panel below a list; `"window"` for a Gramplet run from the Gramplets menu in its own window. `views`/`listensTo*` only apply to `"view"`. |
| `allowChanges` | no | `true` installs it with "Allow data changes" on, letting its code change and delete records (a preview first, then Save these changes in its window). Only allowed with `"kind": "window"`. |
| `author` | yes | Who wrote the code (for code from another repository, its author). Kept in the installed Gramplet and shown in its editor. |
| `help` | no | An `https://` page explaining how to use it (desktop Gramps' `help_url`). Shown as Help in the Store and as "More help" in the installed Gramplet's (?) dialog. For instructions that should travel with the Gramplet, write a `README.md` instead (see above). |
| `homepage` | no | An `https://` page where its code lives and problems are reported. Shown in the Store. |
| `license` | no | e.g. `"GPL-2.0-or-later"`. Shown in the Store. |
| `requires` | no | The oldest Gramps Connect version it works with, e.g. `"1.16"`. A too-old app won't install or update it. |
| `files` | no | Files kept in another GitHub repository, pinned to a commit: `{"from": "https://github.com/<owner>/<repo>", "commit": "<full 40-character id>", "path": "<folder>", "names": ["a.py", ...]}`. Downloaded into the zip when the Store is built. |
| `translations` | no | `{"de": {"name": "...", "description": "..."}}`: the name and description in other languages, named like the wiki's translated pages. Either field may be left out. The app shows the one in its own language, else the English. A person's suggestion from **Help translate** for the entry's name or description goes in here: `node scripts/i18n-extract.mjs --merge FILE --write` writes it, then rebuild the catalog. |

A Gramplet (`"kind": "window"`) runs as soon as its window opens; to ask
for input first, draw it with the `st.*` widgets and do the real work
behind an `st.button`. A long-running one can show a bar with
`st.progress(value, text=None)` (Streamlit's own API). `category` also groups Gramplets into submenus in the Gramplets menu.

`gramplet.py` is plain Gramplet Python -- see the (i) "Writing a Gramplet" help
button in the app's own Gramplet editor for the full runtime API
(`people()`/`filter()`/`get_selected()`/`db`/`row()`/`html()`/...).

## Rebuilding the catalog

After adding or editing an entry, rebuild the Store:

```
npm --prefix app run build:gramplet-catalog
```

This validates every entry (required fields present, `id` matches its
folder, `version` looks like semver, `gramplet.py` non-empty) and fails loudly
on the first problem rather than publishing a broken catalog.

It writes:

- `download/<id>-<version>.zip`: the entry as the app installs it --
  `gramplet.json` (made from `manifest.json`), `gramplet.py`,
  and every other file in the entry's folder (modules, packages, data), so
  a Gramplet can have several files. A published zip is never replaced: if
  the Gramplet changes but its `version` doesn't, the build stops and asks
  for a version bump. If only its text changes, the zip stays as it is and
  the new text goes into the two files below.
- `listings/gramplets-en.json`: what the Store shows -- each entry's details,
  the address of its zip and the zip's SHA-256. No code. The app downloads
  a zip only on Install or Update, and refuses one that doesn't match.
- `screenshots/`: each entry's picture, made by `scripts/store-screenshots.py`.
  The build checks they match `screenshot.png` and removes old ones.
- `listings/readme/<id>.json`: each entry's help in every language. The app
  uses the listing's names and descriptions, and this help, for Gramplets
  already installed too, so a new translation reaches them without an
  update. It does so only while their English text is still the Store's; a
  changed English text reaches them with the next version.
- `catalog.json`: the old format, with the code inside, read by older
  Gramps Connect versions. Single-file entries only.

The dev server's Store reads this folder directly, so changes can be tried
before they're published.

Commit everything the build writes, the new zip included (it starts out
untracked). CI rebuilds the Store on every push and fails if
`gramplet-store/` comes out different from what was committed, or if an
entry changed without a version bump.
