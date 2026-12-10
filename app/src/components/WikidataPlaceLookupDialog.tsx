// Step 3 of WIKIDATA_PLACE_LOOKUP_PLAN.md: search Wikidata for a place,
// walk its P131 chain, and let the user confirm the whole resolved
// hierarchy (root to leaf) in one screen before anything is created --
// "one confirmation, not a per-level wizard" per the plan. Every Wikidata
// call lives in store/wikidataApi.ts; this component adds the dedup lookup
// (an existing Place already carrying a given QID, via the urls-field
// query_lang trick verified in the plan) and the actual create/patch step.
import { useEffect, useRef, useState } from "react";
import { Alert, Anchor, Badge, Button, Checkbox, Group, Loader, Modal, ScrollArea, Stack, Text, TextInput } from "@mantine/core";
import { getToken } from "../auth/auth";
import { fetchPage } from "../store/api";
import { MEDIA_VIEW, PLACE_VIEW } from "../store/views";
import { createHandle, createObjects, fetchPlainObject, updateObject } from "../store/objectsApi";
import { getViewStore } from "../store/registry";
import {
  fetchDisambiguationCandidates, fetchWikidataChain, fetchWikidataGeoshape, geoshapeColorFor, isLikelyPlace, normalizePlaceName, rankWikidataResults,
  searchWikidata, searchWikidataPlaces,
  type WikidataDisambiguation, type WikidataLabel, type WikidataPlaceNode, type WikidataSearchResult,
} from "../store/wikidataApi";
import { createOverlay, findOverlayTagHandle, isOverlay } from "../store/mapOverlays";
import { fetchOverlaySource } from "../store/kmlMedia";
import { getDisplaySettings } from "../store/displaySettings";
import { PLACE_TYPE_VALUES, formatPlace, type PlaceRecord } from "../store/placeDisplay";
import { getI18nSnapshot, t } from "../i18n/i18n";
import { GrampsTypeInput } from "./GrampsTypeInput";

// Below this length, Wikidata's search endpoint mostly returns noise --
// same reasoning as RecordPicker's own local-cache search, just applied to
// an external round trip instead of a free local query, so it's worth
// guarding here specifically.
const MIN_SEARCH_LENGTH = 2;

// Wait this long after the last keystroke before searching, so typing
// "Hamilton Indiana" is one Wikidata search (plus at most one fallback),
// not one per letter.
const SEARCH_DEBOUNCE_MS = 350;

/** One level of the walked chain, root-first (reverse of
 * fetchWikidataChain's own leaf-first order -- see the plan's "ancestors
 * must be created top-down" requirement), plus what this dialog itself
 * worked out about it. */
interface ChainRow {
  node: WikidataPlaceNode;
  /** The place currently being edited -- always last in a root-first list.
   * Never dedup-checked or created; only ever contributes to the result
   * handed back via onApply. */
  isLeaf: boolean;
  /** Editable copy of node.placeType (or "" for an unmapped P31, i.e. a
   * free-text custom type) -- the confirmation screen's own "fix a wrong
   * guess before anything is created" escape hatch. */
  typeOverride: string;
  /** Set when an existing Place already carries this QID in its urls list
   * (see WIKIDATA_PLACE_LOOKUP_PLAN.md's verified dedup query) -- that
   * place is reused as this row's contribution to the chain instead of
   * creating a new one. Always null for the leaf (never dedup-checked). */
  existingHandle: string | null;
  existingTitle: string | null;
  /** How existingHandle was found -- "qid" is the confident case (an exact
   * QID already recorded on that Place), "name" is a same-name fallback
   * used when no place has ever been QID-tagged yet (the common case for a
   * hierarchy that predates this feature entirely -- see issue #14: every
   * ancestor read "New" even though all but one already existed, because
   * dedup only ever looked for a QID nothing had recorded yet). A "name"
   * match is a guess, not a certainty (homonymous places exist), so the
   * confirm screen surfaces it distinctly and lets the user reject it. */
  matchedBy: "qid" | "name" | null;
  /** User said a "name" match isn't actually the same place (see the
   * confirm screen's "Incorrect match, create a new one" checkbox) --
   * toggled, not destructive: existingHandle/existingTitle/matchedBy are left
   * alone so the row can go right back to "Possible match" by toggling
   * this off again, rather than the lookup having to be re-run from
   * scratch to get back to that state. Every place that reads whether
   * this row actually resolves to an existing Place should check
   * `existingHandle && !nameMatchRejected` (see effectiveHandle below),
   * never `existingHandle` alone -- this field is never set for a "qid"
   * match, which is confident enough not to offer rejecting it. */
  nameMatchRejected: boolean;
  /** User opted this level out of the hierarchy entirely (see issue #14's
   * follow-up: Wikidata's admin levels don't always match the granularity
   * a Gramps tree actually uses -- a "Government Region" the user doesn't
   * track, say). A skipped row is never created/patched and never linked
   * to as a parent; its neighbors connect directly to each other instead,
   * exactly as if this row weren't in the chain at all. Always false for
   * the leaf -- there's nothing to skip *to* past the place being edited. */
  skip: boolean;
}

/** The existing Place this row actually resolves to right now -- null once
 * a "name" match has been rejected (see ChainRow.nameMatchRejected), even
 * though existingHandle itself is left populated so rejecting can be
 * undone. Every "is this row reusing an existing place" check goes through
 * this, not existingHandle directly. */
function effectiveHandle(row: ChainRow): string | null {
  return row.nameMatchRejected ? null : row.existingHandle;
}

/** The languages to name places in, best first: the active place format's
 * language (else the interface language), then every other format's, so
 * each format finds a name in its own language (see placeDisplay.ts's
 * nameAt). */
export function placeNameLanguages(): string[] {
  const { formats, active } = getDisplaySettings().place;
  const ui = getI18nSnapshot().lang.split(/[_-]/)[0].toLowerCase() || "en";
  const languages = [(formats[active] ?? formats[0])?.language.trim() || ui];
  for (const format of formats) {
    const lang = format.language.trim();
    if (lang && !languages.includes(lang)) languages.push(lang);
  }
  return languages;
}

/** A Wikidata label as a Gramps PlaceName. */
function placeName(label: WikidataLabel): Record<string, unknown> {
  return { _class: "PlaceName", value: label.value, lang: label.lang };
}

/** Builds `rows[index]`'s own descriptive title in the active place format,
 * from its label plus every confirmed (non-skipped) ancestor's (Full gives
 * "Marion County, Indiana, United States") -- what the place shows with
 * automatic place titles off, so it reads the same as it would with them
 * on. The hierarchy is Wikidata's, even where a row reuses an existing
 * place. `rows` is root-first (see ChainRow's own doc comment); `index`
 * itself is always kept regardless of its own `skip` (a skipped row is
 * never created, so this is never called for one), only its ancestors are
 * filtered by it. */
function hierarchyTitleUpTo(rows: ChainRow[], index: number): string {
  const kept = rows.slice(0, index + 1).filter((r, i) => i === index || !r.skip);
  const records = new Map<string, PlaceRecord>();
  kept.forEach((r, i) => {
    records.set(String(i), {
      name: { value: r.node.label, lang: r.node.labelLang },
      altNames: r.node.altLabels,
      type: Object.prototype.hasOwnProperty.call(PLACE_TYPE_VALUES, r.typeOverride) ? PLACE_TYPE_VALUES[r.typeOverride] : 0,
      parents: i > 0 ? [{ ref: String(i - 1) }] : [],
    });
  });
  const { formats, active } = getDisplaySettings().place;
  const leaf = String(kept.length - 1);
  return formatPlace((h) => records.get(h), leaf, formats[active] ?? formats[0]) ?? rows[index].node.label;
}

/** Fetches `node`'s Wikidata geoshape (if any), uploads it as a KML Media
 * object, and returns a MediaRef for it -- `undefined` when there's no
 * P3896 claim or the Commons fetch/parse came back empty, same "contributes
 * nothing" fallback as fetchWikidataGeoshape itself. Shared by the ancestor-
 * row loop and the leaf place in handleApply below, so a place gets the
 * same outline/color treatment regardless of which side of the chain it's
 * on. */
async function fetchOutlineMedia(
  token: string,
  node: WikidataPlaceNode,
  typeOverride: string
): Promise<Record<string, unknown> | undefined> {
  if (!node.geoshapeTitle) return undefined;
  const features = await fetchWikidataGeoshape(node.geoshapeTitle);
  if (features.length === 0) return undefined;
  // Same name as the media desc set below -- fetchAllKmlRegions reads a
  // Polygon's `properties.name` as its label (see kmlMedia.ts), and
  // Commons' geoshape data carries no name of its own, so without this the
  // outline shows up unlabeled.
  const color = geoshapeColorFor(typeOverride || node.placeType, node.qid);
  for (const feature of features) {
    feature.properties = { ...feature.properties, name: node.label, color };
  }
  // A map overlay like any other (mapOverlays.ts), described after the
  // place (not e.g. "Alabama outline"): this is what the Media view's list
  // and MediaThumbnail's hover text show, and it should read the same way
  // any other place-named attachment does.
  // The Wikidata item is recorded as the overlay's source, so a later
  // lookup of the same place can tell it already has this outline (see
  // hasWikidataOutline).
  const mediaHandle = await createOverlay(token, features, [], node.label, wikidataItemUrl(node.qid));
  return { _class: "MediaRef", ref: mediaHandle };
}

function wikidataItemUrl(qid: string): string {
  return `https://www.wikidata.org/wiki/${qid}`;
}

/** True when one of `mediaRefs` is already an overlay of `node`'s Wikidata
 * outline, so looking the same place up again doesn't attach a second
 * copy. An outline made by this dialog records its Wikidata item as the
 * overlay's source; an older one (made before that) has no source, so an
 * unsourced overlay named exactly like the place counts too. A media
 * object that can't be read is just not a match. */
async function hasWikidataOutline(
  token: string,
  mediaRefs: { ref?: string }[],
  node: WikidataPlaceNode
): Promise<boolean> {
  if (mediaRefs.length === 0) return false;
  const tagHandle = await findOverlayTagHandle();
  if (!tagHandle) return false;
  const url = wikidataItemUrl(node.qid);
  for (const { ref } of mediaRefs) {
    if (!ref) continue;
    const media = await fetchPlainObject(token, MEDIA_VIEW, ref).catch(() => undefined);
    if (!isOverlay(media, tagHandle)) continue;
    const source = await fetchOverlaySource(ref);
    if (source === url) return true;
    if (!source && (media as { desc?: string }).desc === node.label) return true;
  }
  return false;
}

/** Escapes a Wikidata label for splicing into a query_lang string literal
 * (single-quoted, backslash-escaped -- see
 * gramps-object-query-language/docs/where_expr.md). Labels can contain an
 * apostrophe ("Côte d'Ivoire") that would otherwise end the literal early. */
function escapeQueryLangString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

type Phase =
  | { name: "search" }
  | { name: "resolving" }
  | { name: "confirm"; rows: ChainRow[] }
  | { name: "applying"; rows: ChainRow[] }
  | { name: "error"; message: string };

/** What a caller actually needs once "Apply" has created every new
 * ancestor: the leaf's own coordinates/type guess, its own QID (for the
 * urls-field dedup entry the caller writes), and the handle of whatever
 * now immediately encloses it (new or reused) -- null when the chain
 * turned out to have no parent at all (searching a country itself, say).
 * Deliberately not a ready-made patch: merging this into a place's
 * *existing* urls/placeref_list (rather than overwriting them) needs that
 * place's own current data, which this dialog never has -- see
 * WikidataPlaceLookupButton below, the thing that actually holds it. */
export interface WikidataLookupResult {
  qid: string;
  /** The leaf's own name -- just its label, never the hierarchy, since
   * automatic place titles append the enclosing places themselves. */
  label: string;
  labelLang: string;
  /** The leaf's labels in the place formats' other languages. */
  altNames: WikidataLabel[];
  /** The leaf's title in the active place format, over every confirmed
   * row (Full gives "Indianapolis, Marion County, Indiana, United States")
   * -- see hierarchyTitleUpTo. Not affected by a row being reused vs newly
   * created (an existing ancestor's own *title* may differ, but this is
   * about naming the place being edited, not describing what got created).
   * Used as the title when the place being edited doesn't already have
   * one -- see WikidataPlaceLookupButton. */
  hierarchyTitle: string;
  lat: number | null;
  long: number | null;
  placeType: string | null;
  parentHandle: string | null;
  /** A just-uploaded MediaRef for the leaf's own Wikidata outline, or null
   * when it has none (no P3896 claim, a failed/empty Commons fetch, or the
   * "Fetch place outlines" checkbox was off). Unlike an ancestor's own
   * outline (attached inline above, since that place is created right
   * here), the leaf isn't created/patched by this dialog at all -- see
   * ChainRow.isLeaf -- so the caller (WikidataPlaceLookupButton) has to
   * merge this into the place's own media_list itself, once that place's
   * handle actually exists. */
  mediaRef: Record<string, unknown> | null;
  /** The user ticked "Replace the name" on the confirm screen: the place's
   * existing name (and title) give way to Wikidata's, the old name kept as
   * an alternative name. Without it an existing name is never touched. */
  replaceName?: boolean;
}

interface WikidataPlaceLookupDialogProps {
  opened: boolean;
  onClose: () => void;
  stackId: string;
  /** Only meaningful for a caller *outside* the app's Modal.Stack (e.g.
   * MapItemEditorDialog.tsx, which stacks its own nested modals by a
   * plain manual `zIndex` bump, not `stackId`/Modal.Stack -- confirmed
   * safe to pass both props at once: Mantine's Modal only ever reads
   * `stackId` through `useModalStackContext()`, which is `null` outside a
   * real `<Modal.Stack>`, so `stackId` here is simply ignored and this
   * `zIndex` wins). Every ObjectEditDialog.tsx/PlaceEditDialog.tsx caller
   * leaves this unset and relies on `stackId` instead, same as every
   * other Modal.Stack member in this app. */
  zIndex?: number;
  /** Pre-fills the search box with the place's own current title, if any
   * -- most lookups start from a name already typed into the place being
   * edited, not a blank search. */
  initialQuery: string;
  /** The place's own current name, if it has one -- when it differs from
   * the picked place's Wikidata label, the confirm screen offers to
   * replace it (see WikidataLookupResult.replaceName). */
  currentName?: string;
  /** The place's own current media_list, if any -- an outline of the
   * picked item already in it isn't fetched again. */
  existingMedia?: { ref?: string }[];
  /** The place's current enclosing places (its placeref_list refs), if it
   * has any -- they and their own parents are tried first when matching
   * the Wikidata hierarchy to places already in the tree. */
  parentHandles?: string[];
  onApply: (result: WikidataLookupResult) => void;
}

/** An enclosing place of the one being looked up, with every name it goes by. */
interface AncestorPlace {
  handle: string;
  title: string;
  names: string[];
}

/** How far up an existing hierarchy to look; deeper than any real one. */
const MAX_ANCESTOR_DEPTH = 10;

/** The enclosing places above `startHandles`, nearest first, following
 * every parent (a place can have several, e.g. over different periods).
 * A place that can't be fetched is skipped rather than failing the lookup. */
async function fetchAncestorPlaces(token: string, startHandles: string[]): Promise<AncestorPlace[]> {
  const out: AncestorPlace[] = [];
  const seen = new Set<string>();
  let level = startHandles;
  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH && level.length > 0; depth++) {
    const next: string[] = [];
    for (const handle of level) {
      if (seen.has(handle)) continue;
      seen.add(handle);
      let place: Record<string, unknown>;
      try {
        place = await fetchPlainObject(token, PLACE_VIEW, handle);
      } catch {
        continue;
      }
      const name = (place.name as { value?: string } | undefined)?.value ?? "";
      const altNames = ((place.alt_names as { value?: string }[] | undefined) ?? []).map((n) => n.value ?? "");
      out.push({ handle, title: (place.title as string | undefined) || name, names: [name, ...altNames].filter(Boolean) });
      for (const ref of (place.placeref_list as { ref?: string }[] | undefined) ?? []) {
        if (ref.ref) next.push(ref.ref);
      }
    }
    level = next;
  }
  return out;
}

export function WikidataPlaceLookupDialog({
  opened, onClose, stackId, zIndex, initialQuery, currentName = "", existingMedia, parentHandles = [], onApply,
}: WikidataPlaceLookupDialogProps) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<WikidataSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  // Where "More results" continues from (null: Wikidata has no more), and
  // the term those results belong to, so a page that lands after the query
  // changed is dropped instead of mixed into the new results.
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchedTerm = useRef("");
  // Non-place matches (people, films, surnames) are hidden unless asked
  // for; reset with every new search.
  const [showNonPlaces, setShowNonPlaces] = useState(false);
  // True when the results came from the full-text fallback
  // (searchWikidataPlaces) because no name started with the query; "More
  // results" then pages that search instead.
  const [fullText, setFullText] = useState(false);
  const [phase, setPhase] = useState<Phase>({ name: "search" });
  // A picked disambiguation page's candidates, shown in place of the
  // search results until "Back to results" or the query changes -- kept
  // across a pick's confirm screen so its Back returns to this list.
  const [disambiguation, setDisambiguation] = useState<WikidataDisambiguation | null>(null);
  // The hit being checked for a disambiguation page, before its chain walk.
  const [pickingQid, setPickingQid] = useState<string | null>(null);
  // Default on (see the plan's geoshape follow-up: most people adding a
  // place from Wikidata will want its outline too) -- applies to every
  // newly-created row in the confirmed chain, not reused/"Existing" ones
  // (see handleApply).
  const [fetchOutlines, setFetchOutlines] = useState(true);
  // Off by default: an existing name may be deliberately different from
  // Wikidata's ("Grandma's farm near Indianapolis").
  const [replaceName, setReplaceName] = useState(false);

  // Every open starts fresh -- resuming mid-resolve or on an already-
  // decided confirm screen from a previous open would be confusing, and
  // nothing here is worth remembering across opens the way an edit
  // draft's own fields are (this dialog holds no persistent state of its
  // own at all; see draftStack.ts's DraftEntry for what does).
  useEffect(() => {
    if (opened) {
      setQuery(initialQuery);
      setResults([]);
      setDisambiguation(null);
      setPickingQid(null);
      setPhase({ name: "search" });
      setFetchOutlines(true);
      setReplaceName(false);
    }
  }, [opened, initialQuery]);

  // A new search leaves any disambiguation page's list.
  useEffect(() => {
    setDisambiguation(null);
  }, [query]);

  // `opened` is a dependency so the initial query (the place's current
  // name) is searched on open: the dialog stays mounted while closed, so
  // `query` already equals `initialQuery` and wouldn't change on its own.
  useEffect(() => {
    if (!opened || phase.name !== "search") return;
    const term = query.trim();
    searchedTerm.current = term;
    setShowNonPlaces(false);
    setFullText(false);
    setNextOffset(null);
    setLoadingMore(false);
    if (term.length < MIN_SEARCH_LENGTH) {
      setResults([]);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setSearching(true);
    const language = placeNameLanguages()[0];
    const search = async () => {
      const page = await searchWikidata(term, controller.signal, language);
      // Nothing that's a place starts with what was typed (e.g. "Hamilton
      // Indiana", where only "Hamilton, Indiana" is a name): search
      // descriptions too, places only. A Q-number never needs this.
      // Outside English, descriptions can't be judged (see isLikelyPlace), so
      // only an empty result falls back.
      const english = language.toLowerCase().startsWith("en");
      const anyPlace = english
        ? page.results.some((hit) => isLikelyPlace(hit) !== false)
        : page.results.length > 0;
      if (!anyPlace && !/^Q\d+$/i.test(term)) {
        const places = await searchWikidataPlaces(term, controller.signal, language);
        if (places.results.length > 0) return { page: places, fullText: true };
      }
      return { page, fullText: false };
    };
    const timer = setTimeout(() => {
      search()
        .then(({ page, fullText }) => {
          if (cancelled) return;
          setResults(rankWikidataResults(page.results, term));
          setNextOffset(page.nextOffset);
          setFullText(fullText);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [opened, query, phase.name]);

  async function handlePick(qid: string) {
    // A disambiguation page has no place to walk up from; list the places
    // its Wikipedia page points to instead. The entity this fetches is
    // cached, so the chain walk below doesn't fetch it again.
    const term = searchedTerm.current;
    setPickingQid(qid);
    let candidates: WikidataDisambiguation | null;
    try {
      candidates = await fetchDisambiguationCandidates(qid, placeNameLanguages());
    } catch (err: any) {
      setPickingQid(null);
      setPhase({ name: "error", message: err.message ?? String(err) });
      return;
    }
    setPickingQid(null);
    if (searchedTerm.current !== term) return; // the query changed meanwhile
    if (candidates) {
      setShowNonPlaces(false);
      setDisambiguation(candidates);
      return;
    }
    setPhase({ name: "resolving" });
    try {
      const chain = await fetchWikidataChain(qid, undefined, placeNameLanguages()); // leaf-first
      const token = await getToken();
      // The place's own current enclosing places: when one of them has a
      // Wikidata level's name, that's almost certainly the same place (KY
      // above LaRue County is Kentucky), a far better guess than the first
      // place anywhere in the tree with that name.
      const ancestors = await fetchAncestorPlaces(token, parentHandles);
      // One existing place stands for at most one level of the chain.
      const used = new Set<string>();
      const rows: ChainRow[] = [];
      for (let i = chain.length - 1; i >= 0; i--) {
        const node = chain[i];
        const isLeaf = i === 0;
        let existingHandle: string | null = null;
        let existingTitle: string | null = null;
        let matchedBy: "qid" | "name" | null = null;
        if (!isLeaf) {
          // Verified query (see the plan): urls isn't a registered
          // query_lang collection, so this resolves as a plain JSON-path
          // field -- like() forces a TEXT extraction regardless, and both
          // SQLite/PostgreSQL render the whole urls array as JSON text on
          // that path, so this substring-matches the QID inside it.
          const qidWhereExpr = `like(urls, '%wikidata.org/wiki/${node.qid}%')`;
          const { page } = await fetchPage(PLACE_VIEW, token, null, false, qidWhereExpr, PLACE_VIEW.orderBy, 1);
          const match = page.items[0];
          if (match) {
            existingHandle = match.handle;
            existingTitle = (match.title as string | undefined) ?? node.label;
            matchedBy = "qid";
          } else {
            // Fallback for a hierarchy that predates this feature: nothing
            // has ever been QID-tagged, so the query above always misses
            // even when the place already exists (see issue #14). Compared
            // against the level's label in every language fetched and its
            // Wikidata aliases ("KY", "USA"), since a tree often names a
            // place by an abbreviation. A guess, not a certainty, so it's
            // surfaced as "possible", not "existing".
            const names = [node.label, ...node.altLabels.map((l) => l.value), ...node.aliases];
            const wanted = new Set(names.map(normalizePlaceName).filter(Boolean));
            // First the place's own enclosing places, by name or any
            // alternative name, ignoring case and punctuation...
            const ancestor = ancestors.find(
              (a) => !used.has(a.handle) && a.names.some((n) => wanted.has(normalizePlaceName(n)))
            );
            if (ancestor) {
              existingHandle = ancestor.handle;
              existingTitle = ancestor.title || node.label;
              matchedBy = "name";
            } else {
              // ...then anywhere in the tree. name.value holds just the
              // place's own name (not the hierarchical title -- see
              // PLACE_VIEW's own title/name split in views.ts). This one
              // is an exact match: the server can't compare names loosely.
              const nameWhereExpr = names
                .map((label) => `name.value == '${escapeQueryLangString(label)}'`)
                .join(" or ");
              const { page: namePage } = await fetchPage(PLACE_VIEW, token, null, false, nameWhereExpr, PLACE_VIEW.orderBy, 10);
              const nameMatch = namePage.items.find((item) => !used.has(item.handle));
              if (nameMatch) {
                existingHandle = nameMatch.handle;
                existingTitle = (nameMatch.title as string | undefined) ?? node.label;
                matchedBy = "name";
              }
            }
          }
          if (existingHandle) used.add(existingHandle);
        }
        rows.push({
          node, isLeaf, typeOverride: node.placeType ?? "", existingHandle, existingTitle, matchedBy,
          nameMatchRejected: false, skip: false,
        });
      }
      setPhase({ name: "confirm", rows });
    } catch (err: any) {
      setPhase({ name: "error", message: err.message ?? String(err) });
    }
  }

  function updateRow(index: number, patch: Partial<ChainRow>) {
    setPhase((prev) => {
      if (prev.name !== "confirm") return prev;
      const rows = prev.rows.map((r, i) => (i === index ? { ...r, ...patch } : r));
      return { name: "confirm", rows };
    });
  }

  async function handleApply(rows: ChainRow[]) {
    setPhase({ name: "applying", rows });
    try {
      const token = await getToken();
      const objects: Record<string, unknown>[] = [];
      let parentHandle: string | null = null;
      let createdAny = false;
      // Every existing place actually resolved in this chain (whichever
      // rows a skip didn't remove or a rejected name match didn't disown --
      // see effectiveHandle) -- any PlaceRef among these still on a kept
      // row once the walk below is done is necessarily a stale link to a
      // level this confirmed hierarchy no longer routes through (skipped,
      // or superseded by a newly inserted level), and gets swapped for the
      // one it actually precedes now. A place's PlaceRef to something
      // *outside* this chain is left alone -- it's none of this dialog's
      // business.
      const chainHandles = new Set(
        rows.filter((r) => !r.isLeaf).map((r) => effectiveHandle(r)).filter((h): h is string => h != null)
      );
      // What each kept (non-skipped) existing row's placeref_list should
      // resolve to, recorded during the same root-first walk that decides
      // what to create -- applied in a second pass below, once every
      // newly created ancestor is guaranteed to exist server-side (a
      // patch may need to reference a handle that's still only a pending
      // entry in `objects` at the point its own row is visited).
      const reconcile: { handle: string; correctParent: string | null; addQid?: string }[] = [];
      // Root-first order (see ChainRow's own doc comment) is exactly
      // creation order: each new row's placeref_list can point at the
      // previous row's handle -- reused or just-minted -- because that
      // one is always already in `objects` (or already exists) by the
      // time this row is built. Stops before the leaf: that place already
      // exists (or is still an in-progress draft) and is never created
      // here, only patched via the result handed back below.
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const row = rows[rowIndex];
        if (row.isLeaf) break;
        if (row.skip) continue; // excluded entirely -- see ChainRow.skip
        const reusedHandle = effectiveHandle(row);
        if (reusedHandle) {
          const entry: (typeof reconcile)[number] = { handle: reusedHandle, correctParent: parentHandle };
          if (row.matchedBy === "name") {
            // Backfill the QID onto the reused place so the *next* lookup
            // finds it via the confident "qid" match instead of falling
            // back to this same name guess again (see ChainRow.matchedBy
            // and issue #14) -- self-healing dedup, one confirmed row at a
            // time.
            entry.addQid = row.node.qid;
          }
          reconcile.push(entry);
          parentHandle = reusedHandle;
          continue;
        }
        const handle = createHandle();
        // Best-effort, v1-scoped to newly-created rows only (see the plan's
        // geoshape follow-up: retrofitting outlines onto a reused/existing
        // place is a bigger, separate decision) -- a missing P3896 claim or
        // a failed Commons fetch just means no media_list entry, same as
        // any other "contributes nothing" fallback in this dialog.
        const outlineMedia = fetchOutlines ? await fetchOutlineMedia(token, row.node, row.typeOverride) : undefined;
        const mediaList = outlineMedia ? [outlineMedia] : undefined;
        objects.push({
          _class: "Place",
          handle,
          // The descriptive title includes this row's confirmed ancestors
          // (e.g. "Marion County, Indiana, United States"), same as the
          // leaf's own hierarchyTitle below -- name.value stays the bare
          // label alone, matching what the name-match dedup query above
          // (`name.value == node.label`) expects a future lookup to find.
          title: hierarchyTitleUpTo(rows, rowIndex),
          name: placeName({ value: row.node.label, lang: row.node.labelLang }),
          alt_names: row.node.altLabels.length ? row.node.altLabels.map(placeName) : undefined,
          lat: row.node.lat != null ? String(row.node.lat) : undefined,
          long: row.node.long != null ? String(row.node.long) : undefined,
          place_type: row.typeOverride || undefined,
          urls: [{ _class: "Url", path: `https://www.wikidata.org/wiki/${row.node.qid}`, desc: "", type: "Wikidata" }],
          placeref_list: parentHandle ? [{ _class: "PlaceRef", ref: parentHandle }] : undefined,
          media_list: mediaList,
        });
        parentHandle = handle;
        createdAny = true;
      }
      if (objects.length > 0) {
        await createObjects(token, objects);
      }
      // Fetch-then-merge, not overwrite: each patched place's urls/
      // placeref_list may already hold unrelated entries.
      for (const entry of reconcile) {
        const existing = await fetchPlainObject(token, PLACE_VIEW, entry.handle);
        const update: Record<string, unknown> = { ...existing };
        let changed = false;
        if (entry.addQid) {
          const wikidataUrl = `https://www.wikidata.org/wiki/${entry.addQid}`;
          const existingUrls = (existing.urls as { path?: string }[] | undefined) ?? [];
          if (!existingUrls.some((u) => u.path === wikidataUrl)) {
            update.urls = [...existingUrls, { _class: "Url", path: wikidataUrl, desc: "", type: "Wikidata" }];
            changed = true;
          }
        }
        const refs = (existing.placeref_list as { _class?: string; ref?: string }[] | undefined) ?? [];
        const kept = refs.filter((r) => r.ref === entry.correctParent || !chainHandles.has(r.ref ?? ""));
        // The confirmed parent goes first: titles follow the first undated
        // enclosing place, so an unrelated one kept from before (a county
        // also linked to the wrong state, say) would otherwise still win.
        // Others are kept after it, not dropped -- they may be deliberate
        // (a dated boundary change).
        let nextRefs = kept;
        if (entry.correctParent) {
          const parentRef = kept.find((r) => r.ref === entry.correctParent) ?? { _class: "PlaceRef", ref: entry.correctParent };
          nextRefs = [parentRef, ...kept.filter((r) => r !== parentRef)];
        }
        if (JSON.stringify(nextRefs) !== JSON.stringify(refs)) {
          update.placeref_list = nextRefs;
          changed = true;
        }
        if (changed) await updateObject(token, PLACE_VIEW, entry.handle, update);
      }
      if (createdAny) getViewStore("place").requeryDebounced();

      const leaf = rows.find((r) => r.isLeaf);
      if (leaf) {
        const hierarchyTitle = hierarchyTitleUpTo(rows, rows.length - 1);
        // The leaf itself is never created/patched above (see ChainRow.isLeaf's
        // own doc comment -- it's the caller's own draft/existing place), so
        // its own outline -- if it has one -- has to be fetched here instead
        // and handed back for the caller to attach once that place's handle
        // actually exists (see WikidataLookupResult.mediaRef).
        const mediaRef =
          fetchOutlines && !(await hasWikidataOutline(token, existingMedia ?? [], leaf.node))
            ? ((await fetchOutlineMedia(token, leaf.node, leaf.typeOverride)) ?? null)
            : null;
        onApply({
          qid: leaf.node.qid,
          label: leaf.node.label,
          labelLang: leaf.node.labelLang,
          altNames: leaf.node.altLabels,
          hierarchyTitle,
          lat: leaf.node.lat,
          long: leaf.node.long,
          placeType: leaf.typeOverride || null,
          parentHandle,
          mediaRef,
          replaceName: replaceName && currentName.trim() !== "" && currentName.trim() !== leaf.node.label,
        });
      }
      onClose();
    } catch (err: any) {
      setPhase({ name: "error", message: err.message ?? String(err) });
    }
  }

  /** Fetches the next page and re-ranks it together with what's already
   * shown, skipping any QID already listed. */
  const handleMoreResults = () => {
    const term = searchedTerm.current;
    if (nextOffset == null || loadingMore) return;
    setLoadingMore(true);
    (fullText ? searchWikidataPlaces : searchWikidata)(term, undefined, placeNameLanguages()[0], nextOffset)
      .then((page) => {
        if (searchedTerm.current !== term) return;
        setResults((prev) => {
          const seen = new Set(prev.map((hit) => hit.qid));
          return rankWikidataResults([...prev, ...page.results.filter((hit) => !seen.has(hit.qid))], term);
        });
        setNextOffset(page.nextOffset);
      })
      .catch(() => {
        // Keep what's shown; the button stays so it can be retried.
      })
      .finally(() => {
        if (searchedTerm.current === term) setLoadingMore(false);
      });
  };

  // Only English descriptions can be told apart (see isLikelyPlace); in any
  // other search language nothing is hidden.
  const canHideNonPlaces = (placeNameLanguages()[0] ?? "en").toLowerCase().startsWith("en");
  // Full-text results are all places already (they have coordinates), even
  // ones whose description doesn't read like it.
  // A disambiguation page's own candidates are read from Wikipedia links,
  // so they get the same place filter as a name search.
  const listed = disambiguation ? disambiguation.results : results;
  // Disambiguation pages always show: picking one lists its places.
  const shownResults = canHideNonPlaces && !showNonPlaces && (disambiguation || !fullText)
    ? listed.filter((hit) => hit.isDisambiguation || isLikelyPlace(hit) !== false)
    : listed;
  const hiddenCount = listed.length - shownResults.length;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("Look up on Wikidata")}
      stackId={stackId}
      zIndex={zIndex}
      size="lg"
    >
      <Stack gap="md">
        {phase.name === "search" && (
          <>
            <TextInput
              label={t("Place name")}
              placeholder={t("e.g. Indianapolis")}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              rightSection={searching ? <Loader size="xs" /> : null}
              data-autofocus
            />
            {disambiguation && (
              <Group justify="space-between" gap="xs" wrap="nowrap" align="flex-start">
                <Text size="xs" c="dimmed">
                  {t("\u201c%s\u201d is a disambiguation page. These are the places its Wikipedia page lists.").replace("%s", disambiguation.label)}{" "}
                  <Anchor href={disambiguation.pageUrl} target="_blank" rel="noopener noreferrer" size="xs">{t("Open page")}</Anchor>
                </Text>
                <Button size="compact-xs" variant="subtle" onClick={() => setDisambiguation(null)} style={{ flexShrink: 0 }}>
                  {t("Back to results")}
                </Button>
              </Group>
            )}
            {!disambiguation && fullText && shownResults.length > 0 && (
              <Text size="xs" c="dimmed">
                {t("No place name starts with \u201c%s\u201d, so these are places whose name or description mention those words.").replace("%s", searchedTerm.current)}
              </Text>
            )}
            {shownResults.length > 0 && (
              <ScrollArea.Autosize mah={300} type="auto">
                <Stack gap={4}>
                  {shownResults.map((hit) => (
                    <Button
                      key={hit.qid}
                      variant="default"
                      justify="flex-start"
                      fullWidth
                      onClick={() => handlePick(hit.qid)}
                      loading={pickingQid === hit.qid}
                      disabled={pickingQid != null && pickingQid !== hit.qid}
                      styles={{ label: { whiteSpace: "normal", textAlign: "left" } }}
                    >
                      <Stack gap={0} align="flex-start">
                        <Group gap={6} wrap="nowrap">
                          <Text size="sm" fw={500}>{hit.label}</Text>
                          {hit.isDisambiguation && (
                            <Badge size="xs" color="gray" variant="light">{t("Disambiguation")}</Badge>
                          )}
                        </Group>
                        {hit.description && <Text size="xs" c="dimmed">{hit.description}</Text>}
                      </Stack>
                    </Button>
                  ))}
                </Stack>
              </ScrollArea.Autosize>
            )}
            {listed.length > 0 && (
              <Group justify="space-between" gap="xs">
                <Group gap={4}>
                  <Text size="xs" c="dimmed">
                    {shownResults.length === 0
                      ? t("No places among %s matches").replace("%s", listed.length.toLocaleString())
                      : t("%s matches, most relevant first").replace("%s", shownResults.length.toLocaleString())}
                  </Text>
                  {hiddenCount > 0 && (
                    <Button size="compact-xs" variant="subtle" onClick={() => setShowNonPlaces(true)}>
                      {t("Show %s non-places").replace("%s", hiddenCount.toLocaleString())}
                    </Button>
                  )}
                  {showNonPlaces && (
                    <Button size="compact-xs" variant="subtle" onClick={() => setShowNonPlaces(false)}>
                      {t("Hide non-places")}
                    </Button>
                  )}
                </Group>
                {!disambiguation && nextOffset != null && (
                  <Button size="xs" variant="subtle" onClick={handleMoreResults} loading={loadingMore}>
                    {t("More results")}
                  </Button>
                )}
              </Group>
            )}
            {disambiguation && listed.length === 0 && (
              <Text size="xs" c="dimmed">{t("Its Wikipedia page links to no other articles with Wikidata items.")}</Text>
            )}
            {!disambiguation && results.length === 0 && !searching && query.trim().length >= MIN_SEARCH_LENGTH && (
              <Text size="xs" c="dimmed">{t("No matches")}</Text>
            )}
          </>
        )}

        {phase.name === "resolving" && (
          <Group justify="center" py="md">
            <Loader size="sm" />
            <Text size="sm" c="dimmed">{t("Walking Wikidata's location hierarchy…")}</Text>
          </Group>
        )}

        {(phase.name === "confirm" || phase.name === "applying") && (
          <>
            <Text size="xs" c="dimmed">
              {t("This is the whole hierarchy Wikidata reports, root to leaf. Places marked \"Existing\" are reused, not duplicated; a \"Possible match\" is a same-name guess -- check it before applying. Any level can be skipped -- the levels around it connect directly instead. Fix a type guess below if it's wrong.")}
            </Text>
            <Stack gap="xs">
              {phase.rows.map((row, i) => (
                <Group key={row.node.qid} wrap="nowrap" gap="sm" style={row.skip ? { opacity: 0.5 } : undefined}>
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Group gap={6} wrap="nowrap">
                      <Text size="sm" fw={row.isLeaf ? 700 : 500} style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        {row.node.label}
                      </Text>
                      {row.isLeaf ? (
                        <Badge size="xs" color="blue" variant="light">{t("This place")}</Badge>
                      ) : row.skip ? (
                        <Badge size="xs" color="gray" variant="light">{t("Skipped")}</Badge>
                      ) : row.matchedBy === "qid" ? (
                        <Badge size="xs" color="teal" variant="light">{t("Existing")}</Badge>
                      ) : row.matchedBy === "name" && !row.nameMatchRejected ? (
                        <Badge size="xs" color="yellow" variant="light">{t("Possible match")}</Badge>
                      ) : (
                        <Badge size="xs" color="green" variant="light">{t("New")}</Badge>
                      )}
                    </Group>
                    {!row.skip && effectiveHandle(row) && row.existingTitle && row.existingTitle !== row.node.label && (
                      <Text size="xs" c="dimmed">{t("Matches existing place")}: {row.existingTitle}</Text>
                    )}
                    {/* Two independent per-row choices -- reject a
                     * name-only match, and skip a level entirely -- each
                     * its own checkbox (not a sentence-embedded link) so
                     * it reads as a toggle, not prose to parse, and indented
                     * under the row it applies to so it's clearly not a
                     * third badge state. */}
                    <Stack gap={4} pl="sm" mt={4}>
                      {row.matchedBy === "name" && (
                        <Checkbox
                          size="xs"
                          label={t("Incorrect match, create a new one")}
                          checked={row.nameMatchRejected}
                          onChange={(e) => updateRow(i, { nameMatchRejected: e.currentTarget.checked })}
                        />
                      )}
                      {/* Independent of the match choice above -- skipping
                       * works the same whether this row is New, a
                       * confirmed Existing place, or a Possible match:
                       * whatever it currently resolves to (see
                       * effectiveHandle) is left completely untouched, and
                       * its neighbors connect directly to each other (see
                       * handleApply's chainHandles-based reconciliation). */}
                      {!row.isLeaf && (
                        <Checkbox
                          size="xs"
                          label={t("Skip this level -- connect around it")}
                          checked={row.skip}
                          onChange={(e) => updateRow(i, { skip: e.currentTarget.checked })}
                        />
                      )}
                      {row.isLeaf && currentName.trim() !== "" && currentName.trim() !== row.node.label && (
                        <Checkbox
                          size="xs"
                          label={t("Replace the name \"%s\" with \"%s\"").replace("%s", currentName.trim()).replace("%s", row.node.label)}
                          checked={replaceName}
                          disabled={phase.name === "applying"}
                          onChange={(e) => setReplaceName(e.currentTarget.checked)}
                        />
                      )}
                    </Stack>
                  </Stack>
                  <GrampsTypeInput
                    kind="place_types"
                    size="xs"
                    value={row.typeOverride}
                    disabled={row.skip || (!row.isLeaf && Boolean(effectiveHandle(row)))}
                    onChange={(v) => updateRow(i, { typeOverride: v })}
                    style={{ width: 160 }}
                  />
                </Group>
              ))}
            </Stack>
            <Checkbox
              label={t("Fetch place outlines from Wikidata (when available)")}
              checked={fetchOutlines}
              onChange={(e) => setFetchOutlines(e.currentTarget.checked)}
              disabled={phase.name === "applying"}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPhase({ name: "search" })} disabled={phase.name === "applying"}>
                {t("Back")}
              </Button>
              <Button onClick={() => handleApply(phase.rows)} loading={phase.name === "applying"}>
                {t("Apply")}
              </Button>
            </Group>
          </>
        )}

        {phase.name === "error" && (
          <>
            <Alert color="red" title={t("Wikidata lookup failed")}>{phase.message}</Alert>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPhase({ name: "search" })}>{t("Try again")}</Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}

/** Merges a completed Wikidata lookup into a Place draft's own `data`,
 * folding in whatever it already has (an existing title is kept, not
 * overwritten; urls/placeref_list/media_list are appended-to and deduped,
 * not replaced) -- shared by WikidataPlaceLookupButton (enriching a place
 * that already has its own data) and NewPlaceChoice (a still-blank one, so
 * every dedup check below is a no-op there, but it's the same merge either
 * way). See WikidataLookupResult's own doc comments for what each field
 * means. */
export function applyWikidataLookupResult(
  data: Record<string, unknown>,
  result: WikidataLookupResult
): Record<string, unknown> {
  const name = (data.name ?? {}) as Record<string, unknown>;
  const currentTitle = (name.value as string | undefined) ?? (data.title as string | undefined) ?? "";
  const wikidataUrl = `https://www.wikidata.org/wiki/${result.qid}`;
  const existingUrls = ((data.urls as { path?: string }[] | undefined) ?? []).filter(
    (u) => u.path !== wikidataUrl
  );
  const existingRefs = (data.placeref_list as { ref?: string }[] | undefined) ?? [];
  const existingMedia = (data.media_list as { ref?: string }[] | undefined) ?? [];
  const oldValue = ((name.value as string | undefined) ?? "").trim();
  const setName = !currentTitle.trim() || Boolean(result.replaceName);
  let existingAltNames = (data.alt_names as Record<string, unknown>[] | undefined) ?? [];
  // A replaced name isn't lost: it stays on as an alternative name (unless
  // one with that same value is already there).
  if (result.replaceName && oldValue && oldValue !== result.label && !existingAltNames.some((n) => n.value === oldValue)) {
    existingAltNames = [...existingAltNames, { _class: "PlaceName", ...name }];
  }
  // A replacing name takes the replaced one's language (usually blank), not
  // Wikidata's: the old name stays on as an alternative in that language,
  // and a title picks the first name in the place format's language
  // (placeDisplay.ts nameAt, as Gramps does) -- a new "en" name behind an
  // old "" one would leave titles showing the old name. Wikidata's label
  // is kept in its own language as an alternative instead.
  const replacing = Boolean(result.replaceName) && oldValue !== "";
  const newNameLang = replacing ? ((name.lang as string | undefined) ?? "") : result.labelLang;
  // A language the place already has a name in keeps it.
  const primaryLang = setName ? newNameLang : name.lang;
  const namedLangs = new Set([primaryLang, ...existingAltNames.map((n) => n.lang)].map((l) => (l as string | undefined) ?? ""));
  const wikidataLabels = replacing ? [{ value: result.label, lang: result.labelLang }, ...result.altNames] : result.altNames;
  const newAltNames: Record<string, unknown>[] = [];
  for (const l of wikidataLabels) {
    if (namedLangs.has(l.lang)) continue;
    namedLangs.add(l.lang);
    newAltNames.push(placeName(l));
  }
  const altNamesChanged = newAltNames.length > 0 || existingAltNames !== data.alt_names;
  return {
    // Only filled in when there's no title yet -- the common case this
    // bug report came from (a brand-new place, blank title, searched
    // straight from "Look up on Wikidata…"). A place that already has its
    // own title (possibly deliberately different from Wikidata's own label
    // -- "Grandma's farm near Indianapolis") keeps it; this feature only
    // ever adds lat/long/hierarchy on top of an existing title, never
    // overwrites one. The name is the bare label: automatic place titles
    // add the enclosing places from placeref_list themselves. The one
    // exception is an explicit "Replace the name" (result.replaceName).
    ...(setName
      ? {
          title: result.hierarchyTitle,
          name: { _class: "PlaceName", ...name, value: result.label, lang: newNameLang },
        }
      : {}),
    alt_names: altNamesChanged ? [...existingAltNames, ...newAltNames] : data.alt_names,
    lat: result.lat != null ? String(result.lat) : data.lat,
    long: result.long != null ? String(result.long) : data.long,
    place_type: result.placeType ?? data.place_type,
    urls: [...existingUrls, { _class: "Url", path: wikidataUrl, desc: "", type: "Wikidata" }],
    // Deduped the same way existingUrls is above: re-running this lookup
    // on a place that's already enclosed by parentHandle (the common case
    // once a hierarchy's ancestors are QID-tagged -- see
    // WikidataPlaceLookupDialog's self-healing backfill) must not pile up
    // a second, redundant PlaceRef to it.
    placeref_list:
      result.parentHandle && !existingRefs.some((r) => r.ref === result.parentHandle)
        ? [...existingRefs, { _class: "PlaceRef", ref: result.parentHandle }]
        : existingRefs,
    // Same dedup reasoning as urls/placeref_list above -- re-running the
    // lookup on a place that already got its outline attached must not
    // pile up a second copy of it.
    media_list:
      result.mediaRef && !existingMedia.some((m) => m.ref === (result.mediaRef as { ref?: string }).ref)
        ? [...existingMedia, result.mediaRef]
        : data.media_list,
  };
}

interface WikidataPlaceLookupButtonProps {
  stackId: string;
  /** See WikidataPlaceLookupDialogProps.zIndex's own doc comment -- only
   * needed by a caller outside the app's Modal.Stack. */
  zIndex?: number;
  data: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}

/** Drop-in "Look up on Wikidata…" button + dialog, wired to a Place
 * draft's own `data`/`onChange` -- for *enriching* a place that already has
 * its own data (an already-saved place being re-edited, or MapItemEditorDialog's
 * "Create a new place" mini form, which never shows NewPlaceChoice's
 * up-front choice since it's a single-purpose dialog to begin with). A
 * brand-new Place created via ObjectEditDialog.tsx/PlaceEditDialog.tsx
 * instead starts at NewPlaceChoice below, which shares this same dialog and
 * merge logic (applyWikidataLookupResult) but offers "Add manually" as its
 * other option -- see feedback the button being just the first of several
 * manual-entry fields made "look up on Wikidata" read as one more field to
 * fill in, not an alternative to filling them in by hand. */
export function WikidataPlaceLookupButton({ stackId, zIndex, data, onChange }: WikidataPlaceLookupButtonProps) {
  const [opened, setOpened] = useState(false);
  const name = (data.name ?? {}) as Record<string, unknown>;
  const currentTitle = (name.value as string | undefined) ?? (data.title as string | undefined) ?? "";

  return (
    <>
      <Button variant="default" size="xs" onClick={() => setOpened(true)}>
        {t("Look up on Wikidata…")}
      </Button>
      <WikidataPlaceLookupDialog
        opened={opened}
        onClose={() => setOpened(false)}
        stackId={stackId}
        zIndex={zIndex}
        initialQuery={currentTitle}
        currentName={currentTitle}
        existingMedia={data.media_list as { ref?: string }[] | undefined}
        parentHandles={((data.placeref_list as { ref?: string }[] | undefined) ?? []).flatMap((r) => (r.ref ? [r.ref] : []))}
        onApply={(result) => onChange(applyWikidataLookupResult(data, result))}
      />
    </>
  );
}

interface NewPlaceChoiceProps {
  stackId: string;
  /** See WikidataPlaceLookupDialogProps.zIndex's own doc comment -- only
   * needed by a caller outside the app's Modal.Stack. */
  zIndex?: number;
  onChange: (patch: Record<string, unknown>) => void;
  /** Fired once the choice is made -- "Add manually" fires it immediately
   * (there's nothing left for this component to do), a Wikidata Apply
   * fires it right after the onChange patch above so the caller can drop
   * back to its normal field form already showing the resolved data. Not
   * fired on a plain dialog close with no Apply -- the caller stays on
   * this same choice screen so the user can pick the other option instead
   * of the dialog just silently vanishing. */
  onResolved: () => void;
}

/** The "how do you want to add this place?" screen a brand-new Place
 * starts on, replacing WikidataPlaceLookupButton's plain button for that
 * one case -- see its own doc comment for why. Always for a still-blank
 * draft, so applyWikidataLookupResult is always called against `{}`: there
 * is nothing yet to keep/dedupe against. */
export function NewPlaceChoice({ stackId, zIndex, onChange, onResolved }: NewPlaceChoiceProps) {
  const [opened, setOpened] = useState(false);
  // An Apply used to call onChange()/onResolved() in the very same tick as
  // closing this dialog (setOpened(false)). That's two independent problems
  // batched into one commit:
  //  1. onChange() patches the *parent* draft's title/name -- which flips
  //     ObjectEditDialog's own placeTitleBlank to false immediately, and
  //     placeTitleBlank alone (regardless of manualChosen) is what decides
  //     whether ObjectEditDialog still renders this component at all.
  //  2. onResolved() sets manualChosen, the *other* thing that can also stop
  //     ObjectEditDialog from rendering this component.
  // Either one, fired in the same tick as setOpened(false), means React
  // never commits an intermediate render where the nested
  // WikidataPlaceLookupDialog's Modal (stackId={stackId}) is still mounted
  // with opened=false -- it goes straight from mounted-and-open to removed
  // in one step, so Mantine's Modal.Stack registration effect (which only
  // unregisters a stackId when it *re-runs* with opened=false, not on
  // unmount -- it has no cleanup function) never fires. That stackId stays
  // stuck as Mantine's internal `currentId` forever, so every modal in the
  // app -- including the very "New Place" dialog this Apply was supposed
  // to reveal -- renders permanently hidden behind it (confirmed live via
  // a DOM inspection: the modal was there, fully populated, with
  // data-hidden="true").
  //
  // Fix: hold the result and defer *both* onChange and onResolved to an
  // effect that only fires once `opened` has actually committed to false
  // on its own, with nothing else changing in that same commit -- giving
  // Mantine's registration effect its own render to run and unregister
  // stackId before anything causes this component to stop being rendered.
  const [pendingResult, setPendingResult] = useState<WikidataLookupResult | null>(null);
  useEffect(() => {
    if (!pendingResult || opened) return;
    onChange(applyWikidataLookupResult({}, pendingResult));
    onResolved();
    // onChange/onResolved excluded -- this must fire at most once per
    // pendingResult, not on every identity change of these callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingResult, opened]);

  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">{t("How do you want to add this place?")}</Text>
      <Group gap="xs">
        <Button variant="default" onClick={onResolved}>{t("Add manually")}</Button>
        <Button onClick={() => setOpened(true)}>{t("Add from Wikidata…")}</Button>
      </Group>
      <WikidataPlaceLookupDialog
        opened={opened}
        onClose={() => setOpened(false)}
        stackId={stackId}
        zIndex={zIndex}
        initialQuery=""
        onApply={(result) => {
          setPendingResult(result);
          setOpened(false);
        }}
      />
    </Stack>
  );
}
