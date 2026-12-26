# Translating Gramps Connect into Danish

The rules and vocabulary behind the Danish text, for anyone writing or
reviewing it. It follows the German guide (`Translating-German.md`), which
explains where each kind of text lives and how the checks work; this page
only covers what is different for Danish.

## Where the Danish lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | `app/public/lang/gramps/da.json` and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`. Change them in Gramps' Weblate, not here. |
| Gramps Web's words | `app/public/lang/da.json` | Copied in from Weblate. Don't edit by hand. |
| The app's own text, and the story editor's | `app/public/lang/app/da.json` | A test fails when a string the app shows is missing here. |
| Gramplet Store entries | not translated yet | They show in English. |
| Wiki pages | not translated yet | They show in English. |

To see which catalog a word comes from and what it says:

    node scripts/i18n-extract.mjs --where da "Home" "Clear" "Open"

## Style

- **Address the reader with "du"**. Buttons and instructions use the
  imperative: "Gem", "Tilføj et sted", "Vælg en person".
- **Imperatives of verbs in -ere get an accent**, as in Gramps: "Redigér",
  "Kopiér", "Duplikér", "Importér".
- **Dates** in examples are ones the date parser reads: "12. januar 1850",
  "omkring 1850", "før 1850", "efter 1850", "mellem 1840 og 1850",
  "fra 1840 til 1850", "anslået 1850", "beregnet 1850", "44 f.Kr.", and
  calendars "(Juliansk)", "(Hebræisk)", "(Fransk Republikansk)",
  "(Islamisk)", "(Persisk)".
- **No possessive -s on a filled-in name**, which goes wrong for names
  ending in s: "Bror til {name}", not "{name}s bror".
- **Punctuation:** straight quotes, as in Gramps' Danish. Use a colon,
  comma or full stop where the English has a dash.
- **Placeholders** (`{name}`, `%s`) stay exactly as they are.

## Stays English

As in German: change descriptions in a tree's history, Gramplet output,
GOQL field and type names (`type == 'Birth'`), and Python names in the
Gramplet help. So do citation element names inside backticks (`Title`,
`Web address`): templates are written with the English names. "Township"
and "range" are terms of the US land survey with no Danish word.

## Glossary

Gramps' own terms:

| English | Danish |
|---|---|
| tree / Family Trees | slægtsbog / Slægtsbøger |
| home person | proband |
| event | begivenhed |
| citation | kildehenvisning ("henvisning" where that is clear) |
| source | kilde |
| repository | arkiv |
| call number | id-nummer |
| tag | mærkat |
| private | privat |
| association | forbindelse |
| relationship | slægtskab |
| ancestors / descendants | aner / efterkommere |
| confidence | troværdighed |
| enclosing place | omsluttende sted |
| alternate name | andet navn |
| charts | tavler |
| preferences | indstillinger |
| undo | fortryd |
| merge | sammenføj |

Gramps Connect's own terms:

| English | Danish |
|---|---|
| record | post |
| Evidence Board | bevistavle |
| evidence | belæg |
| case / case file | sag / sagsakt |
| card | kort |
| loose ends | løse ender |
| lead | spor |
| yarn / tie | garn / binde |
| sticky note | huskeseddel |
| pin / unpin | fastgør / løsn |
| story | historie |
| slide | dias |
| blog post | blogindlæg |
| discussion | diskussion |
| Gramplet Store | Grampletbutik |
| Gramplet / Gramplets | gramplet / grampletter |
| View Gramplet | visningsgramplet |
| map overlay | kortlag |
| outline | omrids |
| home family | hjemmefamilie |
| History (of the tree) | Historik |
| template | skabelon |
| dry run | prøvekørsel |
| handle | handle |
| Legacy / Enhanced (citation styles) | Udgået (Gramps' word) / Udvidet |
| board (Evidence Board) | tavle; Gramps also calls charts "tavler", so write "bevistavle" where it could be either |

## Checks

    node scripts/i18n-extract.mjs --missing da
    node scripts/i18n-extract.mjs --lowercased da

## Reviewing

Some of the first texts came from a Danish user in the forum. The rest was
drafted by machine, so a native speaker's review is the most useful
contribution. Send corrections as a pull request or an issue, or use
Settings → Language → "Hjælp med at oversætte" in the app. When a review
settles a new term, add it to the glossary above.
