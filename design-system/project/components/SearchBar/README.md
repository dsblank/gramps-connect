# SearchBar

The search box above every list. Plain words by default; a checkbox
switches it to the Gramps Object Query Language (GOQL) for exact filters.

- Type and press Enter. Once a search is applied the box is tinted, so the
  list reads as filtered; ✕ clears it.
- The placeholder says what plain search matches on that list ("Enter a
  Gramps ID, or a name…"). With GOQL on, Tab completes field names.
- The ⓘ button opens examples for that list, each usable with one click.
- Monospace text, because GOQL is code; the plain-word placeholder still
  speaks to someone who has never seen GOQL.

Static rendition of `FilterBar` (`app/src/components/FilterBar.tsx`). The
app tints an applied search with the brand blue's light shade; the preview
mixes `gc-accent` into the surface, which looks the same.
