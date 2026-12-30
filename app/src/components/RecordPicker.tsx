import { useEffect, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Button, Card, Divider, Group, Loader, NavLink, ScrollArea, Stack, Text, TextInput } from "@mantine/core";
import { fetchPage, type QueryItem } from "../store/api";
import { getToken } from "../auth/auth";
import { getRecentHandles, recordPick, RECENT_LIMIT } from "../store/recentPicks";
import { searchList } from "../store/listSearch";
import { useNameGroupsVersion } from "../store/nameGroups";
import { useDisplayFormatVersion } from "../store/placeIndex";
import type { ViewConfig } from "../store/views";
import { CircleGlyphButton } from "./CircleGlyphButton";
import { withGrampsId } from "./related/summary";
import { t } from "../i18n/i18n";
import { goqlLikeTerm } from "../store/goqlText";

import { createOne, selectExisting } from "../i18n/typePhrases";
// Capped rather than raised when a search is too broad: a picker that can
// return hundreds of matches needs a narrower query, not a longer dropdown.
const RESULT_LIMIT = 20;

interface RecordPickerProps {
  view: ViewConfig;
  /** The flat column to search (`like(<field>, '%<term>%')`), only for a
   * view with no list search of its own (`view.simpleSearch`), which is
   * used by default otherwise. `buildExpr` overrides both. */
  searchField: string;
  placeholder: string;
  onPick: (item: QueryItem) => void;
  /** Overrides the plain `like(searchField, '%<term>%')` above -- passed by
   * AttachControl.tsx as `view.simpleSearch.buildExpr`, the exact same
   * multi-field OR search FilterBar's own plain-text search mode uses for
   * that type, rather than a single flat match. */
  buildExpr?: (term: string) => string | null;
  /** Overrides `item[searchField]` as each result's label -- passed by
   * AttachControl.tsx's own pickerResultLabel(), built from the same
   * flat query-list column shape this component's own `results` are in
   * (not summary.ts's summaryLine(), which expects a RelatedPanel-style
   * extended detail fetch this component never makes). */
  renderLabel?: (item: QueryItem) => string;
  /** When set, clicking a row only highlights it -- `onPick` fires only
   * from the "Select" button below the list, once confirmed. Passed by
   * AttachControl.tsx's own dialog (a deliberate, named action to commit
   * to); ObjectEditDialog.tsx's inline reference-field pickers leave this
   * unset and keep the original immediate-pick-on-click behavior, since
   * those aren't a separate "confirm this" dialog the way AttachControl's
   * is. */
  confirmWithButton?: boolean;
  /** e.g. "Person"/"Place" -- becomes the "(+) Create <createLabel>"
   * button's own label and the "Select existing <createLabel>" heading
   * above the search box (both above the results, see the render below),
   * rendered whenever `onCreateNew` is given (see that prop's own doc
   * comment) -- with or without a typed query. */
  createLabel?: string;
  /** Replaces the "Create <createLabel>" button text, e.g. Media's
   * "Upload files" -- the "Select existing <createLabel>" heading keeps
   * createLabel. */
  createButtonLabel?: string;
  /** Opts this picker into leading with a "(+) Create X" button (an "or"
   * divider, then "Select existing X" above the ordinary search box) -- a
   * search that doesn't turn up the right record shouldn't be a dead end
   * that has to be backed out of first, and (for a caller with no separate
   * "+ New X" trigger of its own, e.g. AttachControl.tsx's `onCreateNew`)
   * this is the *only* way to reach creation at all, so it's shown
   * regardless of whether anything's been typed yet -- not gated behind a
   * query the way it briefly was (found live: with nothing else to reach
   * it, "add a brand new one" was invisible until you typed junk into the
   * search box first). Omitted entirely by callers whose reference type
   * doesn't support creating one yet. Passed the current (trimmed) query
   * text -- RefPickerField.tsx's SearchOrCreate ignores it (its "create
   * new" opens a full blank edit dialog instead), but a caller whose create
   * path is just "get-or-create by this exact name" (e.g. BulkTagButton.tsx's
   * Tag, which has no dialog of its own to open) needs it to know what name
   * to create. */
  onCreateNew?: (query: string) => void;
  /** Other ways to create one, shown beside the "(+) Create X" button --
   * e.g. MapOverlaysSection.tsx's "Upload map file" next to "draw a new
   * one". Ignored without `onCreateNew`. */
  extraCreateActions?: ExtraCreateAction[];
  /** For a picker shown inside a form rather than in a dialog of its own:
   * Escape in it calls this (to put the picker away) and goes no further,
   * so the dialog around the form stays as it is. */
  onEscape?: () => void;
}

export interface ExtraCreateAction {
  label: string;
  glyph: string;
  /** Called straight from the click, so it may open a file picker (which
   * browsers only allow from a user gesture). */
  onClick: () => void;
}

/** A generic single-field "pick an existing record" search -- the shared
 * search half of RefPickerField.tsx's RefSlot/SearchOrCreate (Family's
 * parent/child slots, Event's Place, Citation's Source) and of
 * AttachControl.tsx's own attach dialogs. An empty search browses the
 * view's default-ordered list immediately (no where_expr at all) rather
 * than showing nothing until 2+ characters are typed -- there's something
 * to pick from the moment this opens. */
export function RecordPicker({
  view, searchField, placeholder, onPick, buildExpr, renderLabel, confirmWithButton, createLabel, onCreateNew,
  extraCreateActions, createButtonLabel, onEscape,
}: RecordPickerProps) {
  const [query, setQuery] = useState("");
  const nameGroupsVersion = useNameGroupsVersion();
  // Automatic place titles in the labels arrive with the Places cache.
  useDisplayFormatVersion();
  const [results, setResults] = useState<QueryItem[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedHandle, setSelectedHandle] = useState<string | null>(null);
  const [recent, setRecent] = useState<QueryItem[]>([]);
  // Picks and visits are remembered under the view's own key, so a picker
  // over a filtered view (e.g. Output) keeps its own recent list.
  const recentType = view.key;

  const pick = (item: QueryItem) => {
    recordPick(recentType, item.handle);
    onPick(item);
  };

  // "Recent": what this user picked or opened lately (recentPicks.ts),
  // fetched once in the same flat shape as the results, and limited by the
  // same filter an empty search applies (e.g. images only), so it never
  // offers a record the picker itself wouldn't.
  useEffect(() => {
    // A few spares, for records the filter leaves out or that were deleted.
    const handles = getRecentHandles(recentType, RECENT_LIMIT * 3);
    if (handles.length === 0) return;
    const build = buildExpr ?? view.simpleSearch?.buildExpr;
    const clauses = [
      `handle in [${handles.map((h) => `"${h}"`).join(", ")}]`,
      build ? build("") : null,
      view.baseFilter ?? null,
    ].filter((c): c is string => !!c);
    const whereExpr = clauses.map((c) => `(${c})`).join(" and ");
    let cancelled = false;
    getToken()
      .then((token) => fetchPage(view, token, null, false, whereExpr, undefined, handles.length))
      .then(({ page }) => {
        if (cancelled) return;
        const byHandle = new Map(page.items.map((item) => [item.handle, item]));
        setRecent(handles.flatMap((h) => byHandle.get(h) ?? []).slice(0, RECENT_LIMIT));
      })
      .catch(() => {
        /* no recent list; the search still works */
      });
    return () => {
      cancelled = true;
    };
  }, [recentType, view, buildExpr]);

  useEffect(() => {
    const term = query.trim();
    // A caller-supplied buildExpr is asked even for an empty term (unlike
    // the plain flat-field fallback below, which only ever runs once
    // something's typed) -- ComparisonsSection's image-only picker needs its
    // mime filter applied to the default browse-all list too, not just once
    // the user starts typing. Every existing buildExpr (buildSimpleSearchExpr)
    // already returns null for a too-short term on its own, so this is a
    // no-op for every other caller.
    // No buildExpr: the record's own list search (views.ts simpleSearch), so
    // a picker finds what the list's search box would; searchField only for
    // a view without one.
    const build = buildExpr ?? view.simpleSearch?.buildExpr;
    const whereExpr = build ? build(term) : term.length === 0 ? null : `like(${searchField}, '%${goqlLikeTerm(term)}%')`;
    let cancelled = false;
    setLoading(true);
    // A fresh search invalidates whatever was highlighted from the
    // previous result set (it may not even be shown anymore).
    setSelectedHandle(null);
    searchList(view, whereExpr, RESULT_LIMIT)
      .then(({ items, totalCount: count }) => {
        if (!cancelled) {
          setResults(items);
          setTotalCount(count);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResults([]);
          setTotalCount(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // nameGroupsVersion: person search folds in surname groups
    // (nameGroups.ts), which can land after the first search ran.
  }, [query, view, searchField, buildExpr, nameGroupsVersion]);

  // Recent rows only before anything is typed; a typed search shows just
  // its matches.
  const showRecent = query.trim() === "" && recent.length > 0;
  const recentHandles = new Set(showRecent ? recent.map((item) => item.handle) : []);
  const listed = results.filter((item) => !recentHandles.has(item.handle));
  const selectedItem =
    [...(showRecent ? recent : []), ...results].find((item) => item.handle === selectedHandle) ?? null;

  const row = (item: QueryItem) => (
    <NavLink
      key={item.handle}
      label={
        renderLabel
          ? renderLabel(item)
          : withGrampsId(
              item.gramps_id as string | undefined,
              (item[searchField] as string | undefined) || t("(untitled)")
            )
      }
      active={confirmWithButton ? item.handle === selectedHandle : undefined}
      onClick={() => (confirmWithButton ? setSelectedHandle(item.handle) : pick(item))}
      styles={{
        label: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
      }}
    />
  );

  // Mantine's Modal hears Escape on the window before anything inside it
  // does, and only leaves it alone when the focused element itself carries
  // this attribute, so each one gets it as the focus arrives.
  const escapeProps = onEscape && {
    onFocusCapture: (e: FocusEvent<HTMLElement>) => e.target.setAttribute("data-mantine-stop-propagation", "true"),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
      e.stopPropagation();
      onEscape();
    },
  };

  return (
    <Stack gap="xs" {...escapeProps}>
      {/* Creating new leads, search-for-existing follows -- only when
          there's actually a create option (onCreateNew); a plain
          attach-existing picker (every AttachControl.tsx caller besides
          MapOverlaysSection.tsx) has nothing to put before the search box,
          so it stays exactly as it was. */}
      {onCreateNew && (
        <>
          <Group gap="md">
            <CircleGlyphButton
              glyph="+"
              label={createButtonLabel ?? createOne(createLabel ?? "")}
              textLabel={createButtonLabel ?? createOne(createLabel ?? "")}
              onClick={() => onCreateNew(query.trim())}
            />
            {extraCreateActions?.map((action) => (
              <CircleGlyphButton
                key={action.label}
                glyph={action.glyph}
                label={action.label}
                textLabel={action.label}
                onClick={action.onClick}
              />
            ))}
          </Group>
          <Divider label={t("or")} labelPosition="center" />
          <Text size="sm" fw={500}>{selectExisting(createLabel ?? "")}</Text>
        </>
      )}
      <TextInput
        placeholder={placeholder}
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        rightSection={loading ? <Loader size="xs" /> : null}
        autoFocus
        // Inside a Modal, Mantine focuses the first focusable element (its
        // close button) unless one is marked; this is where typing goes.
        data-autofocus
      />
      {(showRecent || listed.length > 0) && (
        <Card withBorder padding={0} style={{ overflow: "hidden" }}>
          {/* Fixed height, not the dialog itself -- RESULT_LIMIT (20) rows
              can run taller than the dialog; only this list should scroll,
              keeping the search box above and the Select button below
              (when confirmWithButton) always in view. */}
          <ScrollArea.Autosize mah={300} type="auto">
            <Stack gap={0}>
              {showRecent && (
                <>
                  <Text size="xs" fw={600} c="dimmed" px="sm" pt={6} pb={2}>{t("Recent")}</Text>
                  {recent.map(row)}
                  {listed.length > 0 && <Divider my={4} />}
                </>
              )}
              {listed.map(row)}
            </Stack>
          </ScrollArea.Autosize>
        </Card>
      )}
      {results.length === 0 && !showRecent && !loading && (
        <Text size="xs" c="dimmed">{t("No matches")}</Text>
      )}
      {totalCount !== null && totalCount > results.length && (
        <Text size="xs" c="dimmed">
          {t("Showing {shown} of {total} — refine your search to narrow this down.").replace("{shown}", String(results.length)).replace("{total}", String(totalCount))}
        </Text>
      )}
      {confirmWithButton && (
        <Group justify="flex-end">
          <Button disabled={!selectedItem} onClick={() => selectedItem && pick(selectedItem)}>
            {t("Select")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}
