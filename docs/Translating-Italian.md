# Translating Gramps Connect into Italian

The rules and vocabulary behind the Italian text, for anyone writing or
reviewing it. It follows the German guide (`Translating-German.md`), which
explains where each kind of text lives and how the checks work; this page
only covers what is different for Italian.

## Where the Italian lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | `app/public/lang/gramps/it.json` and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`. Change them in Gramps' Weblate, not here. |
| Gramps Web's words | `app/public/lang/it.json` | Copied in from Weblate. Don't edit by hand. |
| The app's own text | `app/public/lang/app/it.json` | A test fails when a string the app shows is missing here. |
| Gramplet Store entries, wiki, story editor | not translated yet | They show in English. |

To see which catalog a word comes from and what it says:

    node scripts/i18n-extract.mjs --where it "Home" "Clear" "Open"

## Style

- **Address the reader with "tu"**, and use the imperative for buttons:
  "Scegli una persona", "Salva", "Aggiungi una citazione".
- **Counts are ordinary plurals**: "{count} luoghi". The app has a separate
  string for one ("1 luogo").
- **Dates** in examples are ones the date parser reads: "12 gennaio 1850",
  "circa 1850", "prima del 1850", "dopo il 1850", "tra 1840 e 1850",
  "dal 1840 al 1850", "stimata 1850", "calcolata 1850", "44 a.C.", and
  calendars "(Giuliano)", "(Ebraico)", "(Repubblicano francese)",
  "(Islamico)", "(Persiano)".
- **Punctuation:** « » quotes. Use a colon, comma or semicolon where the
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

| English | Italian |
|---|---|
| tree / Family Trees | albero / Alberi genealogici |
| home person | persona principale |
| media | multimedia / oggetto multimediale |
| event | evento |
| citation | citazione |
| source | fonte |
| repository | deposito |
| call number | segnatura |
| tag | etichetta |
| private | privato |
| association | associazione |
| relationship | relazione |
| ancestors / descendants | ascendenti / discendenti |
| confidence | confidenza |
| bookmarks | segnalibri |
| timeline | linea temporale |
| preferences | preferenze |
| undo, cancel | annulla (Gramps uses it for both) |
| merge | fondi |
| report | resoconto |
| death | decesso |
| Output | Output |

Gramps Connect's own terms:

| English | Italian |
|---|---|
| Evidence Board | bacheca delle prove |
| evidence | prove |
| case / case file | caso / fascicolo |
| loose ends | questioni in sospeso |
| lead | pista |
| yarn / tie | filo / legare |
| sticky note | foglietto adesivo |
| pin / unpin | fissa / stacca |
| story | racconto |
| blog post | articolo del blog |
| discussion | discussione |
| Gramplet Store | Negozio dei Gramplet |
| View Gramplet | Gramplet di vista |
| enclosing place | luogo contenitore |
| map overlay | livello mappa |
| home family | famiglia principale |
| History (of the tree) | Cronologia |
| settings (this browser) | impostazioni |
| template | modello |
| dry run | prova a vuoto |
| handle | identificativo |

## Checks

    node scripts/i18n-extract.mjs --missing it
    node scripts/i18n-extract.mjs --lowercased it

## Reviewing

The Italian was first drafted by machine, so a native speaker's review is
the most useful contribution. Send corrections as a pull request or an
issue, or use Settings → Language → "Aiuta a tradurre" in the app. When a
review settles a new term, add it to the glossary above.
