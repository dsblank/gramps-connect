// The Evidence Board page (#/board/<case>): one case file's board, a
// corkboard of records from the tree tied together with yarn
// (EVIDENCE_BOARD_PLAN.md, Phase 3). Everything here is staged as a "loose
// end" -- pinning up, tying or snipping yarn, editing, creating -- until
// Save, which writes the tree changes and the case file as one transaction
// (store/board/save.ts), with an Undo. Unsaved work is kept in this browser
// between visits (store/board/caseDraft.ts).
import { Alert, Anchor, Badge, Box, Button, Checkbox, Divider, Group, Paper, Title, Loader, Modal, Stack, Text, Tooltip, useComputedColorScheme } from "@mantine/core";
import { storedDate } from "../../store/imageDate";
import { parseCoords } from "../../store/visualData";
import { placeMapSnapshot } from "../placeMapSnapshot";
import { placeZoom } from "../../store/placeZoom";
import { placeOverlayHandles } from "../../store/placeOverlays";
import { notifications } from "@mantine/notifications";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentUsername, getToken } from "../../auth/auth";
import { formatHash, isNewBoardHandle } from "../../hash";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import { useOverlayMedia } from "../../hooks/usePlaceOverlays";
import { t, N_ } from "../../i18n/i18n";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { applyChanges, ChangeBuilder, sameValue, takeBack, toggleChange, withDependents, type Change } from "../../store/board/changes";
import { type CardSize, type CaseCard, type CaseFile } from "../../store/board/caseFile";
import { clearDraft, writeDraft } from "../../store/board/caseDraft";
import { AFTER_OWN_SAVE, draftOf, openCase, openUnsavedCase, type OpenedCase } from "../../store/board/caseLoad";
import { connectOptions, newTypesFor, snip, standIn, type ConnectOption } from "../../store/board/connect";
import { GAP_FILLS, makeMainPhoto, setAssociationRel, newEvent, newNote, newPerson, newPlace, newRepository, newSource, removeMediaRef, setEventPlace, setEventType, setMediaRegion, setPersonName, type Region } from "../../store/board/links";
import { makeDate, type GrampsDate } from "@gramps-connect/gramps-date";
import { loadCitationUses, loadPeopleById } from "../../store/board/citationUses";
import { factsOf, whatsNext } from "../../store/board/facts";
import { GRAMPS_CLASSES, loadRecords, type GrampsClass, type Records } from "../../store/board/records";
import { saveBoard, undoSave } from "../../store/board/save";
import { associationsOf, deriveYarn, detailsOf, isPicture, isUndatedMedia, isUnproven, leadsOf, unprovenEventsOf, subtitleOf, titleOf, connectionLabel, eventTypeOf, type Yarn } from "../../store/board/view";
import { mediaThumbnailUrl } from "../../store/mediaCrop";
import { TransactionConflictError } from "../../store/transactionsApi";
import { CASE_FILE_VIEW, CITATION_VIEW, MEDIA_VIEW, SOURCE_VIEW } from "../../store/views";
import { getViewStore } from "../../store/registry";
import { fetchObjectExtended } from "../../store/objectDetail";
import { openTopicWindow } from "../../store/topicWindows";
import { findCaseTopic, startCaseTopic } from "../../store/board/caseTopic";
import { takeLeadMedia } from "../../store/board/leadFromMedia";
import { ImageLightbox } from "../related/ImageLightbox";
import { MediaRegionDialog } from "../related/MediaRegionDialog";
import { subjectsFromBacklinks, subjectsOnBoard, type PhotoSubject } from "../../store/board/faces";
import { buildAddImage, buildBoxChange, buildFace, faceWhoLabel, IMAGE_ADDED, regionClass, type BoxChange, type FaceWho } from "../../store/markFace";
import { hasPermissions } from "../../auth/auth";
import { BoardCanvas, type BoardCanvasHandle, type Point } from "./BoardCanvas";
import { afterClick, inMenuOrDialog, selectedKeys, selectionOf, stickyKey, type BoardSelection } from "./selection";
import { showUndoAction } from "../undoNotice";
import { createHandle } from "../../store/objectsApi";
import { folderLabel } from "../MoveToFolder";
import { againIds, goTo, LeadGuide, madeFor, NEW_LEAD, pruneLead, readLead, type LeadActions, type LeadState } from "./LeadGuide";
import { addLeadEvent, addLeadPerson, addLeadRepository, addLeadCitation, addLeadSource, citeExistingEvent, setLeadRole } from "../../store/board/lead";
import { uploadMediaFiles } from "../../store/addMedia";
import { deleteObject } from "../../store/objectsApi";
import { getHomePersonHandle, setHomePersonHandle } from "../../store/homePersonPreference";
import { AddMenu, CardPanel, GroupPanel, PanelFrame, StickyPanel, CaseNotesPanel, CLASS_LABEL, NEW_LABEL, FloatingMenu, InlineText, MenuChoice, RelationPanel, SaveDialog, WriteUpDialog, YarnPanel, ArrangeMenu, type ArrangeHow, type CardEdit, type OpenQuestion } from "./BoardPanels";
import { pathCards } from "../../store/board/relationPath";
import type { PathStep } from "../../store/relationshipPath";
import { cleanUp } from "./cleanUp";
import { arrangeAsTree, type ArrangeLinks } from "./arrange";
import { arrangeInCircles } from "./circles";
import { TreeMark } from "./TreeMark";
import caseBoardIcon from "../../assets/icons/case-board.svg";
import { STORAGE_KEYS } from "../../store/storageKeys";
import boardCss from "./board.module.css";
import { downloadCase } from "../../store/board/caseExport";
import { corkboardSkin } from "./corkboard/corkboardSkin";
import type { CardView } from "./skin";
import { boardCitationText, citationLinesText, citationTextNeeds, type BoardCitationText } from "../../store/board/citationText";
import { caseWriteUp, writeUpCitations, writeUpText, WRITE_UP_NOTE_TYPE } from "../../store/board/writeUp";
import { renderTemplateFor, type TemplateRun } from "../../store/citationTemplate";
import { useDisplaySettings } from "../../store/displaySettings";
import { formatDisplayDate, useDisplayFormatVersion } from "../../store/placeIndex";

/** A view key (as region and search results name types) to its class. */
/** The board's typewriter face (bundled by the corkboard skin), for its own headings. */
const BOARD_TYPEWRITER = '"Special Elite", "Courier Prime", "Courier New", monospace';

const SIDEBAR_DEFAULT = 340;
const SIDEBAR_MIN = 260;
/** Never wider than this share of the window, so the cork stays usable. */
const SIDEBAR_MAX_SHARE = 0.6;
const clampSidebar = (w: number) => Math.round(Math.max(SIDEBAR_MIN, Math.min(w, window.innerWidth * SIDEBAR_MAX_SHARE)));

function readSidebarWidth(): number {
  try {
    const w = Number(localStorage.getItem(STORAGE_KEYS.boardSidebarWidth));
    return w > 0 ? clampSidebar(w) : SIDEBAR_DEFAULT;
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

/** null forgets it (back to the default). */
function writeSidebarWidth(w: number | null) {
  try {
    if (w === null) localStorage.removeItem(STORAGE_KEYS.boardSidebarWidth);
    else localStorage.setItem(STORAGE_KEYS.boardSidebarWidth, String(w));
  } catch {
    /* storage unavailable: the width just isn't remembered */
  }
}

const VIEW_CLASS: Record<string, GrampsClass> = {
  person: "Person", family: "Family", event: "Event", place: "Place", source: "Source",
  citation: "Citation", repository: "Repository", media: "Media", note: "Note",
};

/** One way to start, on the empty board's card. */
function EmptyChoice({ title, text, onClick }: { title: string; text: string; onClick: () => void }) {
  return (
    <Button variant="default" onClick={onClick} h="auto" py={8} justify="flex-start" styles={{ label: { whiteSpace: "normal", textAlign: "left", display: "block" } }}>
      <Text fw={600} size="sm">{title}</Text>
      <Text size="xs" c="dimmed" fw={400}>{text}</Text>
    </Button>
  );
}

/** Deletes files the guide uploaded for a case that's being discarded. */
async function deleteUploaded(handles: string[]) {
  const token = await getToken();
  let failed = 0;
  for (const h of handles) {
    try {
      await deleteObject(token, MEDIA_VIEW, h);
    } catch {
      failed++;
    }
  }
  getViewStore(MEDIA_VIEW.key).requeryDebounced();
  if (failed) notifications.show({ color: "red", message: t("{n} uploaded files couldn't be deleted. They're still in Media.").replace("{n}", String(failed)) });
}

const NEXT_SIZE: Record<CardSize, CardSize> = { compact: "expanded", expanded: "icon", icon: "compact" };

/** A spot near `p` not taken by another card (cards are about 260 x 240). */
function freeSpot(cards: CaseCard[], p: Point): Point {
  const ok = (x: number, y: number) => cards.every((c) => Math.abs(c.x - x) >= 230 || Math.abs(c.y - y) >= 215);
  if (ok(p.x, p.y)) return p;
  for (let ring = 1; ring < 14; ring++) {
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        if (ok(p.x + dx * 260, p.y + dy * 240)) return { x: p.x + dx * 260, y: p.y + dy * 240 };
      }
    }
  }
  return { x: p.x + 30, y: p.y + 30 };
}

function useToken(): string | null {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getToken().then((tk) => !cancelled && setToken(tk), () => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return token;
}

type Menu =
  | { kind: "connect"; from: string; to: string; screen: Point }
  | { kind: "new"; from: string; at: Point; screen: Point; cls?: GrampsClass }
  | null;

export function BoardView({ caseKey, onCaseSaved }: { caseKey: string; onCaseSaved: (noteHandle: string) => void }) {
  const [opened, setOpened] = useState<OpenedCase | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<CaseFile | null>(null);
  const [changes, setChanges] = useState<Change[]>([]);
  const [selection, setSelection] = useState<BoardSelection>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [adding, setAdding] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Records looked at but not pinned up (a card's leads), for their names. */
  const [peek, setPeek] = useState<Records>({});
  /** The photo shown full screen, if any. */
  const [lightbox, setLightbox] = useState<{ media: string } | null>(null);
  /** The sidebar's width (dragged at its left edge; remembered in this browser). */
  const [sidebarW, setSidebarW] = useState(readSidebarWidth);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const sidebarDrag = useRef<{ x: number; w: number } | null>(null);
  /** "Got a lead?" in progress, if any. */
  const [lead, setLead] = useState<LeadState | null>(null);
  const [home, setHome] = useState<string | null>(() => getHomePersonHandle());
  /** Files uploaded for this case in this session (the guide's scans):
   * already in the tree, so Discard offers to delete them. */
  const uploaded = useRef<string[]>([]);
  const [deleteUploads, setDeleteUploads] = useState(true);
  /** Bumped by Save and Undo, so relationship searches run on the new tree. */
  const [treeRevision, setTreeRevision] = useState(0);
  /** Who the tree has in the selected photo (null while loading); the
   * sidebar shows it with the board's unsaved changes laid over. */
  const [inPhoto, setInPhoto] = useState<{ media: string; subjects: PhotoSubject[] | null } | null>(null);
  /** The face being marked: whose, in which photo, and where it was. */
  const [faceEdit, setFaceEdit] = useState<{ person: string; media: string; rect: number[] | null } | null>(null);
  /** The case's discussion: its topic handle, "none" yet, or not known yet. */
  const [topic, setTopic] = useState<string | "none" | null>(null);
  const canvas = useRef<BoardCanvasHandle | null>(null);
  const token = useToken();
  const canSave = canChangeData();
  useDocumentTitle(`${file?.name ?? t("Evidence Board")} — Gramps Connect`);

  // --- open the case ------------------------------------------------------------
  const load = useCallback(async (key: string) => {
    setError(null);
    try {
      const result = isNewBoardHandle(key)
        ? await openUnsavedCase(`new:${key}`, t("New case file"), getCurrentUsername() ?? "")
        : await openCase(key);
      setOpened(result);
      setFile(result.file);
      setChanges(result.changes);
      // A guide left part way through picks up where it was (#90). Reloading
      // after a Save keeps the one already open.
      setLead((l) => l ?? readLead(result.lead));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  useEffect(() => {
    setOpened(null);
    void load(caseKey);
  }, [caseKey, load]);

  // --- what the board shows -------------------------------------------------------
  const working = useMemo(() => (opened ? applyChanges(opened.base, changes) : {}), [opened, changes]);
  const onBoard = useMemo(() => new Set((file?.cards ?? []).map((c) => c.handle).filter((h) => working[h])), [file, working]);
  const updated = useMemo(() => new Set((opened?.updated ?? []).map((c) => c.handle)), [opened]);
  const photoOf = useCallback(
    (handle: string): CardView["photo"] => {
      const r = working[handle];
      if (!r) return null;
      if (r._class === "Media") return String(r.mime ?? "").startsWith("image/") ? { media: handle, rect: null } : null;
      if (r._class !== "Person") return null;
      const first = (Array.isArray(r.media_list) ? r.media_list : [])[0] as { ref?: string; rect?: number[] | null } | undefined;
      return first?.ref ? { media: first.ref, rect: first.rect ?? null } : null;
    },
    [working],
  );
  // A family card names its whole family (parents and every child), pinned
  // or not: their records are loaded into `peek` below.
  const withKin = useMemo(() => ({ ...peek, ...working }), [peek, working]);
  // Citations written out in the tree's citation format (Preferences >
  // Citations), as the Citation panel shows them: on a citation's Dossier
  // card and in its sidebar. A tree template is rendered by the server
  // (templateLines, filled in below); see store/board/citationText.ts.
  const displaySettings = useDisplaySettings();
  const dateFormatVersion = useDisplayFormatVersion();
  // "Write up the case" (store/board/writeUp.ts): open, and whether its
  // endnotes include citations that aren't pinned.
  const [writeUp, setWriteUp] = useState<{ all: boolean } | null>(null);
  /** The citations to write out: the pinned ones, and while a write-up
   * with every citation is open, those on the facts it tells about. */
  const citedHandles = useMemo(() => {
    const pinned = (file?.cards ?? []).map((c) => c.handle).filter((h) => working[h]?._class === "Citation");
    if (!writeUp?.all || !file) return pinned;
    return [...new Set([...pinned, ...writeUpCitations(file, withKin).filter((h) => withKin[h]?._class === "Citation")])];
  }, [file, working, withKin, writeUp]);
  const citationTexts = useMemo(() => {
    void dateFormatVersion; // dates follow the tree's date format
    const out: Record<string, BoardCitationText | null> = {};
    if (!opened) return out;
    for (const h of citedHandles) out[h] = boardCitationText(h, withKin, opened.base, displaySettings);
    return out;
  }, [citedHandles, withKin, opened, displaySettings, dateFormatVersion]);
  const [templateLines, setTemplateLines] = useState<Record<string, { key: string; lines: TemplateRun[][] }>>({});
  const templateKey = useCallback(
    (h: string) => {
      const text = citationTexts[h];
      if (text?.kind !== "template" || !text.saved) return null;
      const { template } = text;
      return [template.id, template.source, template.citation, working[h]?.change, text.source && withKin[text.source]?.change].join("\u0000");
    },
    [citationTexts, working, withKin],
  );
  /** A pinned citation's lines, and whether they're the Legacy stand-in
   * for a template that can't be rendered until the board is saved. */
  const citationLinesOf = useCallback(
    (h: string): { lines: TemplateRun[][]; standIn: boolean } | null => {
      const text = citationTexts[h];
      if (!text) return null;
      if (text.kind !== "template") return { lines: text.lines, standIn: false };
      const rendered = templateLines[h];
      if (text.saved && rendered && rendered.key === templateKey(h)) return { lines: rendered.lines, standIn: false };
      // While the server renders a saved one, the Legacy text holds its place.
      return { lines: text.lines, standIn: !text.saved };
    },
    [citationTexts, templateLines, templateKey],
  );
  const dossierOf = useCallback(
    (h: string) => {
      const missing = whatsNext(working[h], withKin);
      const details = detailsOf(h, working[h]._class === "Family" ? withKin : working);
      const cited = working[h]._class === "Citation" ? citationLinesText(citationLinesOf(h)?.lines ?? []) : [];
      const all = [...cited, ...details];
      return missing.length ? [...all, `${t("What's Next?")} ${missing.map((m) => t(m)).join(", ")}`] : all;
    },
    [working, withKin, citationLinesOf],
  );
  const writeUpBlocks = useMemo(() => {
    void dateFormatVersion;
    if (!writeUp || !file) return [];
    return caseWriteUp({
      file,
      records: withKin,
      citationLines: (h) => citationLinesOf(h)?.lines ?? null,
      allCitations: writeUp.all,
    });
  }, [writeUp, file, withKin, citationLinesOf, dateFormatVersion]);
  const writeUpStandIn = !!writeUp && citedHandles.some((h) => citationLinesOf(h)?.standIn);
  const cards: CardView[] = useMemo(
    () => {
      void dateFormatVersion; // dates follow the tree's date format
      return (file?.cards ?? [])
        .filter((c) => working[c.handle])
        .map((c) => ({
          handle: c.handle,
          cls: working[c.handle]._class,
          title: titleOf(c.handle, working[c.handle]._class === "Family" ? withKin : working),
          eventType: eventTypeOf(c.handle, working),
          subtitle: subtitleOf(c.handle, working),
          details: c.size === "expanded" ? dossierOf(c.handle) : [],
          size: c.size,
          unproven: isUnproven(working[c.handle]),
          unprovenEvents: unprovenEventsOf(working[c.handle], withKin).length,
          undated: isUndatedMedia(working[c.handle], withKin),
          draft: !opened?.base[c.handle],
          updated: updated.has(c.handle),
          photo: photoOf(c.handle),
          coords: working[c.handle]._class === "Place" ? parseCoords(String(working[c.handle].lat ?? ""), String(working[c.handle].long ?? "")) : null,
        }));
    },
    [file, working, withKin, opened, updated, photoOf, dossierOf, dateFormatVersion],
  );
  const photoUrls = useMemo(() => {
    const out: Record<string, string | null> = {};
    if (!token) return out;
    for (const c of cards) if (c.photo) out[c.handle] = mediaThumbnailUrl(c.photo.media, 300, token, { rect: c.photo.rect });
    return out;
  }, [cards, token]);
  // Map pictures for place cards at the Dossier size.
  const dark = useComputedColorScheme("light") === "dark";
  const [mapUrls, setMapUrls] = useState<Record<string, string | null>>({});
  // Zoomed by place type, so a country card shows the country, not a field.
  const zoomOf = (handle: string) => placeZoom(working[handle]?.place_type);
  useOverlayMedia(cards.filter((c) => c.size === "expanded" && c.coords).map((c) => c.handle));
  const wantMaps = cards.filter((c) => c.size === "expanded" && c.coords).map((c) => `${c.handle}@${c.coords!.join(",")}@${zoomOf(c.handle)}@${placeOverlayHandles(c.handle).join("+")}`).join("|");
  useEffect(() => {
    let cancelled = false;
    for (const c of cards) {
      if (c.size !== "expanded" || !c.coords) continue;
      const [lat, long] = c.coords;
      placeMapSnapshot(lat, long, dark, zoomOf(c.handle), { overlays: placeOverlayHandles(c.handle) }).then((url) => {
        if (!cancelled) setMapUrls((m) => (m[c.handle] === url ? m : { ...m, [c.handle]: url }));
      });
    }
    return () => {
      cancelled = true;
    };
    // Only when which places need a map, or the colour scheme, changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantMaps, dark]);
  const yarn = useMemo(() => deriveYarn(working, onBoard), [working, onBoard]);
  const savedYarn = useMemo(() => (opened ? deriveYarn(opened.base, onBoard) : []), [opened, onBoard]);
  const newYarn = useMemo(() => {
    const saved = new Set(savedYarn.map((y) => y.id));
    return new Set(yarn.filter((y) => !saved.has(y.id)).map((y) => y.id));
  }, [savedYarn, yarn]);
  const cutYarn = useMemo(() => {
    const now = new Set(yarn.map((y) => y.id));
    return savedYarn.filter((y) => !now.has(y.id));
  }, [savedYarn, yarn]);
  const positions = useMemo(() => Object.fromEntries((file?.cards ?? []).map((c) => [c.handle, { x: c.x, y: c.y }])), [file]);

  const questions: OpenQuestion[] = useMemo(() => {
    const tied = new Set(yarn.flatMap((y) => [y.a, y.b]));
    const out: OpenQuestion[] = [];
    if (onBoard.size > 1) for (const h of onBoard) if (!tied.has(h)) out.push({ group: N_("Not tied to anything on the board"), handle: h });
    // Events nothing supports yet: pinned ones, and those of pinned people
    // and families, each listed once (Pin puts an unpinned one up).
    const noEvidence = new Set<string>();
    for (const h of onBoard) {
      if (isUnproven(working[h])) noEvidence.add(h);
      for (const e of unprovenEventsOf(working[h], withKin)) noEvidence.add(e);
    }
    for (const h of noEvidence) out.push({ group: N_("No evidence yet"), handle: h, ...(onBoard.has(h) ? {} : { pin: "Event" as const }) });
    for (const h of onBoard) {
      const missing = whatsNext(working[h], withKin);
      if (missing.length) out.push({ group: N_("What's Next?"), handle: h, what: missing });
    }
    for (const h of onBoard) {
      if (isUndatedMedia(working[h], withKin)) out.push({ group: isPicture(working[h]) ? N_("When was it taken?") : N_("When is it from?"), handle: h });
    }
    return out;
  }, [yarn, onBoard, working, withKin]);

  // --- unsaved work, kept in this browser -------------------------------------------
  const layoutChanged = !!opened && !!file && JSON.stringify(file) !== JSON.stringify(opened.file);
  /** Set when Close discards, so a pending autosave can't bring it back. */
  const discarded = useRef(false);
  const dirty = changes.length > 0 || layoutChanged || (!!opened && !opened.note && !!(file?.cards.length || file?.stickies.length));
  /** A "Got a lead?" in progress is kept with the draft too, so it reopens
   * where it was; this remembers that the last draft written had one, so
   * closing the guide also clears it from the draft. */
  const draftHadLead = useRef(false);
  useEffect(() => {
    if (!opened || !file) return;
    const timer = setTimeout(() => {
      if ((dirty || lead || draftHadLead.current) && !discarded.current) {
        writeDraft(opened.caseKey, draftOf(opened, file, changes, lead));
        draftHadLead.current = !!lead;
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [opened, file, changes, dirty, lead]);

  // --- staging loose ends -------------------------------------------------------------
  /** Stages one user action. `merge`: an edit that may replace the last loose
   * end if that was the same edit (typing a name twice is one loose end).
   * `justLoaded`: records loadIntoBase() fetched in this same click, which
   * `opened.base` won't show until the next render. */
  const stage = useCallback(
    (label: string, build: (b: ChangeBuilder) => void, merge = false, justLoaded: Records = {}) => {
      if (!opened) return null;
      const base = merge && changes.length && changes[changes.length - 1].label === label ? changes.slice(0, -1) : changes;
      const b = new ChangeBuilder(applyChanges({ ...justLoaded, ...opened.base }, base));
      build(b);
      const change = b.change(label);
      if (!change.steps.length) return null;
      setChanges([...base, change]);
      // One notice, updated in place, so a run of edits doesn't stack them.
      const notice = { id: "board-staged", icon: <TreeMark size={14} />, title: t("Added to loose ends"), message: `${label}. ${t("It goes into the tree when you save.")}` };
      notifications.show(notice);
      notifications.update(notice);
      return change;
    },
    [opened, changes],
  );

  const addCards = useCallback((newCards: CaseCard[], select?: string) => {
    setFile((f) => {
      if (!f) return f;
      const cardsNow = [...f.cards];
      for (const c of newCards) {
        if (cardsNow.some((x) => x.handle === c.handle)) continue;
        const spot = freeSpot(cardsNow, { x: c.x, y: c.y });
        cardsNow.push({ ...c, x: spot.x, y: spot.y });
      }
      return { ...f, cards: cardsNow };
    });
    if (select) {
      setSelection({ kind: "card", id: select });
    }
    setTimeout(() => canvas.current?.reveal(newCards.map((c) => c.handle)), 120);
  }, []);

  const cardFor = (handle: string, cls: GrampsClass, at: Point, records: Records): CaseCard => ({
    handle, class: cls, gramps_id: records[handle]?.gramps_id ?? "", label: titleOf(handle, records),
    seenChange: (records[handle]?.change as number) ?? 0, x: at.x, y: at.y, size: "compact",
  });

  /** Makes sure the board has `items` loaded (so it can change them or pin
   * them up): the ones it doesn't have yet are fetched and added to the
   * records it loaded. Resolves to all of them that exist. */
  async function loadIntoBase(items: { cls: GrampsClass; handle: string }[], fetched: Records = {}): Promise<Records> {
    const loaded: Records = {};
    const missing: typeof items = [];
    for (const i of items) {
      const known = working[i.handle] ?? peek[i.handle] ?? fetched[i.handle];
      if (known) loaded[i.handle] = known;
      else missing.push(i);
    }
    for (const cls of GRAMPS_CLASSES) {
      const hs = missing.filter((i) => i.cls === cls).map((i) => i.handle);
      if (hs.length) Object.assign(loaded, await loadRecords(cls, hs));
    }
    if (items.some((i) => !loaded[i.handle])) notifications.show({ color: "red", message: t("That record isn't in the tree any more, or you can't see it.") });
    const newToBase = Object.fromEntries(items.filter((i) => loaded[i.handle] && !working[i.handle]).map((i) => [i.handle, loaded[i.handle]]));
    if (Object.keys(newToBase).length) setOpened((o) => o && { ...o, base: { ...o.base, ...newToBase } });
    return loaded;
  }

  // --- faces in photos ------------------------------------------------------------
  const photoTitle = (media: string) => `“${titleOf(media, { ...peek, ...working }) || t("the photo")}”`;

  /** Opens the face editor for `person` in photo `media` (which also adds
   * them to the photo, once the face is marked). */
  async function openFace(person: string, media: string) {
    const loaded = await loadIntoBase([{ cls: "Person", handle: person }]);
    const r = loaded[person];
    if (!r) return;
    const ref = (Array.isArray(r.media_list) ? (r.media_list as { ref?: string; rect?: number[] | null }[]) : []).find((m) => m.ref === media);
    setFaceEdit({ person, media, rect: ref?.rect ?? null });
  }

  function saveFace(person: string, media: string, rect: number[] | null) {
    const who = titleOf(person, working);
    stage(
      rect ? `${t("Identified")}: ${who}, ${photoTitle(media)}` : `${t("Box removed")}: ${who}, ${photoTitle(media)}`,
      (b) => setMediaRegion(b, person, media, rect as Region | null),
    );
  }

  async function notInPhoto(person: string, media: string) {
    const loaded = await loadIntoBase([{ cls: "Person", handle: person }]);
    if (!loaded[person]) return;
    stage(`${t("Not in the photo")}: ${titleOf(person, loaded)}, ${photoTitle(media)}`, (b) => removeMediaRef(b, person, media), false, loaded);
  }

  /** A box drawn in the full-size view and named: an existing person
   * (loaded first, if need be) or a new one, who gets a card by the photo. */
  async function addFace(media: string, rect: number[], who: FaceWho) {
    const loaded = "handle" in who ? await loadIntoBase([{ cls: "Person", handle: who.handle }]) : {};
    if ("handle" in who && !loaded[who.handle]) return;
    let person = "";
    const label = "handle" in who ? titleOf(who.handle, loaded) : faceWhoLabel(who);
    const change = stage(`${t("Identified")}: ${label}, ${photoTitle(media)}`, (b) => {
      person = buildFace(b, media, rect, who);
    }, false, loaded);
    if (change && opened && change.creates.includes(person)) {
      const near = positions[media] ?? positions[selectedHandle ?? ""];
      pinMadeAlongTheWay([person], [near ? { x: near.x + 220, y: near.y } : canvas.current?.center() ?? { x: 0, y: 0 }], applyChanges(opened.base, [...changes, change]));
    }
  }

  /** A box already in the full-size view moved, or taken away. */
  async function changeFaceBox(media: string, region: { type: string; handle: string }, change: BoxChange) {
    const cls = regionClass(region.type);
    const loaded = cls ? await loadIntoBase([{ cls, handle: region.handle }]) : {};
    if (!loaded[region.handle]) return;
    const did = change === "clear" ? t("Box removed") : change === "detach" ? t("Not in this image") : t("Box changed");
    stage(`${did}: ${titleOf(region.handle, loaded)}, ${photoTitle(media)}`, (b) => buildBoxChange(b, media, region.handle, change), false, loaded);
  }

  // --- selecting several cards -----------------------------------------------------
  const isPersonCard = (key: string) => working[key]?._class === "Person";

  /** Pins everyone on a relationship path, with the families joining them,
   * in a line between its two ends (already on the board). Cards only: the
   * tree doesn't change. */
  async function pinPath(steps: PathStep[]) {
    if (!file) return;
    const people = await loadIntoBase(steps.map((st) => ({ cls: "Person" as GrampsClass, handle: st.handle })));
    const cards = pathCards(steps, { ...working, ...people });
    const families = await loadIntoBase(cards.filter((c) => c.cls === "Family"));
    const records = { ...working, ...people, ...families };
    const a = positions[steps[0].handle];
    const b = positions[steps[steps.length - 1].handle];
    if (!a || !b) return;
    const n = Math.max(1, cards.length - 1);
    const fresh = cards
      .map((c, i) => ({ c, at: { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n } }))
      .filter(({ c }) => records[c.handle] && !file.cards.some((x) => x.handle === c.handle));
    if (!fresh.length) {
      canvas.current?.reveal(cards.map((c) => c.handle));
      return;
    }
    addCards(fresh.map(({ c, at }) => cardFor(c.handle, c.cls, at, records)));
  }

  // --- "Got a lead?" ---------------------------------------------------------------
  /** Pins records a guide step made or used, around card `anchor` (or the
   * middle of the screen), at the given offsets. */
  function pinAround(change: Change | null, spots: [string | null | undefined, number, number][], anchor: string | null, justLoaded: Records = {}) {
    if (!opened) return;
    const records = applyChanges({ ...justLoaded, ...opened.base }, change ? [...changes, change] : changes);
    const a = (anchor && positions[anchor]) || canvas.current?.center() || { x: 0, y: 0 };
    addCards(spots.filter(([h]) => h && records[h]).map(([h, dx, dy]) => cardFor(h!, records[h!]._class, { x: a.x + dx, y: a.y + dy }, records)));
  }
  const leadDoc = () => ({ media: lead?.media ?? null, citation: lead?.citation ?? null, attach: lead?.attach });
  // A loose end the guide made, taken back anywhere (Case notes, Ctrl+Z,
  // "Answer again"), takes its answer out of the guide too.
  useEffect(() => {
    const alive = new Set(changes.map((c) => c.id));
    setLead((l) => l && pruneLead(l, alive));
  }, [changes]);
  /** How many loose ends "Answer again" would take back, for each step. */
  const leadAgainCount = useMemo(() => {
    if (!lead) return {};
    const out: Partial<Record<LeadState["step"], number>> = {};
    for (const step of ["file", "what", "where", "occasion"] as const) {
      const ids = againIds(lead, step, changes);
      out[step] = ids.length ? withDependents(changes, ids).size : 0;
    }
    return out;
  }, [lead, changes]);
  const leadAnchor = () => lead?.citation ?? lead?.media ?? lead?.source ?? null;

  /** Pins the guide's Media card and moves on to "What is it?". */
  async function pickLeadMedia(media: string) {
    const loaded = await loadIntoBase([{ cls: "Media", handle: media }]);
    pinAround(null, [[media, -240, -120]], null, loaded);
    setLead((l) => l && goTo({ ...l, media }, "what"));
  }

  // Opened from a Media file's "Got a lead?" (#126): the guide starts on
  // that file, as if it had been picked in the first step. Once only, when
  // the new board has opened.
  useEffect(() => {
    if (!opened || !canSave) return;
    const media = takeLeadMedia(caseKey);
    if (!media) return;
    setLead({ ...NEW_LEAD });
    void pickLeadMedia(media);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const leadActions: LeadActions = {
    async onFile(f, folder) {
      const [media] = await uploadMediaFiles([f], folder);
      if (!media) return;
      uploaded.current.push(media);
      getViewStore(MEDIA_VIEW.key).requeryDebounced();
      notifications.show({
        color: "green",
        message: (folder ? t("Added to the tree's Media, in {folder}: {name}").replace("{folder}", folderLabel(folder)) : t("Added to the tree's Media: {name}")).replace("{name}", f.name),
      });
      await pickLeadMedia(media);
    },
    onMedia: pickLeadMedia,
    onWhat(title, kind, details, format) {
      let made = { source: "", citation: "" };
      const change = stage(`${t("New Source")}: ${title}`, (b) => {
        made = addLeadSource(b, title, lead?.media ?? null, lead?.attach, details, format);
      });
      if (!change) return;
      pinAround(change, [[made.source, 260, 0], [made.citation, 260, 240]], lead?.media ?? null);
      setLead((l) => l && goTo(madeFor({ ...l, title, kind, source: made.source, citation: made.citation }, "what", change.id), "where"));
    },
    async onSource(source, page, kind, details) {
      const loaded = await loadIntoBase([{ cls: "Source", handle: source }]);
      if (!loaded[source]) return;
      const sourceTitle = titleOf(source, loaded);
      let citation = "";
      const change = stage(`${t("New Citation")}: ${sourceTitle}${page ? `, ${page}` : ""}`, (b) => {
        citation = addLeadCitation(b, source, page, lead?.media ?? null, lead?.attach, details);
      }, false, loaded);
      if (!change) return;
      pinAround(change, [[source, 260, 0], [citation, 260, 240]], lead?.media ?? null, loaded);
      setLead((l) => l && goTo(madeFor({ ...l, title: page ? `${sourceTitle}, ${page}` : sourceTitle, kind, source, citation }, "what", change.id), "who"));
    },
    async onWhere(repo) {
      const source = lead?.source;
      if (!source) return setLead((l) => l && goTo(l, "who"));
      const loaded = "handle" in repo ? await loadIntoBase([{ cls: "Repository", handle: repo.handle }]) : {};
      let made = "";
      const change = stage(`${t("Kept at")}: ${"handle" in repo ? titleOf(repo.handle, loaded) : repo.name}`, (b) => {
        made = addLeadRepository(b, source, repo);
      }, false, loaded);
      pinAround(change, [[made, 520, 0]], source, loaded);
      setLead((l) => l && goTo(change ? madeFor({ ...l, repo: made }, "where", change.id) : l, "who"));
    },
    async onPerson(who) {
      const loaded = "handle" in who ? await loadIntoBase([{ cls: "Person", handle: who.handle }]) : {};
      if ("handle" in who && !loaded[who.handle]) return;
      let person = "";
      const name = "handle" in who ? titleOf(who.handle, loaded) : [who.first, who.surname].filter(Boolean).join(" ");
      const change = stage(t("In “{document}”: {name}").replace("{document}", lead?.title || t("the document")).replace("{name}", name), (b) => {
        person = addLeadPerson(b, leadDoc(), who);
      }, false, loaded);
      if (!person && "handle" in who) person = who.handle;
      if (!person) return;
      const n = lead?.people.length ?? 0;
      pinAround(change, [[person, -260 + 220 * (n % 3), 260 + 220 * Math.floor(n / 3)]], leadAnchor(), loaded);
      const isNew = !("handle" in who);
      setLead((l) => l && madeFor({ ...l, people: [...l.people, person], newPeople: isNew ? [...l.newPeople, person] : l.newPeople }, `person:${person}`, change?.id));
    },
    async onRelate(person, choice, label, recs) {
      let made: Change | null = null;
      if (choice) {
        // Tying someone in needs their relatives' records (and families) on the board.
        const items = Object.values(recs).filter((r) => (r._class === "Person" || r._class === "Family") && !working[r.handle]).map((r) => ({ cls: r._class, handle: r.handle }));
        const loaded = items.length ? await loadIntoBase(items, recs) : {};
        const change = stage(`${titleOf(person, working)}: ${label}`, choice.build, false, loaded);
        made = change;
        if (change && opened) pinMadeAlongTheWay(change.creates, [positions[person] ?? canvas.current?.center() ?? { x: 0, y: 0 }], applyChanges({ ...loaded, ...opened.base }, [...changes, change]));
      }
      setLead((l) => l && madeFor({ ...l, rels: { ...l.rels, [person]: label } }, `rel:${person}`, made?.id));
    },
    async onEvent({ occasion, who1, who2, existing, date, place, otherName, records: recs }) {
      const wedding = occasion.type === "MARRIAGE";
      const need: { cls: GrampsClass; handle: string }[] = [];
      for (const h of [who1, wedding ? who2 : null]) {
        if (!h) continue;
        need.push({ cls: "Person", handle: h });
        for (const f of Array.isArray(recs[h]?.family_list) ? (recs[h].family_list as string[]) : []) need.push({ cls: "Family", handle: f });
      }
      if (existing) {
        need.push({ cls: "Event", handle: existing.event });
        if (existing.family) need.push({ cls: "Family", handle: existing.family });
      }
      if (place && "handle" in place) need.push({ cls: "Place", handle: place.handle });
      const loaded = await loadIntoBase(need, recs);
      const eventPeople = wedding ? [who1, who2].filter((h): h is string => !!h) : who1 ? [who1] : [];
      const whoNames = eventPeople.map((h) => titleOf(h, { ...loaded, ...working })).join(" & ");
      let event = "";
      let spots: [string | undefined, number, number][] = [];
      let change;
      if (existing) {
        event = existing.event;
        change = stage(`${t("Evidence for")}: ${titleOf(event, loaded)}`, (b) => citeExistingEvent(b, event, leadDoc()), false, loaded);
        spots = [[event, 260, 30], [existing.family, 260, -220]];
      } else {
        let made: { event: string; family?: string; place?: string } = { event: "" };
        change = stage(`${t("New {type}").replace("{type}", connectionLabel(occasion.label))}${whoNames ? `: ${whoNames}` : ""}`, (b) => {
          made = addLeadEvent(b, leadDoc(), occasion, { who1, who2: wedding ? who2 : null, date, place, otherName });
        }, false, loaded);
        event = made.event;
        spots = [[made.event, 260, 30], [made.place, 520, 30], [made.family, 260, -220]];
      }
      if (!event) return;
      pinAround(change ?? null, spots, leadAnchor(), loaded);
      const others = (lead?.people ?? []).filter((h) => !eventPeople.includes(h));
      setLead((l) => l && goTo(madeFor({ ...l, event, eventPeople }, "occasion", change?.id), others.length ? "roles" : "done"));
    },
    onRole(person, role) {
      const event = lead?.event;
      if (!event) return;
      const change = stage(t(role.phrase).replace("{person}", titleOf(person, working)).replace("{event}", titleOf(event, { ...peek, ...working })), (b) => setLeadRole(b, person, event, role, !!lead?.roles[person]));
      setLead((l) => l && madeFor({ ...l, roles: { ...l.roles, [person]: role.label } }, `role:${person}`, change?.id));
    },
    onHome(h) {
      setHomePersonHandle(h);
      setHome(h);
    },
    onSave: () => setSaveOpen(true),
    onStep: (step) => setLead((l) => l && goTo(l, step)),
    onAgain(step) {
      if (!lead) return;
      const ids = againIds(lead, step, changes);
      const removed = ids.length ? takeBackChange(ids) : [];
      if (removed.length) notifications.show({ message: removed.length === 1 ? `${t("Took back")}: ${removed[0].label}` : t("Took back {n} loose ends.").replace("{n}", String(removed.length)) });
      // The rest of the answer goes when the board's loose ends update
      // (pruneLead); the file isn't a loose end, so it goes here.
      if (step === "file") setLead((l) => l && { ...l, media: null });
    },
    onAttach: (attach) => setLead((l) => l && { ...l, attach }),
    onAnother: () => setLead({ ...NEW_LEAD }),
    onClose: () => setLead(null),
  };

  /** A new, empty sticky note near the middle of the screen, selected so
   * it can be written straight away. */
  function addSticky() {
    setAdding(false);
    const c = canvas.current?.center() ?? { x: 0, y: 0 };
    const id = createHandle();
    setFile((f) => f && { ...f, stickies: [...f.stickies, { id, text: "", x: c.x + (f.stickies.length % 4) * 24, y: c.y - 80 + (f.stickies.length % 4) * 24 }] });
    setLead(null);
    setSelection({ kind: "sticky", id });
  }

  function mainPhoto(person: string, media: string) {
    stage(`${t("Photo on the card")}: ${titleOf(person, working)} → ${photoTitle(media)}`, (b) => makeMainPhoto(b, person, media));
  }

  /** Pins up records (loading the ones not loaded yet), near card `near`
   * or the middle of the screen. One record is selected after (unless
   * `keepSelection`, for pins from the sidebar's lists, which stay on the
   * card being read); several are shown together. */
  async function pinUpMany(items: { cls: GrampsClass; handle: string }[], near?: string, keepSelection = false) {
    if (!opened || !file) return;
    const fresh = items.filter((i) => !file.cards.some((c) => c.handle === i.handle));
    if (!fresh.length) {
      if (items.length === 1 && !keepSelection) setSelection({ kind: "card", id: items[0].handle });
      canvas.current?.reveal(items.map((i) => i.handle));
      return;
    }
    const loaded = await loadIntoBase(fresh);
    const found = fresh.filter((i) => loaded[i.handle]);
    if (!found.length) return;
    const p = near && positions[near] ? { x: positions[near].x + 260, y: positions[near].y } : canvas.current?.center() ?? { x: 0, y: 0 };
    const records = { ...working, ...loaded };
    addCards(found.map((i) => cardFor(i.handle, i.cls, p, records)), found.length === 1 && !keepSelection ? found[0].handle : undefined);
  }
  const pinUp = (cls: GrampsClass, handle: string, near?: string, keepSelection = false) => pinUpMany([{ cls, handle }], near, keepSelection);

  function createNew(b: ChangeBuilder, cls: GrampsClass): string {
    switch (cls) {
      case "Person": return newPerson(b, {});
      case "Family": return b.create("Family");
      case "Event": return newEvent(b, "UNKNOWN");
      case "Place": return newPlace(b, "");
      case "Source": return newSource(b, "");
      case "Citation": return b.create("Citation");
      case "Repository": return newRepository(b, "");
      case "Note": return newNote(b, "");
      default: return b.create(cls);
    }
  }

  /** The write-up, as a new note pinned on the board (a loose end). */
  function saveWriteUp() {
    if (!file) return;
    const text = writeUpText(writeUpBlocks);
    let made = "";
    const change = stage(t("New note: write-up of {file}").replace("{file}", file.name), (b) => {
      made = newNote(b, text, WRITE_UP_NOTE_TYPE);
    });
    if (!change) return;
    setWriteUp(null);
    addCards([cardFor(made, "Note", canvas.current?.center() ?? { x: 0, y: 0 }, {})], made);
  }

  function createLoose(cls: GrampsClass) {
    let made = "";
    const change = stage(t(NEW_LABEL[cls]), (b) => {
      made = createNew(b, cls);
    });
    if (!change) return;
    setAdding(false);
    addCards([cardFor(made, cls, canvas.current?.center() ?? { x: 0, y: 0 }, {})], made);
  }

  /** Cards for records a tie made along the way (the citation between a
   * source and what it's evidence for), placed between the two ends, so the
   * yarn they carry shows. */
  function pinMadeAlongTheWay(created: string[], ends: Point[], records: Records) {
    if (!created.length) return;
    const mid = { x: ends.reduce((a, p) => a + p.x, 0) / ends.length, y: ends.reduce((a, p) => a + p.y, 0) / ends.length };
    addCards(created.filter((h) => records[h]).map((h) => cardFor(h, records[h]._class, mid, records)));
  }

  function tie(option: ConnectOption, from: string, to: string) {
    const change = stage(`${t("Tie")}: ${option.label}`, option.build);
    setMenu(null);
    if (change && opened) pinMadeAlongTheWay(change.creates, [positions[from], positions[to]], applyChanges(opened.base, [...changes, change]));
  }

  function createTied(from: string, cls: GrampsClass, index: number, at: Point) {
    let made = "";
    const fromTitle = titleOf(from, working);
    const change = stage(t("{new}, tied to {record}").replace("{new}", t(NEW_LABEL[cls])).replace("{record}", fromTitle), (b) => {
      made = createNew(b, cls);
      const options = connectOptions(working, b.get(from)!, b.get(made)!);
      options[index]?.build(b);
    });
    setMenu(null);
    if (!change || !opened) return;
    addCards([cardFor(made, cls, at, {})], made);
    pinMadeAlongTheWay(change.creates.filter((h) => h !== made), [positions[from], at], applyChanges(opened.base, [...changes, change]));
  }

  /** A "What's Next?" gap, clicked: makes what's missing, tied to the card
   * (a birth, the parents' family, the other partner, ...), and selects it
   * to be filled in. A gap filled in on the card itself just shows the card. */
  function fillGap(handle: string, what: string) {
    const fill = GAP_FILLS[what];
    if (!fill || !canSave) {
      setSelection({ kind: "card", id: handle });
      canvas.current?.reveal([handle]);
      return;
    }
    let made = "";
    const change = stage(t("{new} ({what}), tied to {record}").replace("{new}", t(NEW_LABEL[fill.cls])).replace("{what}", t(what)).replace("{record}", titleOf(handle, working)), (b) => {
      made = fill.build(b, handle);
    });
    if (!change) return;
    const p = positions[handle] ?? canvas.current?.center() ?? { x: 0, y: 0 };
    // Parents go above, everything else beside.
    const at = what === "parents" ? { x: p.x, y: p.y - 220 } : { x: p.x + 260, y: p.y };
    addCards([cardFor(made, fill.cls, at, {})], made);
  }

  function editCard(handle: string, edit: CardEdit) {
    const who = titleOf(handle, working) || t(CLASS_LABEL[working[handle]._class]);
    switch (edit.kind) {
      case "personName":
        stage(`${t("Name")}: ${who} → ${[edit.first, edit.surname].filter(Boolean).join(" ")}`, (b) => setPersonName(b, handle, edit.first, edit.surname));
        break;
      case "gender":
        stage(t("Sex of {person}").replace("{person}", who), (b) => b.set(handle, "gender", edit.gender), true);
        break;
      case "field":
        // Named by the field, so typing in it again replaces this loose end.
        stage(`${who}: ${t(edit.label)}`, (b) => b.set(handle, edit.field, edit.value), true);
        break;
      case "eventType":
        stage(t("Type of {record} → {type}").replace("{record}", who).replace("{type}", t(edit.name)), (b) => setEventType(b, handle, edit.typeKey ?? "CUSTOM", edit.typeKey ? "" : edit.name));
        break;
      case "placeName":
        stage(`${t("Place Name")} → ${edit.name}`, (b) => {
          const name = { ...(working[handle].name as Record<string, unknown>), value: edit.name };
          b.set(handle, "name", name);
          b.set(handle, "title", edit.name);
        });
        break;
      case "eventDate":
        // Named by the field, so changing it again replaces this loose end.
        stage(`${who}: ${t("date")}`, (b) => b.set(handle, "date", edit.date ?? makeDate({})), true);
        break;
      case "eventPlace":
        stage(`${who}: ${t("place")}`, (b) => setEventPlace(b, handle, edit.place), true);
        break;
      case "eventNewPlace": {
        let made = "";
        const change = stage(t("{person}: new place {place}").replace("{person}", who).replace("{place}", edit.name), (b) => {
          made = newPlace(b, edit.name);
          setEventPlace(b, handle, made);
        });
        // A new record gets a card, like any made along the way.
        if (change && opened) pinMadeAlongTheWay([made], [{ x: positions[handle].x + 200, y: positions[handle].y }], applyChanges(opened.base, [...changes, change]));
        break;
      }
      case "noteText":
        stage(`${who}: ${t("text")}`, (b) => b.set(handle, "text", { ...(working[handle].text as Record<string, unknown>), string: edit.text }), true);
        break;
    }
  }

  /** Where every card and sticky note is, by key (stickyKey() for a note). */
  const placesNow = (f: CaseFile): Record<string, Point> => ({
    ...Object.fromEntries(f.cards.map((c) => [c.handle, { x: c.x, y: c.y }])),
    ...Object.fromEntries(f.stickies.map((n) => [stickyKey(n.id), { x: n.x, y: n.y }])),
  });

  /** Moves cards and sticky notes (by key) to `targets` over a moment, so
   * the eye can follow them. */
  const glide = useRef<number | null>(null);
  function glideTo(targets: Record<string, Point>, then?: () => void) {
    if (!file) return;
    if (glide.current) cancelAnimationFrame(glide.current);
    const from = placesNow(file);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    const ms = reduce ? 0 : 450;
    const step = (now: number) => {
      const k = ms ? Math.min(1, (now - start) / ms) : 1;
      const e = 1 - Math.pow(1 - k, 3);
      setFile((f) => f && {
        ...f,
        cards: f.cards.map((c) => {
          const a = from[c.handle];
          const b = targets[c.handle];
          return a && b ? { ...c, x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e } : c;
        }),
        stickies: f.stickies.map((n) => {
          const a = from[stickyKey(n.id)];
          const b = targets[stickyKey(n.id)];
          return a && b ? { ...n, x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e } : n;
        }),
      });
      if (k < 1) glide.current = requestAnimationFrame(step);
      else {
        glide.current = null;
        then?.();
      }
    };
    glide.current = requestAnimationFrame(step);
  }

  /** Moves cards and notes to `targets`, with an Undo that glides them back. */
  function rearrange(targets: Record<string, Point>, message: string, then?: () => void) {
    if (!file) return;
    const now = placesNow(file);
    const before = Object.fromEntries(Object.keys(targets).filter((k) => now[k]).map((k) => [k, now[k]]));
    glideTo(targets, then);
    showUndoAction({ message, onUndo: () => glideTo(before) });
  }

  /** The sticky notes with these keys (all of them without `only`), laid
   * out like cards: by key, with their outline. */
  const noteItems = (only?: Set<string>) =>
    (file?.stickies ?? [])
      .filter((n) => !only || only.has(stickyKey(n.id)))
      .map((n) => ({ handle: stickyKey(n.id), x: n.x, y: n.y, box: corkboardSkin.stickyBox(n.text), about: n.about ?? [] }));

  function tidy() {
    const items = [
      ...cards.map((c) => ({ handle: c.handle, x: positions[c.handle].x, y: positions[c.handle].y, box: corkboardSkin.cardBox(c) })),
      ...noteItems(),
    ];
    rearrange(cleanUp(items), t("Cleaned up the board."), () => canvas.current?.fit());
  }

  /** Cards and sticky notes `only`, by key (the toolbar: everything), as a
   * family tree. */
  function arrange(how: ArrangeHow, only?: string[]) {
    const keys = new Set(only ?? []);
    const which = only ? cards.filter((c) => keys.has(c.handle)) : cards;
    const notes = noteItems(only ? keys : undefined);
    if (which.length + notes.length < 2) return;
    const handles = new Set(which.map((c) => c.handle));
    const links: ArrangeLinks = { parents: [], children: [], ties: yarn.map((y) => [y.a, y.b] as [string, string]) };
    for (const c of which) {
      const r = working[c.handle];
      if (r?._class !== "Family") continue;
      for (const p of [r.father_handle, r.mother_handle]) if (typeof p === "string" && handles.has(p)) links.parents.push([c.handle, p]);
      for (const ch of Array.isArray(r.child_ref_list) ? r.child_ref_list : []) {
        const ref = (ch as { ref?: unknown }).ref;
        if (typeof ref === "string" && handles.has(ref)) links.children.push([c.handle, ref]);
      }
    }
    links.about = notes.flatMap((n) => n.about.filter((h) => handles.has(h)).map((h) => [n.handle, h] as [string, string]));
    const items = [
      ...which.map((c) => ({ handle: c.handle, cls: c.cls, x: positions[c.handle].x, y: positions[c.handle].y, box: corkboardSkin.cardBox(c) })),
      ...notes.map((n) => ({ handle: n.handle, cls: "Sticky" as const, x: n.x, y: n.y, box: n.box })),
    ];
    const all = !only;
    const n = String(which.length);
    rearrange(
      how === "tree" ? arrangeAsTree(items, links) : arrangeInCircles(items, links),
      how === "tree"
        ? all ? t("Arranged the board as a family tree.") : t("Arranged {n} cards as a family tree.").replace("{n}", n)
        : all ? t("Arranged the board in circles.") : t("Arranged {n} cards in circles.").replace("{n}", n),
      () => (all ? canvas.current?.fit() : canvas.current?.reveal(items.map((i) => i.handle))),
    );
  }

  /** Takes back loose end `id` (and what depends on it), and takes the
   * cards of any records it had made off the board. */
  function takeBackChange(id: string | string[]): Change[] {
    const result = takeBack(changes, id);
    const unmade = new Set(result.removed.flatMap((c) => c.creates));
    setChanges(result.changes);
    if (unmade.size) setFile((f) => f && { ...f, cards: f.cards.filter((c) => !unmade.has(c.handle)) });
    return result.removed;
  }

  /** `f` without card `handle`, and no sticky note still about it. */
  const withoutCard = (f: CaseFile, handle: string): CaseFile => ({
    ...f,
    cards: f.cards.filter((c) => c.handle !== handle),
    stickies: f.stickies.map((n) => (n.about?.includes(handle) ? { ...n, about: n.about.filter((h) => h !== handle) } : n)),
  });

  /** Takes cards off the board (the tree never changes), with an Undo that
   * puts them back where they were, with sticky notes' lines to them. */
  function takeOff(...handles: string[]) {
    if (!file) return;
    const gone = new Set(handles);
    const removed = file.cards.filter((c) => gone.has(c.handle));
    if (!removed.length) return;
    const about = Object.fromEntries(
      file.stickies.map((n) => [n.id, (n.about ?? []).filter((h) => gone.has(h))] as const).filter(([, hs]) => hs.length),
    );
    setFile((f) => f && handles.reduce(withoutCard, f));
    setSelection(null);
    showUndoAction({
      message: removed.length === 1
        ? t("Unpinned. Nothing in the tree changed.")
        : t("Unpinned {n} cards. Nothing in the tree changed.").replace("{n}", String(removed.length)),
      onUndo: () =>
        setFile((f) => {
          if (!f) return f;
          const back = removed.filter((c) => !f.cards.some((x) => x.handle === c.handle));
          return {
            ...f,
            cards: [...f.cards, ...back],
            stickies: f.stickies.map((n) => (about[n.id] ? { ...n, about: [...new Set([...(n.about ?? []), ...about[n.id]])] } : n)),
          };
        }),
    });
  }

  /** Sets the size of several cards at once. */
  function resize(handles: string[], size: CardSize) {
    const which = new Set(handles);
    setFile((f) => f && { ...f, cards: f.cards.map((c) => (which.has(c.handle) ? { ...c, size } : c)) });
  }

  function discardDraft(handle: string) {
    const creator = changes.find((c) => c.creates.includes(handle));
    if (creator) {
      const removed = takeBackChange(creator.id);
      notifications.show({ message: removed.length > 1 ? t("Discarded {n} loose ends").replace("{n}", String(removed.length)) : t("Discarded the draft") });
    }
    setFile((f) => f && withoutCard(f, handle));
    setSelection(null);
  }

  function snipYarn(y: Yarn) {
    stage(`${t("Remove connection")}: ${titleOf(y.a, working)} — ${connectionLabel(y.label)} — ${titleOf(y.b, working)}`, (b) => snip(b, y));
  }
  /** Retie: take back the loose end that snipped it. */
  function retie(y: Yarn) {
    if (!opened) return;
    for (let i = changes.length - 1; i >= 0; i--) {
      const without = changes.filter((_, j) => j !== i);
      if (deriveYarn(applyChanges(opened.base, without), onBoard).some((x) => x.id === y.id)) {
        takeBackChange(changes[i].id);
        return;
      }
    }
  }
  function pullOut(y: Yarn) {
    if (!opened) return;
    for (let i = changes.length - 1; i >= 0; i--) {
      const without = changes.filter((_, j) => j !== i);
      if (!deriveYarn(applyChanges(opened.base, without), onBoard).some((x) => x.id === y.id)) {
        takeBackChange(changes[i].id);
        setSelection(null);
        return;
      }
    }
  }

  // Leads' names: load the records a selected card points at (not pinned up).
  useEffect(() => {
    if (selection?.kind !== "card" || !working[selection.id]) return;
    const sel = working[selection.id];
    const leads = [...leadsOf(sel), ...associationsOf(sel).map((a) => ({ handle: a.handle, cls: "Person" as const }))]
      .filter((l) => !working[l.handle] && !peek[l.handle]);
    if (!leads.length) return;
    let cancelled = false;
    (async () => {
      const found: Records = {};
      for (const cls of GRAMPS_CLASSES) {
        const hs = leads.filter((l) => l.cls === cls).map((l) => l.handle);
        if (hs.length) Object.assign(found, await loadRecords(cls, hs).catch(() => ({})));
      }
      if (!cancelled) setPeek((p) => ({ ...p, ...found }));
    })();
    return () => {
      cancelled = true;
    };
  }, [selection, working, peek]);

  // What the selected citation supports, pinned or not, for "What it says":
  // the events whose facts it offers and the people a fact can be about.
  // Tried once each. A citation not saved yet has nothing citing it there.
  const usesTried = useRef(new Set<string>());
  useEffect(() => {
    if (selection?.kind !== "card" || !opened?.base[selection.id]) return;
    const citation = working[selection.id];
    if (citation?._class !== "Citation" || usesTried.current.has(citation.handle)) return;
    usesTried.current.add(citation.handle);
    loadCitationUses(citation, withKin)
      .catch(() => ({}) as Records)
      .then((found) => {
        if (Object.keys(found).length) setPeek((p) => ({ ...p, ...found }));
      });
  }, [selection, opened, working, withKin]);

  // People's and families' events not pinned up: loaded so their cards can
  // count the ones with no evidence. Tried once each, like family members below.
  const eventsTried = useRef(new Set<string>());
  useEffect(() => {
    const wanted = new Set<string>();
    for (const h of onBoard) {
      const r = working[h];
      if (r._class !== "Person" && r._class !== "Family") continue;
      for (const e of Array.isArray(r.event_ref_list) ? r.event_ref_list : []) {
        const ref = (e as { ref?: unknown }).ref;
        if (typeof ref === "string" && ref && !working[ref] && !eventsTried.current.has(ref)) wanted.add(ref);
      }
    }
    if (!wanted.size) return;
    for (const h of wanted) eventsTried.current.add(h);
    loadRecords("Event", [...wanted])
      .catch(() => ({}) as Records)
      .then((found) => {
        if (Object.keys(found).length) setPeek((p) => ({ ...p, ...found }));
      });
  }, [working, onBoard]);

  // The citations of pinned events, pinned or not: whether an event's date
  // rests only on secondary information depends on all of them. Tried once
  // each.
  const eventCitesTried = useRef(new Set<string>());
  useEffect(() => {
    const wanted = new Set<string>();
    for (const h of onBoard) {
      const r = working[h];
      if (r._class !== "Event" || !Array.isArray(r.citation_list)) continue;
      for (const c of r.citation_list as string[]) if (!working[c] && !eventCitesTried.current.has(c)) wanted.add(c);
    }
    if (!wanted.size) return;
    for (const h of wanted) eventCitesTried.current.add(h);
    loadRecords("Citation", [...wanted])
      .catch(() => ({}) as Records)
      .then((found) => {
        if (Object.keys(found).length) setPeek((p) => ({ ...p, ...found }));
      });
  }, [working, onBoard]);

  // Pinned citations' sources, and those sources' first repositories (for
  // the Enhanced format), not pinned up: loaded so the citation can be
  // written out. Tried once each, like family members below. A write-up
  // with every citation also needs those citations themselves, and the
  // places of the events it tells about.
  const citeTried = useRef(new Set<string>());
  useEffect(() => {
    if (!file) return;
    const wanted: Record<"Citation" | "Place", Set<string>> = { Citation: new Set(), Place: new Set() };
    if (writeUp?.all) for (const h of writeUpCitations(file, withKin)) if (!withKin[h] && !citeTried.current.has(h)) wanted.Citation.add(h);
    if (writeUp) {
      for (const r of Object.values(withKin)) {
        const place = r._class === "Event" ? r.place : null;
        if (typeof place === "string" && place && !withKin[place] && !citeTried.current.has(place)) wanted.Place.add(place);
      }
    }
    for (const cls of ["Citation", "Place"] as const) {
      if (!wanted[cls].size) continue;
      for (const h of wanted[cls]) citeTried.current.add(h);
      loadRecords(cls, [...wanted[cls]])
        .catch(() => ({}) as Records)
        .then((found) => {
          if (Object.keys(found).length) setPeek((p) => ({ ...p, ...found }));
        });
    }
  }, [file, withKin, writeUp]);
  useEffect(() => {
    const wanted: Record<"Source" | "Repository", Set<string>> = { Source: new Set(), Repository: new Set() };
    for (const h of citedHandles) {
      const r = withKin[h];
      if (r?._class !== "Citation") continue;
      const needs = citationTextNeeds(r, withKin);
      if (needs.source && !withKin[needs.source] && !citeTried.current.has(needs.source)) wanted.Source.add(needs.source);
      if (needs.repository && !withKin[needs.repository] && !citeTried.current.has(needs.repository)) wanted.Repository.add(needs.repository);
    }
    for (const cls of ["Source", "Repository"] as const) {
      if (!wanted[cls].size) continue;
      for (const h of wanted[cls]) citeTried.current.add(h);
      loadRecords(cls, [...wanted[cls]])
        .catch(() => ({}) as Records)
        .then((found) => {
          if (Object.keys(found).length) setPeek((p) => ({ ...p, ...found }));
        });
    }
  }, [withKin, citedHandles]);

  // The people a write-up's facts name (by Gramps ID), so it can say who.
  // Tried once each.
  const namedTried = useRef(new Set<string>());
  useEffect(() => {
    if (!writeUp) return;
    const known = new Set(Object.values(withKin).filter((r) => r._class === "Person").map((r) => r.gramps_id));
    const wanted = new Set(citedHandles.flatMap((h) => factsOf(withKin[h]).flatMap((f) => f.fact.people)).filter((id) => !known.has(id) && !namedTried.current.has(id)));
    if (!wanted.size) return;
    for (const id of wanted) namedTried.current.add(id);
    loadPeopleById([...wanted])
      .catch(() => ({}) as Records)
      .then((found) => {
        if (Object.keys(found).length) setPeek((p) => ({ ...p, ...found }));
      });
  }, [writeUp, withKin, citedHandles]);

  // Citations in a tree template: the server renders the saved citation
  // and source (store/citationTemplate.ts), one request per line per
  // template for all of them.
  useEffect(() => {
    type Templated = Extract<BoardCitationText, { kind: "template" }>;
    const jobs = new Map<string, { template: Templated["template"]; handles: string[]; sources: Set<string> }>();
    for (const [h, text] of Object.entries(citationTexts)) {
      if (text?.kind !== "template" || !text.saved) continue;
      const key = templateKey(h);
      if (!key || templateLines[h]?.key === key) continue;
      const job = jobs.get(text.template.id) ?? { template: text.template, handles: [], sources: new Set<string>() };
      job.handles.push(h);
      if (text.source) job.sources.add(text.source);
      jobs.set(text.template.id, job);
    }
    if (!jobs.size) return;
    const controller = new AbortController();
    for (const { template, handles, sources } of jobs.values()) {
      const keys = Object.fromEntries(handles.map((h) => [h, templateKey(h)!]));
      Promise.all([
        template.source.trim() ? renderTemplateFor(SOURCE_VIEW.endpoint, template.source, [...sources], controller.signal) : new Map<string, TemplateRun[]>(),
        template.citation.trim() ? renderTemplateFor(CITATION_VIEW.endpoint, template.citation, handles, controller.signal) : new Map<string, TemplateRun[]>(),
      ])
        .then(([sourceLines, citationLines]) => {
          const out: Record<string, { key: string; lines: TemplateRun[][] }> = {};
          for (const h of handles) {
            const source = (citationTexts[h] as Templated).source;
            const lines = [source ? sourceLines.get(source) ?? [] : [], citationLines.get(h) ?? []].filter((l) => l.some((run) => run.text));
            out[h] = { key: keys[h], lines };
          }
          setTemplateLines((m) => ({ ...m, ...out }));
        })
        // A template that fails here keeps the Legacy stand-in; the
        // Citation panel shows the error where it can be fixed.
        .catch(() => {});
    }
    return () => controller.abort();
  }, [citationTexts, templateKey, templateLines]);

  // Family cards' members (parents and children) not pinned up: loaded for
  // their names. Each handle is tried once, so ones the user can't see
  // (private) aren't asked for again and again.
  const kinTried = useRef(new Set<string>());
  useEffect(() => {
    const wanted = new Set<string>();
    for (const r of Object.values(working)) {
      if (r._class !== "Family" || !onBoard.has(r.handle)) continue;
      for (const h of [r.father_handle, r.mother_handle, ...(Array.isArray(r.child_ref_list) ? r.child_ref_list.map((c) => (c as { ref?: unknown }).ref) : [])])
        if (typeof h === "string" && h && !working[h] && !kinTried.current.has(h)) wanted.add(h);
    }
    if (!wanted.size) return;
    for (const h of wanted) kinTried.current.add(h);
    // Not cancelled when the board changes again: these handles are marked
    // tried, so this load is the only one that will fetch them.
    loadRecords("Person", [...wanted])
      .catch(() => ({}) as Records)
      .then((found) => {
        if (Object.keys(found).length) setPeek((p) => ({ ...p, ...found }));
      });
  }, [working, onBoard]);

  // Who's marked in the selected photo, from every record whose reference
  // to it has a region (usually people's faces).
  const selectedHandle = selection?.kind === "card" ? selection.id : null;
  const selectedIsPhoto = !!selectedHandle && working[selectedHandle]?._class === "Media" && !!opened?.base[selectedHandle];
  // The photo shown full size, else the selected photo card.
  const photoInView = lightbox?.media ?? (selectedIsPhoto ? selectedHandle : null);
  useEffect(() => {
    if (!photoInView) {
      setInPhoto(null);
      return;
    }
    const media = photoInView;
    setInPhoto({ media, subjects: null });
    const controller = new AbortController();
    (async () => {
      try {
        const detail = await fetchObjectExtended(await getToken(), MEDIA_VIEW, media, controller.signal);
        setInPhoto({ media, subjects: subjectsFromBacklinks(detail, media) });
      } catch {
        if (!controller.signal.aborted) setInPhoto({ media, subjects: [] });
      }
    })();
    return () => controller.abort();
  }, [photoInView]);

  // The case's discussion, once it's saved.
  const noteHandle = opened?.note?.handle ?? null;
  useEffect(() => {
    setTopic(null);
    if (!noteHandle) return;
    let cancelled = false;
    (async () => {
      try {
        const found = await findCaseTopic(await getToken(), noteHandle);
        if (!cancelled) setTopic(found ?? "none");
      } catch {
        if (!cancelled) setTopic("none");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [noteHandle]);

  async function discuss() {
    if (!noteHandle || !file) return;
    try {
      let handle = topic && topic !== "none" ? topic : null;
      if (!handle) {
        handle = await startCaseTopic(await getToken(), noteHandle, file.name, file.question);
        setTopic(handle);
      }
      openTopicWindow(handle);
    } catch (err) {
      notifications.show({ color: "red", message: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Back to the Case Files list, on this case. Unsaved work stays in this
   * browser for next time. */
  /** Back to Case Files. With unsaved work, asks first: save it, keep it in
   * this browser for later, or throw it away. */
  const [closeAsk, setCloseAsk] = useState(false);
  function close(how: "ask" | "keep" | "discard" = "ask") {
    if (how === "ask" && dirty && canSave) {
      setCloseAsk(true);
      return;
    }
    if (opened && file && (dirty || lead) && how !== "discard") writeDraft(opened.caseKey, draftOf(opened, file, changes, lead));
    if (opened && how === "discard") {
      discarded.current = true;
      clearDraft(opened.caseKey);
      if (deleteUploads && uploaded.current.length) void deleteUploaded(uploaded.current.splice(0));
    }
    setCloseAsk(false);
    window.location.hash = formatHash({ viewKey: CASE_FILE_VIEW.key, handle: opened?.note?.handle });
  }

  // Ctrl/Cmd+Z takes back the last loose end; Escape closes the board's own
  // menus and deselects, one step at a time when a sidebar menu is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement | null)?.tagName ?? "")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && changes.length) {
        e.preventDefault();
        const last = changes[changes.length - 1];
        takeBackChange(last.id);
        notifications.show({ message: `${t("Took back")}: ${last.label}` });
      }
      if (e.key === "Escape" && !inMenuOrDialog(e.target)) {
        setMenu(null);
        setSelection(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changes]);

  async function save() {
    if (!opened || !file) return;
    setSaving(true);
    try {
      // Saving marks every card as looked at now. Cards for new records whose
      // loose ends are unticked stay in this browser's draft, not the case file.
      const unticked = new Set(changes.filter((c) => c.off).flatMap((c) => c.creates));
      const content: CaseFile = {
        ...file,
        cards: file.cards.filter((c) => !unticked.has(c.handle)).map((c) => {
          const r = opened.base[c.handle];
          return { ...c, seenChange: r ? (r.change as number) : c.seenChange, gramps_id: r?.gramps_id ?? c.gramps_id, label: titleOf(c.handle, working) || c.label };
        }),
      };
      const saved = await saveBoard(opened.base, changes, `Evidence Board: ${file.name}`, { caseFile: { note: opened.note, content } });
      clearDraft(opened.caseKey);
      setSaveOpen(false);
      // What the guide made is in the tree now, not loose ends to take back.
      setLead((l) => l && { ...l, made: {} });
      // The Case Files list shows the case's name and card count from the
      // case file: bring it up to date now rather than on the next poll.
      getViewStore(CASE_FILE_VIEW.key).requeryDebounced();
      const noteHandle = saved?.caseNote?.handle ?? opened.note?.handle;
      // Unticked loose ends stay for later: kept as the new case's draft.
      const rest = changes.filter((c) => c.off).map((c) => ({ ...c, off: false }));
      if (noteHandle && rest.length) writeDraft(noteHandle, { ...draftOf(opened, { ...content, cards: [...content.cards, ...file.cards.filter((c) => unticked.has(c.handle))] }, rest), noteChange: AFTER_OWN_SAVE });
      setTreeRevision((n) => n + 1);
      // Saved records may use the files uploaded so far: Discard no longer offers to delete them.
      uploaded.current = [];
      if (saved) {
        notifications.show({
          color: "green",
          title: t("Saved"),
          // Long enough to reach its Undo (the default 4 s isn't).
          autoClose: 12000,
          message: (
            <Group gap="xs">
              <Text size="sm">{t("Saved as one change.")}</Text>
              <Anchor
                component="button"
                size="sm"
                onClick={async () => {
                  try {
                    await undoSave(saved);
                    setTreeRevision((n) => n + 1);
                    notifications.show({ color: "blue", message: t("Undone. The tree is back to how it was.") });
                    if (opened.note && noteHandle) await load(noteHandle);
                    else window.location.hash = formatHash({ viewKey: CASE_FILE_VIEW.key });
                  } catch (err) {
                    notifications.show({ color: "red", message: err instanceof Error ? err.message : String(err) });
                  }
                }}
              >
                {t("Undo")}
              </Anchor>
            </Group>
          ),
        });
      }
      if (noteHandle && !opened.note) onCaseSaved(noteHandle);
      else if (noteHandle) await load(noteHandle);
    } catch (err) {
      const message = err instanceof TransactionConflictError
        ? t("Someone changed one of these records since you opened the board. Nothing was saved; reopen the board to see their change.")
        : err instanceof Error ? err.message : String(err);
      notifications.show({ color: "red", title: t("Not saved"), message });
    } finally {
      setSaving(false);
    }
  }

  // --- page ---------------------------------------------------------------------------
  if (error) {
    return (
      <Stack p="md">
        <Alert color="red" title={t("This board can't be opened")}>{error}</Alert>
        <Anchor href={formatHash({ viewKey: CASE_FILE_VIEW.key })}>{t("Back to Case Files")}</Anchor>
      </Stack>
    );
  }
  if (!opened || !file) {
    return (
      <Group p="md" gap="xs">
        <Loader size="sm" />
        <Text c="dimmed">{t("Opening the board…")}</Text>
      </Group>
    );
  }
  const looseEnds = changes.filter((c) => !c.off).length;
  const goneNow = opened.gone.filter((g) => file.cards.some((c) => c.handle === g.handle));
  const notices = [
    opened.updated.length ? t("{n} card(s) changed in the tree since this case was last saved.").replace("{n}", String(opened.updated.length)) : "",
    goneNow.length ? t("No longer in the tree: {names}.").replace("{names}", goneNow.map((c) => c.label || c.gramps_id || t("an unsaved record")).join(", ")) : "",
    opened.hidden ? t("{n} card(s) you can't see.").replace("{n}", String(opened.hidden)) : "",
    opened.needsReview.length ? t("{n} unsaved change(s) need a look: their records changed since.").replace("{n}", String(opened.needsReview.length)) : "",
    opened.layoutReplaced ? t("This case was saved elsewhere since your last visit, so its saved layout is shown.") : "",
  ].filter(Boolean);
  const selectedYarn = selection?.kind === "yarn" ? [...yarn, ...cutYarn].find((y) => y.id === selection.id) : undefined;
  const selectedCard = selection?.kind === "card" ? file.cards.find((c) => c.handle === selection.id) : undefined;
  const selectedSticky = selection?.kind === "sticky" ? file.stickies.find((n) => n.id === selection.id) : undefined;
  const selectedPair = selection?.kind === "pair" && selection.ids.every((h) => working[h]) ? selection.ids : undefined;
  const selectedGroup = (() => {
    if (selection?.kind !== "group") return undefined;
    const keys = new Set(selection.ids);
    const groupCards = cards.filter((c) => keys.has(c.handle));
    const notes = file.stickies.filter((n) => keys.has(stickyKey(n.id))).length;
    if (!groupCards.length && !notes) return undefined;
    const sizes = new Set(groupCards.map((c) => c.size));
    return { cards: groupCards, notes, size: sizes.size === 1 ? [...sizes][0] : null };
  })();
  const selectedPhoto = selectedCard ? photoOf(selectedCard.handle) : null;

  let menuEl = null;
  if (menu?.kind === "connect" && working[menu.from] && working[menu.to]) {
    const options = connectOptions(working, working[menu.from], working[menu.to]);
    menuEl = (
      <FloatingMenu at={menu.screen} title={t("{first} and {second}").replace("{first}", titleOf(menu.from, working)).replace("{second}", titleOf(menu.to, working))} onClose={() => setMenu(null)}>
        {options.length ? (
          <>
            <Text size="xs" c="dimmed" mb={4}>{t("What's the connection?")}</Text>
            {options.map((o) => <MenuChoice key={o.label} changesTree onClick={() => tie(o, menu.from, menu.to)}>{o.label}</MenuChoice>)}
          </>
        ) : (
          <Text size="sm">{t("These two can't be tied directly. Try tying each of them to an event or a citation.")}</Text>
        )}
      </FloatingMenu>
    );
  } else if (menu?.kind === "new" && working[menu.from]) {
    const from = working[menu.from];
    if (!menu.cls) {
      menuEl = (
        <FloatingMenu at={menu.screen} title={t("New, tied to {record}").replace("{record}", titleOf(menu.from, working))} onClose={() => setMenu(null)}>
          <Text size="xs" c="dimmed" mb={4}>{t("What are you adding here?")}</Text>
          {newTypesFor(working, from).map((cls) => (
            <MenuChoice
              key={cls}
              changesTree
              onClick={() => {
                const options = connectOptions(working, from, standIn(cls));
                if (options.length === 1) createTied(menu.from, cls, 0, menu.at);
                else setMenu({ ...menu, cls });
              }}
            >
              {t(CLASS_LABEL[cls])}
            </MenuChoice>
          ))}
        </FloatingMenu>
      );
    } else {
      const cls = menu.cls;
      menuEl = (
        <FloatingMenu at={menu.screen} title={t("{new}, tied to {record}").replace("{new}", t(NEW_LABEL[cls])).replace("{record}", titleOf(menu.from, working))} onClose={() => setMenu(null)}>
          <Text size="xs" c="dimmed" mb={4}>{t("How are they connected?")}</Text>
          {connectOptions(working, from, standIn(cls)).map((o, i) => (
            <MenuChoice key={o.label} changesTree onClick={() => createTied(menu.from, cls, i, menu.at)}>{o.label}</MenuChoice>
          ))}
          <MenuChoice onClick={() => setMenu({ ...menu, cls: undefined })}>{t("Back")}</MenuChoice>
        </FloatingMenu>
      );
    }
  }

  return (
    <Box style={{ position: "relative", height: "100%", display: "flex", flexDirection: "column" }}>
      <Group gap="xs" px="sm" py={6} wrap="wrap" style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
        <Group gap={6} wrap="nowrap">
          <img src={caseBoardIcon} width={20} height={20} alt="" />
          <Text fz="lg" style={{ whiteSpace: "nowrap", fontFamily: BOARD_TYPEWRITER }}>{t("Evidence Board")}</Text>
        </Group>
        <Divider orientation="vertical" />
        <Text size="sm" c="dimmed" style={{ whiteSpace: "nowrap" }}>{t("Case file")}:</Text>
        <InlineText strong value={file.name} placeholder={N_("Name this case")} readOnly={!canSave} onCommit={(v) => setFile((f) => f && { ...f, name: v })} />
        <InlineText value={file.question} placeholder={N_("What are you trying to find out?")} readOnly={!canSave} onCommit={(v) => setFile((f) => f && { ...f, question: v })} />
        <Box style={{ flex: 1 }} />
        {canSave && <Button size="xs" variant="default" onClick={() => setLead({ ...NEW_LEAD })}>{t("Got a lead?")}</Button>}
        <Button size="xs" variant="default" onClick={() => setAdding(true)}>{canSave ? t("Add…") : t("Pin…")}</Button>
        <Tooltip label={t("Straighten the cards and move them closer together")} openDelay={400}>
          <Button size="xs" variant="default" onClick={tidy} disabled={cards.length < 2}>{t("Clean up")}</Button>
        </Tooltip>
        <ArrangeMenu onArrange={(how) => arrange(how)} disabled={cards.length + file.stickies.length < 2} />
        <Button size="xs" variant="default" onClick={() => canvas.current?.fit()}>{t("Fit")}</Button>
        {canSave && (
          <Text key={looseEnds} size="xs" c="dimmed" px={4} className={looseEnds ? boardCss.pulse : undefined}>
            {looseEnds ? (looseEnds === 1 ? t("1 loose end not saved") : t("{n} loose ends not saved").replace("{n}", String(looseEnds))) : dirty ? t("Not saved yet") : t("Everything saved")}
          </Text>
        )}
        {canSave ? (
          <Button size="xs" onClick={() => setSaveOpen(true)} disabled={!dirty}>{t("Save")}</Button>
        ) : (
          <Tooltip multiline w={260} label={t("You can look around, pin records and arrange the board; your arrangement is kept in this browser. Changing the tree or the case file needs Editor rights.")}>
            <Badge variant="light" color="gray">{t("View only")}</Badge>
          </Tooltip>
        )}
        <Tooltip label={t("Back to Case Files")} openDelay={400}>
          <Button size="xs" variant="default" onClick={() => close()}>{t("Close")}</Button>
        </Tooltip>
      </Group>
      {notices.length > 0 && (
        <Alert color="yellow" py={6} radius={0}>
          {notices.map((n) => <Text size="sm" key={n}>{n}</Text>)}
          {goneNow.length > 0 && (
            <Anchor component="button" size="sm" onClick={() => setFile((f) => f && { ...f, cards: f.cards.filter((c) => !goneNow.some((g) => g.handle === c.handle)) })}>
              {goneNow.length === 1 ? t("Unpin it") : t("Unpin them")}
            </Anchor>
          )}
        </Alert>
      )}
      <Box style={{ flex: 1, minHeight: 0, display: "flex" }}>
      <Box style={{ flex: 1, minWidth: 0, position: "relative", overflow: "hidden" }}>
        <BoardCanvas
          skin={corkboardSkin}
          cards={cards}
          positions={positions}
          yarn={yarn}
          newYarn={newYarn}
          cutYarn={cutYarn}
          photoUrls={photoUrls}
          mapUrls={mapUrls}
          selection={selection}
          onSelect={(s, additive) => {
            setSelection(afterClick(selection, s, !!additive, isPersonCard));
            setMenu(null);
          }}
          onSelectMany={(keys, additive) => {
            setSelection(selectionOf(additive ? [...selectedKeys(selection), ...keys] : keys, isPersonCard));
            setMenu(null);
          }}
          stickies={file.stickies}
          onStickyLink={(id, card) =>
            setFile((f) => f && { ...f, stickies: f.stickies.map((n) => (n.id === id && !n.about?.includes(card) ? { ...n, about: [...(n.about ?? []), card] } : n)) })}
          onMove={(moves) =>
            setFile((f) => f && {
              ...f,
              stickies: f.stickies.map((n) => {
                const to = moves[stickyKey(n.id)];
                return to ? { ...n, x: to.x, y: to.y } : n;
              }),
              cards: f.cards.map((c) => {
                const to = moves[c.handle];
                return to ? { ...c, x: to.x, y: to.y } : c;
              }),
            })}
          onCycleSize={(h) => setFile((f) => f && { ...f, cards: f.cards.map((c) => (c.handle === h ? { ...c, size: NEXT_SIZE[c.size] } : c)) })}
          onPull={(from, to, at, screen) => {
            if (canSave) setMenu(to ? { kind: "connect", from, to, screen } : { kind: "new", from, at, screen });
            else notifications.show({ id: "board-view-only", message: t("Tying yarn needs Editor rights. You can still look around and arrange the board.") });
          }}
          canvasRef={(c) => (canvas.current = c)}
        />
        {!cards.length && !file.stickies.length && !lead && (
          <Stack align="center" justify="center" p="md" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            <Paper shadow="lg" p="lg" maw={470} style={{ pointerEvents: "auto", transform: "rotate(-0.8deg)" }}>
              <Title order={3} mb={6} fw={400} style={{ fontFamily: BOARD_TYPEWRITER }}>{t("New case file")}</Title>
              <Text size="sm" c="dimmed" mb="md">
                {canSave
                  ? t("Pin the people and records you're investigating, tie them together with yarn, and save when the case holds up. Nothing goes into the tree until then.")
                  : t("Pin the people and records you're investigating and arrange them. Your board is kept in this browser.")}
              </Text>
              <Stack gap="xs">
                <EmptyChoice title={t("Find someone in the tree")} text={t("Pin the people, events and sources you're working on.")} onClick={() => setAdding(true)} />
                {canSave && <EmptyChoice title={t("Got a lead?")} text={t("A photo or a certificate. A few questions turn it into records that cite it.")} onClick={() => setLead({ ...NEW_LEAD })} />}
              </Stack>
            </Paper>
          </Stack>
        )}
        {menuEl}
      </Box>
      <Box w={sidebarW} style={{ position: "relative", flexShrink: 0, borderLeft: "1px solid var(--mantine-color-default-border)", background: "var(--mantine-color-body)", minHeight: 0 }}>
        {/* The divider: an 8px strip over the border (like the main
            window's list/details divider), dragged with pointer capture;
            double-click puts it back. */}
        <Box
          aria-label={t("Drag to resize the sidebar")}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            sidebarDrag.current = { x: e.clientX, w: sidebarW };
            setSidebarResizing(true);
          }}
          onPointerMove={(e) => {
            const d = sidebarDrag.current;
            if (d) setSidebarW(clampSidebar(d.w + d.x - e.clientX));
          }}
          onPointerUp={() => {
            sidebarDrag.current = null;
            setSidebarResizing(false);
            writeSidebarWidth(sidebarW);
          }}
          onPointerCancel={() => {
            sidebarDrag.current = null;
            setSidebarResizing(false);
          }}
          onDoubleClick={() => {
            setSidebarW(SIDEBAR_DEFAULT);
            writeSidebarWidth(null);
          }}
          style={{
            position: "absolute", insetBlock: 0, left: -4, width: 8, zIndex: 5,
            cursor: "col-resize", touchAction: "none",
            background: sidebarResizing ? "var(--mantine-color-blue-4)" : "transparent",
          }}
        />
        {lead ? (
          <PanelFrame eyebrow={t("Got a lead?")} title={lead.title || t("A new lead")} onClose={() => setLead(null)}>
            <LeadGuide lead={lead} records={{ ...peek, ...working }} home={home} actions={leadActions} againCount={leadAgainCount} />
          </PanelFrame>
        ) : selectedCard ? (
          <CardPanel key={selectedCard.handle}
            handle={selectedCard.handle}
            records={working}
            peek={peek}
            onBoard={onBoard}
            size={selectedCard.size}
            isDraft={!opened.base[selectedCard.handle]}
            changedHere={!!opened.base[selectedCard.handle] && !sameValue(opened.base[selectedCard.handle], working[selectedCard.handle])}
            readOnly={!canSave}
            onViewPhoto={selectedPhoto ? () => setLightbox({ media: selectedPhoto.media }) : undefined}
            // A person's card shows just the area identified as them, when there is one.
            photoUrl={selectedPhoto && token ? mediaThumbnailUrl(selectedPhoto.media, 640, token, { rect: selectedPhoto.rect }) : null}
            inPhoto={inPhoto && inPhoto.media === selectedCard.handle
              ? inPhoto.subjects && subjectsOnBoard(inPhoto.subjects, working, inPhoto.media)
              : undefined}
            faceUrl={(media, rect) => (token ? mediaThumbnailUrl(media, 96, token, rect ? { rect } : undefined) : null)}
            onFace={(person, media) => void openFace(person, media)}
            onNotInPhoto={(person, media) => void notInPhoto(person, media)}
            onMainPhoto={mainPhoto}
            relatives={working[selectedCard.handle]?._class === "Person"
              ? cards.filter((c) => c.cls === "Person" && c.handle !== selectedCard.handle).map((c) => ({ value: c.handle, label: c.title }))
              : undefined}
            onRelate={(other) => setSelection({ kind: "pair", ids: [selectedCard.handle, other] })}
            onPinUpMany={(items) => void pinUpMany(items, selectedCard.handle, true)}
            onSize={(size) => setFile((f) => f && { ...f, cards: f.cards.map((c) => (c.handle === selectedCard.handle ? { ...c, size } : c)) })}
            onEdit={(edit) => editCard(selectedCard.handle, edit)}
            onPinUp={(cls, h) => void pinUp(cls, h, selectedCard.handle, true)}
            onShow={(h) => {
              setSelection({ kind: "card", id: h });
              canvas.current?.reveal([h]);
            }}
            citationLines={citationLinesOf(selectedCard.handle)}
            onFill={(what) => fillGap(selectedCard.handle, what)}
            onTakeOff={() => takeOff(selectedCard.handle)}
            onDiscard={() => discardDraft(selectedCard.handle)}
            onClose={() => setSelection(null)}
          />
        ) : selectedSticky ? (
          <StickyPanel
            key={selectedSticky.id}
            text={selectedSticky.text}
            about={selectedSticky.about ?? []}
            cards={cards.map((c) => ({ value: c.handle, label: c.title }))}
            onText={(text) => setFile((f) => f && { ...f, stickies: f.stickies.map((n) => (n.id === selectedSticky.id ? { ...n, text } : n)) })}
            onAbout={(about) => setFile((f) => f && { ...f, stickies: f.stickies.map((n) => (n.id === selectedSticky.id ? { ...n, about } : n)) })}
            onRemove={() => {
              setFile((f) => f && { ...f, stickies: f.stickies.filter((n) => n.id !== selectedSticky.id) });
              setSelection(null);
            }}
            onClose={() => setSelection(null)}
          />
        ) : selectedGroup ? (
          <GroupPanel
            cards={selectedGroup.cards.map((c) => ({ handle: c.handle, label: c.title, cls: c.cls }))}
            notes={selectedGroup.notes}
            size={selectedGroup.size}
            onSize={(size) => resize(selectedGroup.cards.map((c) => c.handle), size)}
            onUnpin={() => takeOff(...selectedGroup.cards.map((c) => c.handle))}
            onArrange={(how) => arrange(how, selection?.kind === "group" ? selection.ids : [])}
            onShow={(h) => {
              setSelection({ kind: "card", id: h });
              canvas.current?.reveal([h]);
            }}
            onClose={() => setSelection(null)}
          />
        ) : selectedPair ? (
          <RelationPanel
            key={selectedPair.join("|")}
            from={selectedPair[0]}
            to={selectedPair[1]}
            records={working}
            revision={treeRevision}
            unsaved={changes.some((c) => !c.off)}
            onPinPath={(steps) => void pinPath(steps)}
            onPinUp={(h) => void pinUp("Person", h, selectedPair[0], true)}
            onClose={() => setSelection(null)}
          />
        ) : selectedYarn ? (
          <YarnPanel
            yarn={selectedYarn}
            records={working}
            state={cutYarn.some((y) => y.id === selectedYarn.id) ? "cut" : newYarn.has(selectedYarn.id) ? "new" : "saved"}
            readOnly={!canSave}
            onSnip={() => snipYarn(selectedYarn)}
            onRetie={() => retie(selectedYarn)}
            onPullOut={() => pullOut(selectedYarn)}
            onRel={(rel) => stage(`${t("Association")}: ${titleOf(selectedYarn.a, working)} — ${rel || t("associated")} — ${titleOf(selectedYarn.b, working)}`,
              (b) => setAssociationRel(b, selectedYarn.owner, selectedYarn.b, rel), true)}
            onClose={() => setSelection(null)}
          />
        ) : (
          <CaseNotesPanel
            file={file}
            changes={changes}
            questions={questions}
            records={withKin}
            canSave={canSave}
            onCaseField={(field, value) => setFile((f) => f && { ...f, [field]: value })}
            onStatus={(status) => setFile((f) => f && { ...f, status })}
            onTakeBack={(id) => void takeBackChange(id)}
            onShowChange={(c) => {
              const h = c.touches.find((x) => onBoard.has(x));
              if (h) {
                setSelection({ kind: "card", id: h });
                canvas.current?.reveal([h]);
              }
            }}
            onShow={(h) => {
              setSelection({ kind: "card", id: h });
              canvas.current?.reveal([h]);
            }}
            onPinUp={(cls, h) => void pinUp(cls, h)}
            onFill={fillGap}
            onSave={() => setSaveOpen(true)}
            onDownload={() => downloadCase(file, opened.base, changes.map((c) => c.label))}
            onWriteUp={() => setWriteUp({ all: false })}
            discussion={!opened.note ? "unsaved" : topic === null ? "loading" : topic !== "none" ? "open" : hasPermissions("AddObject") ? "none" : "cantStart"}
            onDiscuss={() => void discuss()}
          />
        )}
      </Box>
      </Box>
      {lightbox && (
        <ImageLightbox
          opened
          handle={lightbox.media}
          onClose={() => setLightbox(null)}
          regionAction={N_("Pin")}
          onRegion={(r) => void pinUpMany([{ cls: VIEW_CLASS[r.type] ?? "Person", handle: r.handle }], lightbox.media, true)}
          faces={canSave ? {
            // The board's own list, so faces marked here but not saved show too.
            regions: inPhoto?.media === lightbox.media && inPhoto.subjects
              ? subjectsOnBoard(inPhoto.subjects, working, lightbox.media)
                  .filter((p) => p.rect)
                  .map((p) => ({ type: p.cls.toLowerCase(), handle: p.handle, label: p.label, rect: p.rect! }))
              : undefined,
            known: Object.values(working).filter((x) => x._class === "Person" && onBoard.has(x.handle)).map((x) => ({ value: x.handle, label: titleOf(x.handle, working) })),
            saveIcon: <TreeMark />,
            onAdd: (rect, who) => addFace(lightbox.media, rect, who),
            onChangeBox: (region, change) => changeFaceBox(lightbox.media, region, change),
            isOn: (handle) => {
              const list = working[handle]?.media_list as { ref?: string }[] | undefined;
              return list?.some((m) => m.ref === lightbox.media);
            },
            onAddTo: async (cls, handle) => {
              const media = lightbox.media;
              const loaded = await loadIntoBase([{ cls, handle }]);
              if (loaded[handle]) stage(`${t(IMAGE_ADDED[cls])}: ${titleOf(handle, loaded)}, ${photoTitle(media)}`, (b) => buildAddImage(b, media, handle), false, loaded);
            },
            date: working[lightbox.media]?.date as GrampsDate | undefined,
            onDate: async (date) => {
              const media = lightbox.media;
              const loaded = await loadIntoBase([{ cls: "Media", handle: media }]);
              if (loaded[media]) stage(`${t("Image dated")}: ${formatDisplayDate(date)}, ${photoTitle(media)}`, (b) => b.set(media, "date", storedDate(date)), false, loaded);
            },
          } : undefined}
        />
      )}
      {faceEdit && (
        <MediaRegionDialog
          opened
          handle={faceEdit.media}
          initialRect={faceEdit.rect}
          onClose={() => setFaceEdit(null)}
          title={t("Identify {name} in this photo").replace("{name}", titleOf(faceEdit.person, working))}
          hint={t("Drag a box around their face. Drag the box to move it, or its corners to resize it.")}
          saveLabel={t("Use this box")}
          saveIcon={<TreeMark />}
          clearLabel={t("Remove the box")}
          onSave={(rect) => saveFace(faceEdit.person, faceEdit.media, rect)}
        />
      )}
      <AddMenu
        opened={adding}
        onClose={() => setAdding(false)}
        onPick={(cls, h) => {
          setAdding(false);
          void pinUp(cls, h);
        }}
        onCreate={createLoose}
        onSticky={addSticky}
        canCreate={canSave}
      />
      <Modal opened={closeAsk} onClose={() => setCloseAsk(false)} title={t("Close the board?")} size="sm">
        <Stack>
          <Text size="sm">
            {changes.length
              ? t("{n} changes aren't saved yet.").replace("{n}", String(changes.length))
              : opened?.note
                ? t("Changes to the case file (its name, notes or layout) aren't saved yet.")
                : t("This case hasn't been saved yet.")}
          </Text>
          <Text size="xs" c="dimmed">{t("Discarding them can't be undone. Keeping them leaves them in this browser for next time.")}</Text>
          {uploaded.current.length > 0 && (
            <Checkbox
              size="xs"
              checked={deleteUploads}
              onChange={(e) => setDeleteUploads(e.currentTarget.checked)}
              label={uploaded.current.length === 1 ? t("When discarding, also delete the file uploaded for this case") : t("When discarding, also delete the {n} files uploaded for this case").replace("{n}", String(uploaded.current.length))}
            />
          )}
          <Group justify="flex-end" gap="xs">
            <Button variant="subtle" color="red" onClick={() => close("discard")}>{t("Discard changes")}</Button>
            <Button variant="default" onClick={() => close("keep")}>{t("Keep for later")}</Button>
            <Button
              onClick={() => {
                setCloseAsk(false);
                setSaveOpen(true);
              }}
            >
              {t("Save…")}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <WriteUpDialog
        opened={!!writeUp}
        blocks={writeUpBlocks}
        all={!!writeUp?.all}
        onAll={(all) => setWriteUp({ all })}
        standIn={writeUpStandIn}
        canSave={canSave}
        onSaveNote={saveWriteUp}
        onClose={() => setWriteUp(null)}
      />
      <SaveDialog
        opened={saveOpen}
        changes={changes}
        layoutOnly={layoutChanged}
        saving={saving}
        onToggle={(id) => setChanges(toggleChange(changes, id))}
        onSave={save}
        onClose={() => {
          setChanges(changes.map((c) => ({ ...c, off: false })));
          setSaveOpen(false);
        }}
      />
    </Box>
  );
}

