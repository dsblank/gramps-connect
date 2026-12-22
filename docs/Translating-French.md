# Translating Gramps Connect into French

The rules and vocabulary behind the French text, for anyone writing or
reviewing it. It follows the German guide (`Translating-German.md`), which
explains where each kind of text lives and how the checks work; this page
only covers what is different for French.

## Where the French lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | `app/public/lang/gramps/fr.json` and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`. Change them in Gramps' Weblate, not here. |
| Gramps Web's words | `app/public/lang/fr.json` | Copied in from Weblate. Don't edit by hand. |
| The app's own text | `app/public/lang/app/fr.json` | A test fails when a string the app shows is missing here. |
| Gramplet Store entries | `translations.fr` in each `gramplet-store/source/<id>/manifest.json`, and `README.fr.md` | Gramplet output stays English, so help pages quote its labels in English with the French beside them. Rebuild the Store afterwards; `version` stays the same. |
| Wiki | `{Page}.fr.md` in the wiki repo | Stamped with `scripts/sync-wiki-translations.py stamp PAGE fr`. |
| Story editor | `packages/story` | Already has French. |

To see which catalog a word comes from and what it says:

    node scripts/i18n-extract.mjs --where fr "Home" "Clear" "Open"

## Style

- **Say "vous"**, as Gramps does. Instructions use the imperative
  ("Choisissez un individu", "Cliquez sur…").
- **Buttons and menu items use the infinitive**: "Enregistrer",
  "Ajouter une citation", "Supprimer {record}".
- **Gramps' term wins**, even in prose: "individu" for a Person record,
  "évènement" (Gramps' spelling, with è), "dépôt", "étiquette",
  "individu par défaut", "signets". In plain explanations for family
  members, "personne" is fine where no record type is meant.
- **Dates** are written the way the date parser reads them: "vers 1850",
  "avant 1850", "entre 1840 et 1850", "de 1840 à 1850", "estimée 1850",
  "calculée 1850", "44 avant J.C", and calendars "(Julien)",
  "(Hébraïque)", "(Républicain)", "(Persan)", "(Hégirien)". Check
  `packages/gramps-date/src/locales/fr.generated.ts` before writing a
  new example.
- **Punctuation:** « guillemets » with a no-break space inside, and a
  no-break space (U+00A0) before `: ; ? !`. The ellipsis follows the word
  directly ("Enregistrer…"). Spacing inside `code` is left alone.
- **Placeholders** (`{name}`, `%s`) stay exactly as they are. Sentences
  built from pieces ("Retirer {item} {from} ?", "{0} est {2} de {1}.")
  put the pieces in French order.

## Stays English

As in German: change descriptions in a tree's history, Gramplet output,
GOQL field and type names (`type == 'Birth'`), Python names in the
Gramplet help, and the tags "Saved Filter", "Custom Rule" and
"List Column".

## Glossary

Gramps' own terms:

| English | French |
|---|---|
| tree / family tree | arbre / arbre familial |
| person / people | individu / individus |
| home person | individu par défaut |
| event | évènement |
| citation | citation |
| repository | dépôt |
| call number | cote |
| tag | étiquette |
| private | privé |
| media | média / médias |
| association | association |
| enclosing places | lieux englobants |
| confidence | niveau de confiance |
| bookmarks | signets |
| history | historique |
| undo | annuler |
| merge | fusionner |
| charts | graphiques |
| timeline (a drawing of lives) | frise chronologique, ligne du temps |
| preferences | préférences |
| edit (menu) | éditer |

Gramps Connect's own terms:

| English | French |
|---|---|
| Home (page) | Accueil (`desktopOverrides`) |
| Evidence Board | tableau des preuves |
| case file | dossier |
| folder | répertoire (not "dossier", which is a case file) |
| loose ends | points en suspens |
| lead ("Got a lead?") | piste ("Une piste ?") |
| yarn | fil |
| sticky note | note adhésive |
| pin / unpin | épingler / désépingler |
| unproven | non prouvé |
| evidence | preuves |
| story | récit |
| blog post | article de blog |
| Gramplet Store | Gramplet Store |
| View Gramplet | Gramplet de vue |
| Kind (of Gramplet) | genre |
| map overlay | surcouche de carte |
| slide | diapositive |
| Present | Présenter |
| upload | téléverser |
| dry run | essai à blanc |
| Legacy / Enhanced | Ancien / Amélioré |

## When Gramps' word doesn't fit

French Gramps translates "Home" as "Souche", its go-to-home-person
button, which is wrong for the Home page. "Home" is therefore in
`desktopOverrides`, and `fr.json` says "Accueil". German has no entry and
keeps Gramps' "Startseite".

## Checks

    node scripts/i18n-extract.mjs --missing fr
    node scripts/i18n-extract.mjs --lowercased
    python3 scripts/sync-wiki-translations.py report

## Reviewing

The French was first drafted by machine, so a native speaker's review is
the most useful contribution. Send corrections as a pull request or an
issue, or use Settings → Language → "Aider à traduire" in the app. When a
review settles a new term, add it to the glossary above.
