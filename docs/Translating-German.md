# Translating Gramps Connect into German

The rules and vocabulary behind the German text, for anyone writing or
reviewing it: the app catalog, Gramplet Store entries and the German wiki
pages. Most of this was settled while translating everything the first
time; writing it down keeps the next change consistent with the rest.

## Where the German lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | Gramps' own catalog: `app/public/lang/gramps/de.json` (its latest, from Weblate) and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`, spelled as Gramps spells them. Don't translate these in the app catalog; to change one, change it in Gramps' Weblate. |
| Gramps Web's words | `app/public/lang/de.json` | Copied in from Weblate by `scripts/bootstrap-translations.py`. Don't edit by hand. |
| The app's own text | `app/public/lang/app/de.json` | A test fails when a string the app shows is missing here. |
| Gramplet Store entries | `translations.de` in each `gramplet-store/source/<id>/manifest.json`, and an optional `README.de.md` | Gramplet output stays English. |
| Wiki | `{Page}.de.md` in the wiki repo | Stamped with `scripts/sync-wiki-translations.py stamp PAGE de`. |
| Story editor | `packages/story` (a submodule, its own repo) | `src/editor/translations/de.ts` and `site/editorStrings.ts`. |

When the same English word comes from more than one place, Gramps' own
catalog wins over the app catalog, and the app catalog over Gramps Web's.
To see which one a word gets and what it says:

    node scripts/i18n-extract.mjs --where de "Clear" "Code" "Enclosing places"

Run that before quoting a label on a wiki page; the page should use exactly
what the app shows.

## Style

- **Say "du"**, never "Sie": "Wähle eine Person", "deine Lesezeichen".
  Use the imperative for instructions ("Klicke auf …", "Zieh …").
- **Don't start a sentence with "Sie" meaning "they"** when its verb is
  plural ("Sie stehen …", "Sie folgen …"): it reads as the formal "you".
  Name the subject instead ("Die Pfeile folgen …", "Verbindungen stehen …").
  With a singular verb ("Sie öffnet …") it's fine.
- **Gramps' term wins.** Where Gramps desktop already has a German word,
  use it, even in prose, so people moving between the two programs see one
  vocabulary. The exception is a Gramps word that's ambiguous where the app
  uses it; see "When Gramps' word doesn't fit" below.
- **Dates:** an "about" date is "um 1850", as Gramps writes it, not
  "etwa" or "ca.".
- **Punctuation:** German quotes „so“; a space before an ellipsis in a
  label ("Speichern …", "Filter wählen …"); "z. B." with a space.
- **Placeholders** (`{name}`, `%s`) stay exactly as they are and can move
  anywhere in the sentence. The test checks every `{placeholder}` is kept.
- **Plain words for family members.** Many readers have never used Gramps;
  prefer "Verwandte" and everyday phrasing in explanations, and keep the
  Gramps terms for the names of things on screen.

## Stays English

- Change descriptions stored in a tree's history ("Reorder tags").
- Text a Gramplet produces (except column titles the app makes).
- The sentences a generated story starts with.
- Names that are data or code: GOQL fields and functions, Gramps' English
  type names inside GOQL (`type == 'Birth'`), the tag-folder prefix
  `Places:`, and the tags "Saved Filter", "Custom Rule" and "List Column".

## Glossary

Gramps' own terms:

| English | German |
|---|---|
| tree | Stammbaum |
| home person | Hauptperson |
| citation | Fundstelle |
| repository | Aufbewahrungsort |
| call number | Signatur |
| tag | Etikett |
| private | vertraulich |
| media / media item | Medien / Medium |
| type | Art |
| association | Verbindung |
| participants | Beteiligte |
| role (Primary, Witness) | Rolle (Primär, Zeuge) |
| enclosing places | übergeordnete Orte |
| alternate locations | Alternative Standorte |
| confidence | Vertrauen |
| bookmarks | Lesezeichen |
| history | Verlauf |
| undo | Rückgängig machen |
| merge | Zusammenführen |
| delete | Löschen |
| charts / graphs | Diagramme |
| timeline | Zeitleiste |
| preferences | Einstellungen |
| citation formatter | Fundstellenformatierer |

Gramps Connect's own terms:

| English | German |
|---|---|
| Evidence Board | Beweistafel |
| case file | Fallakte |
| yarn (on the board) | Faden |
| sticky note | Haftnotiz |
| unproven | unbelegt |
| evidence | Belege |
| Gramplet Store | Gramplet-Store |
| View Gramplet | Ansichts-Gramplet |
| slide | Folie |
| Present | Vorführen |
| Home (page) | Startseite |
| Administration | Verwaltung |
| General | Allgemein |
| Legacy / Enhanced (citation styles) | Alt / Erweitert |
| place code | Kennung (Gramps' word) |
| a Gramplet's code | Code (`tx("source code", "Code")`, the app's own meaning) |
| Clear (empty a form) | Leeren |

## When Gramps' word doesn't fit

Gramps' catalog always wins, so a word that's wrong for the app can't
simply be translated differently in `de.json`. Two ways out:

- **Name it in `desktopOverrides`** (`app/src/i18n/i18n.ts`): the app
  catalog's German is then used for that word. German "Clear" is "Leeren"
  this way, because Gramps says "Löschen" for both Clear and Delete, which
  sit side by side in the Filters dialog. Other languages keep Gramps'
  word unless their catalog also has an entry.
- **Give the app's meaning a context** when the app uses the same word for
  something else as well: a Gramplet's source code is
  `tx("source code", "Code")`, so the plain "Code" stays Gramps' place
  code. See "When one word means two things" in the wiki's Development
  page. A word the app means differently throughout, with no context for
  it yet, is left off `desktopStrings`.

## Checks

    node scripts/i18n-extract.mjs --missing de     # app text with no German
    node scripts/i18n-extract.mjs --lowercased     # translated text lowercased
    python3 scripts/sync-wiki-translations.py report

`--lowercased` finds `t(...).toLowerCase()` used for display: German nouns
keep their capital, so use `lowerFirst()` from `i18n.ts`, which leaves
German alone. Both app checks also run as tests. `report` lists wiki
translations that are stale against their English page or whose headings
no longer match it.

## Reviewing

The German was first drafted by machine, so a native speaker's review is
the most useful contribution. Read `de.json` or a `.de.md` page against
this guide, and send corrections as a pull request or an issue. When a
review settles a new term, add it to the glossary above.
