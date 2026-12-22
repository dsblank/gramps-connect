# Translating Gramps Connect into Brazilian Portuguese

The rules and vocabulary behind the Brazilian Portuguese text, for anyone writing or
reviewing it. It follows the German guide (`Translating-German.md`), which
explains where each kind of text lives and how the checks work; this page
only covers what is different for Brazilian Portuguese.

## Where the Brazilian Portuguese lives

| Text | File | Notes |
|---|---|---|
| Gramps' own words (Cancel, Birth, Father, types, roles) | `app/public/lang/gramps/pt_BR.json` and the server | Listed in `desktopStrings` in `app/src/i18n/i18n.ts`. Change them in Gramps' Weblate, not here. |
| Gramps Web's words | `app/public/lang/pt_BR.json` | Copied in from Weblate. Don't edit by hand. |
| The app's own text | `app/public/lang/app/pt_BR.json` | A test fails when a string the app shows is missing here. |
| Gramplet Store entries, wiki, story editor | not translated yet | They show in English. |

To see which catalog a word comes from and what it says:

    node scripts/i18n-extract.mjs --where pt_BR "Home" "Clear" "Open"

## Style

- **Address the reader with "você"**: "Escolha uma pessoa", "a sua árvore".
  Buttons use the infinitive: "Salvar", "Adicionar uma citação".
- **Counts are ordinary plurals**: "{count} lugares". The app has a
  separate string for one ("1 lugar").
- **Dates** in examples are ones the date parser reads: "12 de janeiro de
  1850", "cerca de 1850", "antes de 1850", "depois de 1850", "entre 1840 e
  1850", "de 1840 a 1850", "estimado 1850", "calculado 1850", "44 a.C.",
  and calendars "(Juliano)", "(Hebreu)", "(Republicano francês)",
  "(Islâmico)", "(Persa)". "Aproximadamente 1850" is not read as a date.
- **Punctuation:** “ ” quotes. Use a colon, comma or semicolon where the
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

| English | Brazilian Portuguese |
|---|---|
| tree / Family Trees | árvore / Árvores genealógicas |
| home person | pessoa predefinida |
| media | mídia / objeto de mídia |
| event | evento |
| citation | citação |
| source | fonte |
| repository | repositório |
| call number | número de catálogo |
| note | anotação |
| place | lugar |
| tag | etiqueta |
| private | privado |
| association | associação |
| relationship | relacionamento (parentesco for how people are related) |
| ancestors / descendants | ascendentes / descendentes |
| confidence | confiança |
| bookmarks | marcadores |
| chart | diagrama |
| timeline | cronograma |
| preferences | preferências |
| undo | desfazer |
| merge | mesclar |
| death | falecimento |
| sign in / sign out | iniciar sessão / terminar sessão |
| Output | Saída |

Gramps Connect's own terms:

| English | Brazilian Portuguese |
|---|---|
| Evidence Board | quadro de evidências |
| evidence | evidência |
| case / case file | caso / arquivo do caso |
| card | cartão |
| loose ends | pontas soltas |
| lead | pista |
| yarn / tie | fio / amarrar, ligar |
| sticky note | nota adesiva |
| pin / unpin | fixar / desafixar |
| box (on a photo) | moldura |
| story | narrativa |
| blog post | postagem do blog |
| discussion | discussão |
| Gramplet Store | Loja de Gramplets |
| View Gramplet | Gramplet de exibição |
| enclosing place | lugar que o contém |
| map overlay | sobreposição do mapa |
| home family | família predefinida |
| History (of the tree) | Histórico |
| settings (this browser) | configurações |
| template | modelo |
| dry run | simulação |
| handle | identificador |

## Checks

    node scripts/i18n-extract.mjs --missing pt_BR
    node scripts/i18n-extract.mjs --lowercased pt_BR

## Reviewing

The Brazilian Portuguese was first drafted by machine, so a native speaker's review is
the most useful contribution. Send corrections as a pull request or an
issue, or use Settings → Language → "Ajudar a traduzir" in the app. When a
review settles a new term, add it to the glossary above.
