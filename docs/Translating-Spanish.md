# Translating Gramps Connect into Spanish

The rules and vocabulary behind the Spanish text, for anyone writing or
reviewing it. It follows the German guide (`Translating-German.md`), which
explains where each kind of text lives and how the checks work; this page
only covers what is different for Spanish.

## Where the Spanish lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | `app/public/lang/gramps/es.json` and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`. Change them in Gramps' Weblate, not here. |
| Gramps Web's words | `app/public/lang/es.json` | Copied in from Weblate. Don't edit by hand. |
| The app's own text | `app/public/lang/app/es.json` | A test fails when a string the app shows is missing here. |
| Gramplet Store entries | `translations.es` in each `gramplet-store/source/<id>/manifest.json`, and `README.es.md` | Gramplet output stays English, so help pages quote its labels in English with the Spanish beside them. Rebuild the Store afterwards; `version` stays the same. |
| Wiki | `{Page}.es.md` in the wiki repo | Stamped with `scripts/sync-wiki-translations.py stamp PAGE es`. |
| Story editor | `packages/story` | Already has Spanish. |

To see which catalog a word comes from and what it says:

    node scripts/i18n-extract.mjs --where es "Home" "Clear" "Open"

## Style

- **Say "usted"**, as Gramps does ("Elija una persona", "Haga clic en…"),
  never "tú". Leave the pronoun out unless the sentence needs it.
- **Buttons and menu items use the infinitive**: "Guardar", "Agregar una
  cita", "Eliminar {record}".
- **"Agregar", not "añadir"**, because Gramps says "Agregar".
- **Keep to Spanish that reads well everywhere.** The text is for Spain and
  Latin America alike: "equipo" for a computer, not "ordenador" or
  "computadora".
- **Name both** where a relative can be either: "hijo o hija de",
  "hermano o hermana". The plain plural ("hijos", "hermanos", "padres")
  covers everyone.
- **Dates** in examples are ones the date parser reads: "12 de enero de
  1850", "hacia 1850", "antes de 1850", "después de 1850", "entre 1840 y
  1850", "de 1840 a 1850", "estimado 1850", "calculado 1850", "44 a. C.",
  and calendars "(Juliano)", "(Hebreo)", "(Republicano francés)",
  "(Islámico)", "(Persa)".
- **Punctuation:** « » quotes with no space inside, and opening ¿ and ¡.
  Use a colon, comma or semicolon where the English has a dash. Code keeps
  its straight quotes.
- **Placeholders** (`{name}`, `%s`) stay exactly as they are. Where a
  placeholder's gender isn't known, turn the sentence around ("Se eliminó
  {name}.", not "{name} eliminado").

## Stays English

As in German: change descriptions in a tree's history, Gramplet output,
GOQL field and type names (`type == 'Birth'`), Python names in the
Gramplet help, and the tags "Saved Filter", "Custom Rule" and
"List Column". So do citation element names inside backticks
(`Title`, `Web address`): templates are written with the English names.

## Glossary

Gramps' own terms:

| English | Spanish |
|---|---|
| tree / family tree | árbol / árbol genealógico |
| person / people | persona / personas (see below) |
| home person | persona inicial |
| media | objetos / objeto audiovisual (see below) |
| Gramplet | gramplete |
| event | evento |
| citation | cita |
| source | fuente |
| repository | repositorio |
| call number | número de catálogo |
| tag | etiqueta |
| private | privado |
| role | papel |
| association | asociación |
| enclosing place | lugar contenedor |
| ancestors / descendants | ascendientes / descendientes |
| confidence | confianza |
| bookmarks | marcadores |
| charts | diagramas |
| timeline | cronograma |
| preferences | preferencias |
| preview | previsualización |
| undo | deshacer |
| merge | fusionar |

Gramps Connect's own terms:

| English | Spanish |
|---|---|
| Evidence Board | tablero de pruebas |
| evidence | pruebas |
| case file | expediente |
| loose ends | cabos sueltos |
| lead ("Got a lead?") | pista ("¿Tiene una pista?") |
| yarn / tie | hilo / atar |
| sticky note | nota adhesiva |
| pin / unpin | fijar / desfijar |
| unproven | sin probar |
| story | relato |
| blog post | artículo del blog |
| discussion | conversación |
| Gramplet Store | Tienda de Grampletes |
| View Gramplet | gramplete de vista |
| Kind (of Gramplet) | clase |
| map overlay | capa de mapa |
| home family | familia inicial |
| history (of the tree) | historial |
| settings (this browser) | ajustes |
| template | plantilla |
| slide | diapositiva |
| upload | subir |
| dry run | ensayo |
| handle | identificador interno |
| Legacy / Enhanced | Heredado / Mejorado |

## Where Gramps' words are kept to labels

- **"Miembro"** is what Gramps calls a Person record, but it mixes it with
  "persona", and here "Miembro" is also the name of a user role. Sentences
  say "persona"; "Miembros" appears only when quoting the name of the
  People list.
- **"Objetos"** is Gramps' name for Media. A media record is "objeto", or
  "objeto audiovisual" where plain "objeto" could mean any record.

## Checks

    node scripts/i18n-extract.mjs --missing es
    node scripts/i18n-extract.mjs --lowercased
    python3 scripts/sync-wiki-translations.py report

## Reviewing

The Spanish was first drafted by machine, so a native speaker's review is
the most useful contribution. Send corrections as a pull request or an
issue, or use Settings → Language → "Ayudar a traducir" in the app. When a
review settles a new term, add it to the glossary above.
