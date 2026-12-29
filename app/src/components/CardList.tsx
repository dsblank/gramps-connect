import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Group, Pagination, Text, UnstyledButton } from "@mantine/core";
import { useViewStore } from "../hooks/useViewStore";
import { getToken } from "../auth/auth";
import { fetchArticlePictures, fetchPersonPictures, fetchStoryPictures, type CardPicture } from "../store/articleCards";
import { layoutColumns, useColumnSettingsVersion } from "../store/columnSettings";
import { useDisplayFormatVersion } from "../store/placeIndex";
import { getViewStore } from "../store/registry";
import { fetchEventParticipants, type EventParticipants } from "../store/eventPrincipals";
import { subscribeTreeChange } from "../store/treeChangeBus";
import { displayName, type ViewConfig } from "../store/views";
import { t } from "../i18n/i18n";
import { preventTextSelection, selectByClick, useSelectAllKey } from "./listSelection";
import { PersonFigure } from "./PersonFigure";
import { isThumbnailable, MediaThumbnail } from "./related/MediaThumbnail";
import classes from "./CardList.module.css";

/** Cards on a page: few enough to look over, and it divides evenly into
 * rows of two, three, four or six. */
export const CARDS_PER_PAGE = 24;

/** How far down a list that loads on demand its page follows the selection.
 * Everything above the page has to be loaded first, 1,000 rows a request, so
 * past this a link just opens the record beside the cards. */
const FOLLOW_ROWS = 5000;

/** Lists whose heading is more than the first column: a family is both of
 * its partners. */
const HEADING_COLUMNS: Record<string, string[]> = {
  family: ["father_name", "mother_name"],
};

/** Space left beside a card that was scrolled to, for its ring. */
const SCROLL_MARGIN = 4;

const PHOTO_SIZE = 56;
/** Smaller where a card has two, each beside its name. */
const PARTNER_PHOTO_SIZE = 40;
/** People named on an event's card before "and N more". */
const PARTICIPANTS_SHOWN = 3;

/** Which column holds the handle of the person a heading column names. */
const PARTNER_HANDLES: Record<string, string> = { father_name: "father_handle", mother_name: "mother_handle" };

const NO_TABLES: string[] = [];
/** The lists whose cards have pictures: where they come from, and the
 * records that change them. A family's are its partners'. */
const PICTURES: Record<string, { tables: string[]; fetch: typeof fetchPersonPictures }> = {
  person: { tables: ["person", "media"], fetch: fetchPersonPictures },
  family: { tables: ["person", "media"], fetch: fetchPersonPictures },
  story: { tables: ["note", "media"], fetch: fetchStoryPictures },
  blog: { tables: ["source", "note", "media"], fetch: fetchArticlePictures },
};
const NO_PICTURES = { tables: [] as string[], fetch: async () => new Map<string, CardPicture>() };
const PARTICIPANT_TABLES = ["person", "family", "event"];

/** Something a card shows that its list's rows don't hold, for the records
 * on the page being shown. `items` pair a record's handle with a key that
 * changes when its row does; each is fetched once, and again after a change
 * to a record in `tables`, with what was there staying until then. */
function usePageExtras<T>(
  items: { handle: string; key: string }[],
  tables: string[],
  fetchExtras: (token: string, handles: string[]) => Promise<Map<string, T>>,
): Map<string, T | undefined> {
  const [found, setFound] = useState<Map<string, T | undefined>>(() => new Map());
  const [changes, setChanges] = useState(0);
  const current = useRef(new Set<string>());
  useEffect(() => subscribeTreeChange((change) => {
    if (!tables.includes(change.table)) return;
    current.current.clear();
    setChanges((n) => n + 1);
  }), [tables]);
  const wanted = items.map((item) => item.key).join(" ");
  useEffect(() => {
    const missing = items.filter((item) => !current.current.has(item.key));
    if (missing.length === 0) return;
    let cancelled = false;
    getToken()
      .then((token) => fetchExtras(token, [...new Set(missing.map((item) => item.handle))]))
      .then((extras) => {
        if (cancelled) return;
        for (const item of missing) current.current.add(item.key);
        setFound((before) => new Map([...before, ...missing.map((item) => [item.key, extras.get(item.handle)] as const)]));
      })
      // The cards are still useful without them.
      .catch((err) => console.warn("[cards] couldn't load the photos or people", err));
    return () => {
      cancelled = true;
    };
  }, [wanted, changes]);
  return found;
}

/** "John Smith; Jane Doe & Tom Doe …and 4 more" */
function participantsText(participants: EventParticipants): string {
  const names = participants.map((names) => names.map((name) => displayName(name)).join(" & "));
  const shown = names.slice(0, PARTICIPANTS_SHOWN).join("; ");
  const more = names.length - PARTICIPANTS_SHOWN;
  return more > 0 ? `${shown} ${t("…and %s more").replace("%s", more.toLocaleString())}` : shown;
}

const isBlank = (content: ReactNode) => content === null || content === undefined || content === "";

/** A list as pages of cards instead of a table, for people who came to find
 * someone rather than to look down columns: always in Viewer mode, and in
 * Researcher mode for those who choose it (listLayout.ts). A card shows the
 * list's own columns (the Columns dialog's choice and order): the first one
 * that has a value is its heading, the rest are labeled lines, and empty
 * ones are left out. Rows, search, selection and live changes are all the
 * ViewStore's, as for DataTable. */
export function CardList({ view }: { view: ViewConfig }) {
  const snapshot = useViewStore(view.key);
  const store = getViewStore(view.key);
  const settingsVersion = useColumnSettingsVersion();
  useDisplayFormatVersion();
  const columns = useMemo(() => layoutColumns(view), [view, settingsVersion]);
  // As in DataTable: getRows() appends `handle` after the columns.
  const indexByKey = useMemo(() => {
    const map = new Map(view.columns.map((column, index) => [column.key, index]));
    map.set("handle", view.columns.length);
    return map;
  }, [view, settingsVersion]);

  const { selectedIndex, selectedHandle, whereExpr, pickerExpr, totalCount, loadedCount, revision } = snapshot;
  const [page, setPage] = useState(() => selectionPage() ?? 0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // The selected card still has to be scrolled to (see below).
  const revealing = useRef(selectionPage() !== null);

  /** The page the selected record is on; null when it's too far down. */
  function selectionPage(): number | null {
    if (selectedIndex === null) return null;
    if (store.loadsOnDemand() && selectedIndex >= Math.max(loadedCount, FOLLOW_ROWS)) return null;
    return Math.floor(selectedIndex / CARDS_PER_PAGE);
  }

  // A new search or order starts at its first cards, even when the record
  // that was open is among them further on: reversing the order is how to get
  // to the end of a long list. Otherwise the page follows the selection
  // to another record (a link, Back, clearing the search) -- but not when
  // the same one only moved a place, as when someone else adds a person, nor
  // to one that was selected already, as when a card is Ctrl+clicked off.
  const search = `${whereExpr ?? ""}\n${pickerExpr ?? ""}`;
  const order = snapshot.orderBy ? `${snapshot.orderBy.column} ${snapshot.orderBy.direction}` : "";
  const lastSearch = useRef(search);
  const lastOrder = useRef(order);
  const startsOver = order !== lastOrder.current ||
    (search !== lastSearch.current && (whereExpr !== null || pickerExpr !== null));
  const lastSelected = useRef(snapshot.selectedHandles);
  useEffect(() => {
    const changed = search !== lastSearch.current;
    lastSearch.current = search;
    lastOrder.current = order;
    const hadIt = selectedHandle !== null && lastSelected.current.includes(selectedHandle);
    lastSelected.current = snapshot.selectedHandles;
    if (startsOver) {
      revealing.current = false;
      setPage(0);
    } else if (changed || !hadIt) {
      revealing.current = selectionPage() !== null;
      setPage((current) => selectionPage() ?? (changed ? 0 : current));
    }
  }, [search, order, selectedHandle, snapshot.selectedHandles]);

  const pageCount = Math.max(1, Math.ceil(totalCount / CARDS_PER_PAGE));
  // The list can get shorter under the page being looked at.
  // Starting over shows from this render on: otherwise the page still set
  // would have everything above it loaded in the new order.
  const shownPage = startsOver ? 0 : Math.min(page, pageCount - 1);
  const first = shownPage * CARDS_PER_PAGE;
  const count = Math.max(0, Math.min(CARDS_PER_PAGE, totalCount - first));

  // This page and the next, so that turning to it doesn't wait.
  useEffect(() => store.ensureRows(first + 2 * CARDS_PER_PAGE), [store, first, snapshot]);

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [shownPage, search, order]);

  const rows = useMemo(
    () => (count > 0 ? store.getRows(first, count) : []),
    [store, first, count, loadedCount, revision, settingsVersion],
  );

  // Scrolls a newly selected card into view: after a link, say, it can be
  // below the fold of its page. Until every card above it has loaded, they
  // can still grow and push it down. Only the cards scroll, not the window:
  // on a phone the link that was followed is further down.
  useEffect(() => {
    if (!revealing.current || selectedIndex === null) return;
    const card = gridRef.current?.children[selectedIndex - first];
    const pane = scrollRef.current;
    if (!card || !pane) return;
    const { top, bottom } = card.getBoundingClientRect();
    const view = pane.getBoundingClientRect();
    if (top < view.top) pane.scrollTop -= view.top - top + SCROLL_MARGIN;
    else if (bottom > view.bottom) pane.scrollTop += bottom - view.bottom + SCROLL_MARGIN;
    if (rows.slice(0, selectedIndex - first + 1).every(Boolean) && rows.length > selectedIndex - first) revealing.current = false;
  }, [rows, first, selectedIndex, selectedHandle]);

  const valueOf = (row: unknown[], key: string) => row[indexByKey.get(key) ?? -1];
  const handleOf = (row: unknown[]) => String(valueOf(row, "handle"));
  // A record's handle and when the row it's shown in last changed.
  const extraKey = (handle: string, row: unknown[]) => `${handle}:${valueOf(row, "change")}`;
  const picturesOf = PICTURES[view.key] ?? NO_PICTURES;
  const photoHandles = (row: unknown[]) =>
    view.key === "family" ? Object.values(PARTNER_HANDLES).map((key) => valueOf(row, key)).filter(Boolean).map(String)
      : picturesOf === NO_PICTURES ? [] : [handleOf(row)];
  const pictures = usePageExtras<CardPicture>(
    rows.flatMap((row) => photoHandles(row).map((handle) => ({ handle, key: extraKey(handle, row) }))),
    picturesOf.tables,
    picturesOf.fetch,
  );
  // A file is its own picture: an image, a video's first frame, a PDF's first
  // page.
  function mediaPicture(row: unknown[]): (CardPicture & { mime: string }) | undefined {
    const mime = String(valueOf(row, "mime") ?? "");
    return isThumbnailable(mime) ? { photo: { handle: handleOf(row), private: false }, mime } : undefined;
  }
  const isEvent = view.key === "event";
  const participants = usePageExtras<EventParticipants>(
    isEvent ? rows.map((row) => ({ handle: handleOf(row), key: extraKey(handleOf(row), row) })) : [],
    isEvent ? PARTICIPANT_TABLES : NO_TABLES,
    fetchEventParticipants,
  );
  useSelectAllKey(store);
  // By handle, not index: a selected record that isn't loaded yet has only
  // the position the server last gave it.
  const selected = useMemo(() => new Set(snapshot.selectedHandles), [snapshot.selectedHandles]);

  function renderCard(row: unknown[] | undefined, index: number) {
    if (!row) {
      return (
        <div key={index} className={classes.card}>
          <Text size="sm" c="dimmed">{t("loading…")}</Text>
        </div>
      );
    }
    const cells = columns
      .map(({ column, index: i }) => ({
        column,
        title: column.toTitle?.(row[i]),
        content: column.toDisplay
          ? column.toDisplay(row[i], (key) => row[indexByKey.get(key) ?? -1])
          : row[i] == null ? "" : String(row[i]),
      }))
      .filter(({ content }) => !isBlank(content));
    const headingKeys = HEADING_COLUMNS[view.key];
    const named = headingKeys ? cells.filter(({ column }) => headingKeys.includes(column.key)) : [];
    const heading = named.length > 0 ? named : cells.slice(0, 1);
    const lines = cells.filter((cell) => !heading.includes(cell));
    const handle = handleOf(row);
    const picture = view.key === "family" ? undefined : view.key === "media" ? mediaPicture(row) : pictures.get(extraKey(handle, row));
    const people = isEvent ? participants.get(extraKey(handle, row)) : undefined;
    return (
      <UnstyledButton
        key={index}
        className={classes.card}
        data-selected={selected.has(handle) || undefined}
        aria-pressed={selected.has(handle)}
        onMouseDown={preventTextSelection}
        onClick={(e) => selectByClick(store, index, e)}
      >
        {/* A person always has one, if only a figure; a story or article
            only when it has an image, a file only when it can be shown. */}
        {(view.key === "person" || picture?.photo) && <Picture picture={picture} size={PHOTO_SIZE} />}
        <div className={classes.text}>
          {heading.length > 0
            ? heading.map(({ column, content }) => {
                const name = <Text key={column.key} component="div" fw={600} lineClamp={2}>{content}</Text>;
                const partner = view.key === "family" ? valueOf(row, PARTNER_HANDLES[column.key] ?? "") : null;
                if (!partner) return name;
                return (
                  <div key={column.key} className={classes.partner}>
                    <Picture picture={pictures.get(extraKey(String(partner), row))} size={PARTNER_PHOTO_SIZE} />
                    {name}
                  </div>
                );
              })
            : <Text fw={600}>{t("(unnamed)")}</Text>}
          {people && people.length > 0 && <Text component="div" size="sm" fw={500} lineClamp={3}>{participantsText(people)}</Text>}
          {lines.map(({ column, content, title }) => (
            <Text key={column.key} component="div" size="sm" lineClamp={2} title={title}>
              <Text span inherit c="dimmed">{column.literalLabel ? column.label : t(column.label)}: </Text>
              {content}
            </Text>
          ))}
        </div>
      </UnstyledButton>
    );
  }

  return (
    <div className={classes.pane}>
      <div className={classes.scroll} ref={scrollRef}>
        {totalCount === 0 && snapshot.status === "ready" && (
          <Text size="sm" c="dimmed">{t("No matches")}</Text>
        )}
        <div className={classes.grid} ref={gridRef}>
          {Array.from({ length: count }, (_, i) => renderCard(rows[i], first + i))}
        </div>
      </div>
      {totalCount > 0 && (
        <div className={classes.footer}>
          <Text size="sm" c="dimmed">
            {t("{first}–{last} of {total}")
              .replace("{first}", (first + 1).toLocaleString())
              .replace("{last}", (first + count).toLocaleString())
              .replace("{total}", totalCount.toLocaleString())}
          </Text>
          {pageCount > 1 && (
            <PageButtons
              page={shownPage + 1}
              pageCount={pageCount}
              showLast={!store.loadsOnDemand() || totalCount <= Math.max(loadedCount, FOLLOW_ROWS)}
              onChange={(next) => {
                revealing.current = false;
                setPage(next - 1);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** Previous, the first page, the pages around this one, the last page and
 * Next. `showLast` is off for a long list that loads on demand: getting
 * there means loading all of it, where reversing the order (CardSort.tsx) shows
 * the same records at once. */
function PageButtons({ page, pageCount, showLast, onChange }: { page: number; pageCount: number; showLast: boolean; onChange: (page: number) => void }) {
  const from = Math.max(1, Math.min(page - 2, pageCount - 4));
  const to = Math.min(pageCount, from + 4);
  const pages = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return (
    <Pagination.Root size="sm" total={pageCount} value={page} onChange={onChange}>
      <Group gap={5} wrap="nowrap">
        <Pagination.Previous aria-label={t("Previous")} />
        {from > 1 && <Pagination.Control onClick={() => onChange(1)}>1</Pagination.Control>}
        {from > 2 && <Pagination.Dots />}
        {pages.map((n) => (
          <Pagination.Control key={n} active={n === page} aria-current={n === page ? "page" : undefined} onClick={() => onChange(n)}>
            {n}
          </Pagination.Control>
        ))}
        {to < pageCount - (showLast ? 1 : 0) && <Pagination.Dots />}
        {showLast && to < pageCount && <Pagination.Control onClick={() => onChange(pageCount)}>{pageCount}</Pagination.Control>}
        <Pagination.Next aria-label={t("Next")} />
      </Group>
    </Pagination.Root>
  );
}

/** A photo, or the figure for a person's gender when they have none.
 * An empty tile until that's known, so that nothing moves. */
function Picture({ picture, size }: { picture: (CardPicture & { mime?: string }) | undefined; size: number }) {
  const photo = picture?.photo;
  return (
    <div className={classes.photo} style={{ width: size, height: size }}>
      {photo
        ? <MediaThumbnail key={photo.handle} handle={photo.handle} mime={picture?.mime ?? "image/"} rect={photo.rect} size={size} />
        : picture?.gender !== undefined && <PersonFigure gender={picture.gender} />}
    </div>
  );
}
