# Translating Gramps Connect into Polish

The rules and vocabulary behind the Polish text, for anyone writing or
reviewing it. It follows the German guide (`Translating-German.md`), which
explains where each kind of text lives and how the checks work; this page
only covers what is different for Polish.

## Where the Polish lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | `app/public/lang/gramps/pl.json` and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`. Change them in Gramps' Weblate, not here. |
| Gramps Web's words | `app/public/lang/pl.json` | Copied in from Weblate. Don't edit by hand. |
| The app's own text | `app/public/lang/app/pl.json` | A test fails when a string the app shows is missing here. |
| Gramplet Store entries, wiki, story editor | not translated yet | They show in English. |

To see which catalog a word comes from and what it says:

    node scripts/i18n-extract.mjs --where pl "Home" "Clear" "Open"

## Style

- **Address the reader directly, without "Pan/Pani"**: "Wybierz osobę",
  "Twoje drzewo". Buttons use the same imperative: "Zapisz", "Dodaj cytat".
- **Avoid past-tense forms that show the reader's gender.** Write "Nie
  zapisano" or "Zapisano zmiany", not "zapisałeś". Where nothing else
  works, use "zalogowany(-a)".
- **Counts go after a colon.** Polish has three plural forms and the app
  sends only a number, so "{count} places" is "Miejsca: {count}", and
  "Move {count} files" is "Przenieś pliki ({count})".
- **Names can't be declined**, so put a word in front that can be, or turn
  the sentence around: "Matka osoby {name}", "Usunąć: {record}?".
- **Dates** in examples are ones the date parser reads: "12 stycznia
  1850", "około 1850", "przed 1850", "po 1850", "między 1840 a 1850",
  "od 1840 do 1850", "szacowany 1850", "obliczony 1850", "44 p.n.e.", and
  calendars "(Juliański)", "(Hebrajski)", "(Republiki francuskiej)",
  "(Islamski)", "(Perski)".
- **Punctuation:** „ ” quotes. Use a colon, comma or semicolon where the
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

| English | Polish |
|---|---|
| tree / Family Trees | drzewo / Moje drzewa |
| person / people | osoba / osoby |
| home person | osoba początkowa |
| media | media / obiekt medialny |
| Gramplet | gramplet |
| event | zdarzenie (the list is called Wydarzenia) |
| citation | cytat |
| source | źródło |
| repository | repozytorium |
| call number | numer odniesienia |
| tag | tag |
| private | poufny |
| association | zależność |
| relationship | związek |
| ancestors / descendants | przodkowie / potomkowie |
| confidence | ufność |
| bookmarks | zakładki |
| timeline | oś czasu |
| preferences | preferencje |
| undo | cofnij |
| merge | połącz |
| Output | Wyjście |

Gramps Connect's own terms:

| English | Polish |
|---|---|
| Evidence Board | tablica dowodów |
| evidence | dowody |
| case / case file | sprawa / akta sprawy |
| loose ends | luźne wątki |
| lead ("Got a lead?") | trop ("Masz trop?") |
| yarn / tie | nić / połączyć |
| sticky note | karteczka |
| pin / unpin | przypnij / odepnij |
| unproven | nieudowodnione |
| story | historia |
| blog post | wpis na blogu |
| discussion | dyskusja |
| Gramplet Store | Sklep z grampletami |
| View Gramplet | gramplet widoku |
| enclosing place | miejsce nadrzędne |
| map overlay | nakładka mapy |
| home family | rodzina początkowa |
| history (of the tree) | historia |
| settings (this browser) | ustawienia |
| template | szablon |
| dry run | próba na sucho |
| handle | uchwyt |

"Historia" is both a story and the History of the tree, as in Gramps. A
sentence about the second one writes it with a capital ("w Historii").

## Checks

    node scripts/i18n-extract.mjs --missing pl
    node scripts/i18n-extract.mjs --lowercased pl

## Reviewing

The Polish was first drafted by machine, so a native speaker's review is
the most useful contribution. Send corrections as a pull request or an
issue, or use Settings → Language → "Pomóż tłumaczyć" in the app. When a
review settles a new term, add it to the glossary above.
