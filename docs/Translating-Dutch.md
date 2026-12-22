# Translating Gramps Connect into Dutch

The rules and vocabulary behind the Dutch text, for anyone writing or
reviewing it. It follows the German guide (`Translating-German.md`), which
explains where each kind of text lives and how the checks work; this page
only covers what is different for Dutch.

## Where the Dutch lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | `app/public/lang/gramps/nl.json` and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`. Change them in Gramps' Weblate, not here. |
| Gramps Web's words | `app/public/lang/nl.json` | Copied in from Weblate. Don't edit by hand. |
| The app's own text | `app/public/lang/app/nl.json` | A test fails when a string the app shows is missing here. |
| Wiki pages | `*.nl.md` in the wiki | They use the vocabulary below. |
| Story editor | `packages/story/src/editor/translations/nl.ts` | |
| Gramplet Store entries | not translated yet | They show in English. |

To see which catalog a word comes from and what it says:

    node scripts/i18n-extract.mjs --where nl "Home" "Clear" "Open"

## Style

- **Address the reader with "u"**, as the wiki pages and the story editor
  do. Buttons use the infinitive: "Opslaan", "Citaat toevoegen",
  "Kiezen…". Instructions use the imperative: "Kies een persoon".
- **Counts are ordinary plurals**: "{count} plaatsen". The app has a
  separate string for one ("1 plaats").
- **"Kaart" is a map, "kaartje" is a card** on the Evidence Board.
- **Dates** in examples are ones the date parser reads: "12 januari 1850",
  "omstreeks 1850", "voor 1850", "na 1850", "tussen 1840 en 1850",
  "van 1840 tot 1850", "geschat 1850", "berekend 1850", "44 v. Chr.", and
  calendars "(Juliaans)", "(Hebreeuws)", "(Frans republikeins)",
  "(Islamitisch)", "(Perzisch)".
- **Punctuation:** ‘ ’ quotes. Use a colon, comma or semicolon where the
  English has a dash. Code keeps its straight quotes.
- **Placeholders** (`{name}`, `%s`) stay exactly as they are.

## Stays English

As in German: change descriptions in a tree's history, Gramplet output,
GOQL field and type names (`type == 'Birth'`), Python names in the
Gramplet help, and the tags "Saved Filter", "Custom Rule" and
"List Column". So do citation element names inside backticks
(`Title`, `Web address`): templates are written with the English names.

## Glossary

Gramps' own terms:

| English | Dutch |
|---|---|
| tree / Family Trees | stamboom / Stambomen |
| home person | centrale persoon |
| family | gezin (familie for relatives in general) |
| event | gebeurtenis |
| citation | citaat |
| source | bron |
| repository | opslagplaats |
| call number | inventarisnummer |
| tag | label |
| private | privé |
| association | associatie |
| ancestors / descendants | voorouders / afstammelingen |
| confidence | betrouwbaarheid |
| bookmarks | bladwijzers |
| timeline | tijdlijn |
| preferences | voorkeuren |
| undo | maak ongedaan |
| merge | samenvoegen |
| report | verslag |
| sign in / sign out | aanmelden / afmelden |
| Output | Uitvoer |

Gramps Connect's own terms:

| English | Dutch |
|---|---|
| Evidence Board | bewijsbord |
| evidence | bewijs |
| case / case file | zaak / dossier |
| card | kaartje |
| loose ends | losse eindjes |
| lead | spoor |
| yarn / tie | draad / vastknopen, verbinden |
| sticky note | plakbriefje |
| pin / unpin | vastprikken / losmaken |
| story | verhaal |
| blog post | blogbericht |
| discussion | discussie |
| Gramplet Store | Gramplet-winkel |
| View Gramplet | Weergave-Gramplet |
| enclosing place | bovenliggende plaats |
| map overlay | kaartoverlay |
| home family | centraal gezin |
| History (of the tree) | Geschiedenis |
| settings (this browser) | instellingen |
| template | sjabloon |
| dry run | proefrun |
| handle | handle |

## Checks

    node scripts/i18n-extract.mjs --missing nl
    node scripts/i18n-extract.mjs --lowercased nl

## Reviewing

The Dutch was first drafted by machine, so a native speaker's review is
the most useful contribution. Send corrections as a pull request or an
issue, or use Settings → Language → "Helpen vertalen" in the app. When a
review settles a new term, add it to the glossary above.
