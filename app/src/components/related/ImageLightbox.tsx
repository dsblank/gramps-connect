import type { GrampsDate } from "@gramps-connect/gramps-date";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ActionIcon, Alert, Box, Loader, Modal, Text, Tooltip } from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { addImageNow, changeBoxNow, faceWhoLabel, IMAGE_ADDED, markFaceNow, undoMarkFace, type BoxChange, type FaceWho, type ImageHolder } from "../../store/markFace";
import { saveImageDate, undoImageDate } from "../../store/imageDate";
import { clampPct } from "../../store/mediaCrop";
import { RegionBox, useRegionDrag } from "./RegionEditor";
import { IdentifyPanel, type UnnamedFace } from "./IdentifyPanel";
import { showUndo } from "./undoNotice";
import type { ImageSetting } from "../../store/photoMatch/useLikelyPeople";
import { parseAge } from "../../store/photoMatch/ageText";
import type { AgeRange } from "../../store/photoMatch/match";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import type { ReactZoomPanPinchContentRef } from "react-zoom-pan-pinch";
import { FullscreenDownloadButton } from "./FullscreenDownloadButton";
import { getToken } from "../../auth/auth";
import { fetchViewableImage } from "../../store/viewableImage";
import { fetchObjectExtended } from "../../store/objectDetail";
import { MEDIA_VIEW } from "../../store/views";
import { formatHash } from "../../hash";
import { personName, summaryLine } from "./summary";
import { formatDisplayDate } from "../../store/placeIndex";
import { t } from "../../i18n/i18n";

const MAX_SCALE = 8;
const DOUBLE_CLICK_SCALE = 2.5;
/** One click of the corner zoom buttons (or a +/- key press), as a
 * multiplier -- the library's own zoomIn()/zoomOut() step is an absolute
 * scale increment, which feels slow once already zoomed in. */
const BUTTON_FACTOR = 1.5;
/** The panel beside the image while identifying people; under it, and only
 * once a box is drawn, on a screen narrower than NARROW. */
const PANEL_WIDTH = 350;
const NARROW = "(max-width: 760px)";
/** Class on the region boxes, excluded from the library's panning so a
 * click on one always lands as a click. */
const REGION_CLASS = "lightbox-region";
/** A drawn box smaller than this (percent of the photo, either way) was a
 * click, not a box. */
const MIN_BOX_PCT = 2;

/** Marking someone in the photo: what to do with a box once it's named.
 * Without this, the lightbox writes it to the tree at once (with an Undo
 * notice) when the user may change data. */
export interface LightboxFaces {
  /** The regions to draw instead of fetching them (the Evidence Board's,
   * with its unsaved faces). */
  regions?: Region[];
  /** People to offer first in "Who is this?". */
  known?: { value: string; label: string }[];
  onAdd: (rect: number[], who: FaceWho) => void | Promise<void>;
  /** Moves or takes away a box already there. */
  onChangeBox: (region: Region, change: BoxChange) => void | Promise<void>;
  /** The image's date with unsaved changes, when it's known here. */
  date?: GrampsDate | null;
  /** Sets the image's date (staged, on the board). */
  onDate: (date: GrampsDate) => void | Promise<void>;
  /** Whether the image is on an event or place with unsaved changes;
   * undefined when that record isn't known here. */
  isOn: (handle: string) => boolean | undefined;
  onAddTo: (cls: ImageHolder, handle: string) => void | Promise<void>;
  /** Shown on the confirming buttons (the board's tree mark). */
  saveIcon?: ReactNode;
}

export interface Region {
  type: string;
  handle: string;
  label: string;
  rect: number[];
}

/** Every MediaRef pointing at `handle` that carries its own crop rect --
 * `extended.backlinks[type]` (fetchObjectExtended's raw shape, not the
 * profile-substituted one objectDetail.ts's own getBacklinks() prefers for
 * display) resolves each backlink to the *full* raw object
 * (gramps-web-api's get_extended_attributes calls get_<type>_from_handle,
 * not a lighter profile projection), so every backlink type's own
 * media_list -- rect included -- is actually present here, unlike
 * BacklinksSection.tsx's per-item ref metadata (which genuinely isn't
 * recoverable -- see its own doc comment; that's about *this* object's ref
 * *into* the backlink, not the backlink's ref back to *this* media). */
export function extractRegions(detail: { extended?: Record<string, unknown> } | null, handle: string): Region[] {
  const backlinks = (detail?.extended?.backlinks as Record<string, { handle: string; media_list?: { ref: string; rect?: number[] }[] }[]> | undefined) ?? {};
  const regions: Region[] = [];
  for (const [type, objs] of Object.entries(backlinks)) {
    for (const obj of objs) {
      const rect = obj.media_list?.find((m) => m.ref === handle)?.rect;
      if (!rect || rect.length !== 4 || !(rect[2] > rect[0] && rect[3] > rect[1])) continue;
      // Person labels skip summaryLine's usual [gramps_id] prefix -- just
      // given name + surname reads better floating under a face crop than
      // a full "[I0123] John Michael Smith" record label does; every other
      // backlink type keeps summaryLine's own id-prefixed summary.
      // "Surname, Given" leaves its comma behind when there's no surname.
      const label = type === "person" ? personName(obj).replace(/^,\s*/, "") : summaryLine(type, obj);
      regions.push({ type, handle: obj.handle, label: label || type, rect });
    }
  }
  return regions;
}

/** Fullscreen zoomable/pannable view of a Media object's original file --
 * MediaThumbnail.tsx's zoom affordance opens this instead of the app ever
 * showing a photo at anything past thumbnail resolution. fullScreen + no
 * Modal.Stack, same standalone-presentation convention CompareModal.tsx and
 * StoryView.tsx already use.
 *
 * Also draws every MediaRef.rect that points at this photo, each labeled
 * with its own referencing object (usually a person's name, see
 * extractRegions() above) and clickable -- a real view switch
 * (window.location.hash, same mechanism AsideSplit.tsx's own bottom-pane
 * onPromote uses), closing the lightbox first since it'd otherwise sit on
 * top of whatever page that navigated to. This is the non-editing
 * counterpart to MediaRegionDialog.tsx (MediaSection.tsx's ✂ button, which
 * only edits the *current* page's own reference); this shows -- and can
 * jump to -- every reference at once, from wherever the photo happens to
 * be opened.
 *
 * Zoom/pan (wheel, pinch, drag, double-click, bounds) is react-zoom-pan-pinch
 * rather than hand-rolled. The image is CSS-fitted to the screen (scale 1 =
 * fitted) and the content box shrink-wraps it, so the library's bounds are
 * the photo's own edges (centerOnInit/centerZoomedOut center it, including
 * once the image loads late). The region overlays are positioned by percent
 * inside that same box, so they ride along on the one transform with no
 * measuring.
 *
 * Opened from a record with several photos (`gallery`), it can go through
 * them all: Previous/Next at the sides, or the left/right arrow keys while
 * the photo is fitted (zoomed in, those pan). It wraps around at the ends. */
export function ImageLightbox({ opened, onClose, handle: openedOn, gallery, onRegion, regionAction, faces, identify = false }: {
  opened: boolean;
  onClose: () => void;
  /** The photo to open on. */
  handle: string;
  /** Every photo in the set `handle` belongs to, in order (see
   * lightboxHandles()). Without it, or with just the one, there's no
   * Previous/Next. */
  gallery?: string[];
  /** What clicking a region does instead of opening its record's page (the
   * Evidence Board pins the person up rather than leaving the board). */
  onRegion?: (region: Region) => void;
  /** Tooltip words for that click, e.g. "Pin up". */
  regionAction?: string;
  faces?: LightboxFaces;
  /** Open ready to mark people, rather than to look around. */
  identify?: boolean;
}) {
  /** The photo gone to with Previous/Next, or null for the one opened on. */
  const [movedTo, setMovedTo] = useState<string | null>(null);
  const handle = movedTo ?? openedOn;
  useEffect(() => setMovedTo(null), [opened, openedOn]);
  // A record can hold the same photo twice, with different regions.
  const photos = [...new Set(gallery)];
  /** The image on screen now, for a save that finishes after moving on. */
  const shownHandle = useRef(handle);
  shownHandle.current = handle;
  const position = photos.indexOf(handle);
  const [src, setSrc] = useState<string | null>(null);
  /** What's shown is a converted copy, not the stored file. */
  const [converted, setConverted] = useState(false);
  /** Why there's nothing to show ("" when the browser doesn't say). */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fetchedRegions, setRegions] = useState<Region[]>([]);
  const regions = faces?.regions ?? fetchedRegions;
  /** Bumped after a face is written here, to fetch the regions again. */
  const [reload, setReload] = useState(0);
  const canMark = !!faces || canChangeData();
  /** "Mark someone" is on: dragging draws a box instead of panning. */
  const [marking, setMarking] = useState(false);
  /** The box being drawn or named, in percent of the photo. */
  const [box, setBox] = useState<number[] | null>(null);
  const drawFrom = useRef<{ x: number; y: number } | null>(null);
  /** The box as last drawn: `box` can be a move behind when a quick drag ends. */
  const drawn = useRef<number[] | null>(null);
  /** The box is drawn, and waiting for a name. */
  const [naming, setNaming] = useState(false);
  const narrow = useMediaQuery(NARROW) ?? false;
  /** The person (or other record) in the image who was clicked while
   * marking, to change or clear their box. */
  const [chosenHandle, setChosen] = useState<string | null>(null);
  const chosen = regions.find((r) => r.handle === chosenHandle) ?? null;
  /** Their box while it's being changed, before it's saved. */
  const [edited, setEdited] = useState<number[] | null>(null);
  const editing = chosen ? edited : null;
  const panel = marking && (naming || !narrow || !!chosen);
  function choose(who: string | null) {
    setChosen(who);
    setEdited(null);
  }
  /** The ages typed for people since the photo was opened, by handle: they
   * help date it, so the next face's suggestions fit better. */
  const [ageTexts, setAges] = useState<ReadonlyMap<string, string>>(new Map());
  const ages = useMemo(() => new Map([...ageTexts].flatMap(([h, text]): [string, AgeRange][] => {
    const age = parseAge(text);
    return age ? [[h, age]] : [];
  })), [ageTexts]);
  const setAge = (who: string, text: string) => setAges((known) => new Map(known).set(who, text));
  /** Faces to name later. Not saved: gone once the photo is closed. */
  const [later, setLater] = useState<readonly UnnamedFace[]>([]);
  /** The one of them being named now, by id. */
  const [reopenedId, setReopened] = useState<number | null>(null);
  const reopened = later.find((f) => f.id === reopenedId) ?? null;
  const unnamed = useMemo(() => later.filter((f) => f.id !== reopenedId), [later, reopenedId]);
  function reopen(face: UnnamedFace) {
    choose(null);
    setReopened(face.id);
    setBox(face.rect);
    setNaming(true);
  }
  /** Ends naming; the face reopened stays for later unless `drop`. */
  function endNaming(drop = false) {
    if (drop) setLater((all) => all.filter((f) => f.id !== reopenedId));
    setReopened(null);
    setBox(null);
    setNaming(false);
  }
  /** Events and places the image was put on, or taken off again, since it
   * was opened. */
  const [addedTo, setAddedTo] = useState<ReadonlyMap<string, boolean>>(new Map());
  /** When the image was made, as typed in "Who is this?"; kept from one
   * face to the next. */
  const [taken, setTaken] = useState<string | null>(null);
  /** The occasion or location said there, kept the same way. */
  const [setting, setSetting] = useState<ImageSetting>({});
  /** The image's date as last saved (or put back) here. */
  const [savedDate, setSavedDate] = useState<GrampsDate | null | undefined>(undefined);
  const [scale, setScale] = useState(1);
  const zoomRef = useRef<ReactZoomPanPinchContentRef>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const imgBoxRef = useRef<HTMLDivElement>(null);
  const boxDrag = useRegionDrag({ rect: editing, setRect: setEdited, image: imgBoxRef, surface: frameRef, keep: true });
  // Where the last press started, so the click that ends a drag (pan) isn't
  // mistaken for a click on the background.
  const pressAt = useRef<{ x: number; y: number } | null>(null);

  // Fetches fresh (not cached across opens) and revokes its own blob URL on
  // close/handle-change/unmount -- the object URL is only ever meant to
  // live as long as this one <img> shows it. A blob URL rather than `?jwt=`
  // (MediaThumbnail.tsx) keeps the access token out of the URL (discussion
  // #4), worth it for the one image on screen.
  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    const controller = new AbortController();
    (async () => {
      try {
        const token = await getToken();
        const image = await fetchViewableImage(handle, token, controller.signal);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(image.blob);
        setConverted(image.converted);
        setSrc(objectUrl);
      } catch (err) {
        if (cancelled) return;
        console.error("[lightbox] failed to load image", err);
        setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setSrc(null);
      setConverted(false);
      setLoadError(null);
      setScale(1);
    };
  }, [opened, handle]);

  // Every MediaRef with a crop rect pointing at this media object --
  // fetched independently of whatever page opened the lightbox (a
  // MediaSection row only knows the *current* record's own reference, not
  // every other object that also references this same photo). Best-effort:
  // a failure here still lets the photo itself display, it just draws no
  // regions.
  const regionsGiven = !!faces?.regions;
  useEffect(() => {
    if (!opened || regionsGiven) return;
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      try {
        const token = await getToken();
        const detail = await fetchObjectExtended(token, MEDIA_VIEW, handle, controller.signal);
        if (!cancelled) setRegions(extractRegions(detail, handle));
      } catch (err) {
        if (!cancelled) console.error("[lightbox] failed to load crop regions", err);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [opened, handle, regionsGiven, reload]);
  useEffect(() => {
    setRegions([]);
    setMarking(identify && canMark);
    setBox(null);
    setNaming(false);
    choose(null);
    setAges(new Map());
    setLater([]);
    setReopened(null);
    setAddedTo(new Map());
    setTaken(null);
    setSetting({});
    setSavedDate(undefined);
  }, [opened, handle]);

  // The panel changes the room there is: keep a fitted image in the middle.
  useEffect(() => {
    const z = zoomRef.current;
    if (z && z.state.scale <= 1.001) z.centerView?.(1, 0);
  }, [panel, src]);

  // Not while marking: it would drop the box being drawn or named.
  const canStep = position >= 0 && photos.length > 1 && !marking;
  function step(by: 1 | -1) {
    if (canStep) setMovedTo(photos[(position + by + photos.length) % photos.length]);
  }
  // The key listener below is only added once per opening.
  const stepRef = useRef(step);
  stepRef.current = step;

  // Buttons and keys zoom toward the screen's center, multiplicatively.
  function zoomCentered(factor: number) {
    const z = zoomRef.current;
    const rect = frameRef.current?.getBoundingClientRect();
    if (!z || !rect) return;
    const next = Math.min(MAX_SCALE, Math.max(1, z.state.scale * factor));
    if (next === 1) z.resetTransform(200);
    else z.zoomToPoint(next, rect.left + rect.width / 2, rect.top + rect.height / 2, 200);
  }

  // The library's own keyboard support only listens on its wrapper (which
  // would need focus first), so +/-/0 and arrows are wired at window level.
  useEffect(() => {
    if (!opened) return;
    function handleKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      const z = zoomRef.current;
      // Nothing to pan while fitted (or still loading), so these change photo.
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (!z || z.state.scale <= 1.001)) {
        stepRef.current(e.key === "ArrowLeft" ? -1 : 1);
        e.preventDefault();
        return;
      }
      if (!z) return;
      if (e.key === "+" || e.key === "=") zoomCentered(BUTTON_FACTOR);
      else if (e.key === "-" || e.key === "_") zoomCentered(1 / BUTTON_FACTOR);
      else if (e.key === "0") z.resetTransform(200);
      else if (e.key === "ArrowLeft") z.panBy(100, 0);
      else if (e.key === "ArrowRight") z.panBy(-100, 0);
      else if (e.key === "ArrowUp") z.panBy(0, 100);
      else if (e.key === "ArrowDown") z.panBy(0, -100);
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [opened]);

  // Escape steps back out of marking (the box first) before it closes.
  function onEscape() {
    if (naming || box) endNaming(); else if (editing) setEdited(null);
    else if (chosen) choose(null);
    else if (marking) setMarking(false);
    else onClose();
  }

  function pct(e: ReactPointerEvent): { x: number; y: number } {
    const b = imgBoxRef.current?.getBoundingClientRect();
    if (!b) return { x: 0, y: 0 };
    return { x: clampPct(((e.clientX - b.left) / b.width) * 100), y: clampPct(((e.clientY - b.top) / b.height) * 100) };
  }
  function drawStart(e: ReactPointerEvent<HTMLDivElement>) {
    if (!marking || naming || !src || (e.target as HTMLElement).closest("button, [data-lightbox-keep]")) return;
    if (editing) {
      boxDrag.onPointerDown(e);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = pct(e);
    drawFrom.current = p;
    drawn.current = [p.x, p.y, p.x, p.y];
    setBox(drawn.current);
  }
  function drawMove(e: ReactPointerEvent<HTMLDivElement>) {
    const from = drawFrom.current;
    if (!from) return;
    const p = pct(e);
    drawn.current = [Math.min(from.x, p.x), Math.min(from.y, p.y), Math.max(from.x, p.x), Math.max(from.y, p.y)];
    setBox(drawn.current);
  }
  function drawEnd() {
    if (!drawFrom.current) return;
    drawFrom.current = null;
    const box = drawn.current;
    if (!box || box[2] - box[0] < MIN_BOX_PCT || box[3] - box[1] < MIN_BOX_PCT) {
      setBox(null);
      // A click, then: on someone's box (the smallest there), it's about them.
      const at = drawn.current;
      const area = (r: { rect: number[] }) => (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]);
      const hit = at
        ? [...regions, ...later].filter((r) => at[0] >= r.rect[0] && at[0] <= r.rect[2] && at[1] >= r.rect[1] && at[1] <= r.rect[3]).sort((a, b) => area(a) - area(b))[0]
        : undefined;
      if (hit && "id" in hit) reopen(hit);
      else if (hit) choose(hit.handle);
      return;
    }
    choose(null);
    setNaming(true);
  }

  async function changeBox(region: Region, change: BoxChange) {
    setBox(null);
    choose(null);
    if (faces) {
      await faces.onChangeBox(region, change);
      return;
    }
    try {
      const saved = await changeBoxNow(handle, region.type, region.handle, change);
      setReload((n) => n + 1);
      if (!saved) return;
      const did = change === "clear" ? t("Box removed") : change === "detach" ? t("Not in this image") : t("Box changed");
      showUndo(`${did}: ${region.label}`, async () => {
        await undoMarkFace(saved);
        setReload((n) => n + 1);
      });
    } catch (err) {
      notifications.show({ color: "red", title: t("Not saved"), message: err instanceof Error ? err.message : String(err) });
    }
  }

  async function name(who: FaceWho, ageText: string) {
    const rect = box;
    if (!rect) return;
    if (ageText && "handle" in who) setAge(who.handle, ageText);
    endNaming(true);
    if (faces) {
      await faces.onAdd(rect, who);
      return;
    }
    try {
      const saved = await markFaceNow(handle, rect, who);
      setReload((n) => n + 1);
      if (!saved) return;
      showUndo(`${t("Identified")}: ${faceWhoLabel(who)}`, async () => {
        await undoMarkFace(saved);
        setReload((n) => n + 1);
      });
    } catch (err) {
      notifications.show({ color: "red", title: t("Not saved"), message: err instanceof Error ? err.message : String(err) });
    }
  }

  async function saveDate(date: GrampsDate) {
    if (faces) {
      await faces.onDate(date);
      return;
    }
    const on = handle;
    try {
      const { saved, before } = await saveImageDate(on, date);
      if (shownHandle.current === on) setSavedDate(date);
      if (!saved) return;
      showUndo(`${t("Image dated")}: ${formatDisplayDate(date)}`, async () => {
        await undoImageDate(saved);
        if (shownHandle.current !== on) return;
        setSavedDate(before);
        setTaken(null);
      });
    } catch (err) {
      notifications.show({ color: "red", title: t("Not saved"), message: err instanceof Error ? err.message : String(err) });
    }
  }

  async function addTo(cls: ImageHolder, record: string) {
    if (faces) {
      await faces.onAddTo(cls, record);
      return;
    }
    const on = handle;
    const mark = (there: boolean) => shownHandle.current === on && setAddedTo((known) => new Map(known).set(record, there));
    try {
      const saved = await addImageNow(on, cls, record);
      mark(true);
      if (!saved) return;
      showUndo(t(IMAGE_ADDED[cls]), async () => {
        await undoMarkFace(saved);
        mark(false);
      });
    } catch (err) {
      notifications.show({ color: "red", title: t("Not saved"), message: err instanceof Error ? err.message : String(err) });
    }
  }

  function goToRegion(r: Region) {
    if (onRegion) onRegion(r);
    else window.location.hash = formatHash({ viewKey: r.type, handle: r.handle });
    onClose();
  }

  return (
    <Modal
      opened={opened}
      onClose={onEscape}
      fullScreen
      withCloseButton={false}
      styles={{ body: { height: "100vh", padding: 0, background: "#000" }, content: { background: "#000" } }}
    >
      {/* The Modal is portaled, but React still bubbles its events up the
          *component* tree -- into the thumbnail and whatever clickable
          row/tile holds it -- so a click in here must stop at this box. */}
      <Box onClick={(e) => e.stopPropagation()} style={{ display: "flex", flexDirection: narrow ? "column" : "row", width: "100%", height: "100%" }}>
      <Box
        ref={frameRef}
        onPointerDownCapture={(e) => { pressAt.current = { x: e.clientX, y: e.clientY }; }}
        // Here rather than on the photo, so a box can start a little outside
        // it; pct() keeps the box itself inside.
        onPointerDown={drawStart}
        onPointerMove={(e) => (editing ? boxDrag.onPointerMove(e) : drawMove(e))}
        onPointerUp={() => (editing ? boxDrag.onPointerUp() : drawEnd())}
        onPointerCancel={() => (editing ? boxDrag.onPointerUp() : drawEnd())}
        onClick={(e) => {
          // A plain click (not the end of a drag) on the black around the
          // photo closes, like most lightboxes; a click on the photo itself,
          // or on a corner button, doesn't.
          const start = pressAt.current;
          if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
          if ((e.target as HTMLElement).closest("button, [data-lightbox-keep]")) return;
          // While marking, a stray click never throws the work away.
          if (marking) return;
          const box = imgBoxRef.current?.getBoundingClientRect();
          if (box && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom) return;
          onClose();
        }}
        style={{ position: "relative", flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden", cursor: marking ? "crosshair" : undefined, touchAction: marking ? "none" : undefined, userSelect: marking ? "none" : undefined }}
      >
        {loadError !== null ? (
          <Alert color="red" title={t("Couldn't load this file")} style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", maxWidth: "80vw" }}>
            {loadError}
          </Alert>
        ) : !src ? (
          <Loader color="white" style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)" }} />
        ) : (
          <TransformWrapper
            ref={zoomRef}
            key={src}
            minScale={1}
            maxScale={MAX_SCALE}
            centerOnInit
            centerZoomedOut
            panning={{ disabled: marking, excluded: [REGION_CLASS] }}
            doubleClick={{ disabled: true }}
            onTransform={(_ref, state) => setScale(state.scale)}
          >
            {(controls) => (
              <TransformComponent
                wrapperStyle={{ width: "100%", height: "100%" }}
              >
                <div
                  ref={imgBoxRef}
                  // Double-click toggles between fitted and a zoom on the
                  // clicked spot (the library's own "toggle" mode only
                  // steps out, it doesn't snap back to fitted).
                  onDoubleClick={(e) => {
                    if (marking) return;
                    if (controls.state.scale > 1) controls.resetTransform(200);
                    else controls.zoomToPoint(DOUBLE_CLICK_SCALE, e.clientX, e.clientY, 200);
                  }}
                  style={{ position: "relative", lineHeight: 0, cursor: marking ? "crosshair" : scale > 1 ? "grab" : "default", touchAction: marking ? "none" : undefined }}
                >
                  <img
                    src={src}
                    alt=""
                    draggable={false}
                    onError={() => {
                      setSrc(null);
                      setLoadError("");
                    }}
                    style={{ display: "block", maxWidth: panel && !narrow ? `calc(100vw - ${PANEL_WIDTH}px)` : "100vw", maxHeight: panel && narrow ? "45vh" : "100vh", userSelect: "none" }}
                  />
                  {regions.filter((r) => !editing || r !== chosen).map((r) => (
                    <div
                      key={`${r.type}-${r.handle}`}
                      className={REGION_CLASS}
                      role="button"
                      tabIndex={0}
                      title={regionAction ? `${t(regionAction)}: ${r.label}` : undefined}
                      onClick={(e) => {
                        e.stopPropagation();
                        goToRegion(r);
                      }}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" && e.key !== " ") return;
                        e.stopPropagation();
                        if (marking) choose(r.handle);
                        else goToRegion(r);
                      }}
                      style={{
                        position: "absolute",
                        left: `${r.rect[0]}%`, top: `${r.rect[1]}%`,
                        width: `${r.rect[2] - r.rect[0]}%`, height: `${r.rect[3] - r.rect[1]}%`,
                        border: marking && r === chosen ? "2px solid var(--mantine-color-yellow-4)" : "2px solid rgba(255, 255, 255, 0.85)",
                        boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.6)",
                        cursor: "pointer",
                        // While marking, boxes can be drawn over them.
                        pointerEvents: marking ? "none" : undefined,
                      }}
                    >
                      <span
                        className={REGION_CLASS}
                        style={{
                          position: "absolute", top: "100%", left: 0, marginTop: 4,
                          background: "rgba(0, 0, 0, 0.65)", color: "#fff",
                          fontSize: 12, lineHeight: 1.4, padding: "1px 5px", borderRadius: 3,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {r.label}
                      </span>
                    </div>
                  ))}
                  {marking && unnamed.map((f) => (
                    <div
                      key={f.id}
                      style={{
                        position: "absolute", pointerEvents: "none",
                        left: `${f.rect[0]}%`, top: `${f.rect[1]}%`,
                        width: `${f.rect[2] - f.rect[0]}%`, height: `${f.rect[3] - f.rect[1]}%`,
                        border: "2px dashed var(--mantine-color-yellow-4)",
                      }}
                    />
                  ))}
                  {editing && <RegionBox rect={editing} onCornerDown={boxDrag.onCornerDown} scale={scale} />}
                  {box && (
                    <div
                      style={{
                        position: "absolute", pointerEvents: "none",
                        left: `${box[0]}%`, top: `${box[1]}%`,
                        width: `${box[2] - box[0]}%`, height: `${box[3] - box[1]}%`,
                        border: "2px solid var(--mantine-color-yellow-4)",
                        boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.35)",
                      }}
                    />
                  )}
                </div>
              </TransformComponent>
            )}
          </TransformWrapper>
        )}

        {canStep && ([
          { label: t("Previous"), by: -1 as const, side: { left: 16 }, glyph: "M15 5l-7 7 7 7" },
          { label: t("Next"), by: 1 as const, side: { right: 16 }, glyph: "M9 5l7 7-7 7" },
        ]).map((b) => (
          <Tooltip key={b.label} label={b.label} withArrow position={b.by < 0 ? "right" : "left"}>
            <ActionIcon
              variant="filled" color="dark" size={44} radius="xl"
              onClick={() => step(b.by)}
              aria-label={b.label}
              style={{ position: "absolute", top: "calc(50% - 22px)", ...b.side, zIndex: 3 }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={b.glyph} />
              </svg>
            </ActionIcon>
          </Tooltip>
        ))}
        {canStep && (
          <Text
            size="sm"
            aria-live="polite"
            style={{ position: "absolute", top: 22, left: 16, zIndex: 3, color: "#fff", background: "rgba(0, 0, 0, 0.65)", padding: "2px 10px", borderRadius: 4, pointerEvents: "none" }}
          >
            {position + 1} / {photos.length}
          </Text>
        )}

        {/* Left of Download (right: 60), styled like it. */}
        {([
          { label: t("Zoom out"), factor: 1 / BUTTON_FACTOR, right: 148, disabled: scale <= 1.001, glyph: "M5 12h14" },
          { label: t("Zoom in"), factor: BUTTON_FACTOR, right: 104, disabled: scale >= MAX_SCALE - 0.001, glyph: "M5 12h14M12 5v14" },
        ]).map((b) => (
          <Tooltip key={b.label} label={b.label} withArrow position="bottom">
            <ActionIcon
              variant="filled" color="dark" size={36} radius="xl"
              onClick={() => zoomCentered(b.factor)}
              disabled={!src || b.disabled}
              aria-label={b.label}
              style={{ position: "absolute", top: 16, right: b.right, zIndex: 3 }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d={b.glyph} />
              </svg>
            </ActionIcon>
          </Tooltip>
        ))}
        {canMark && (
          <Tooltip label={marking ? t("Stop identifying") : t("Identify someone in this image")} withArrow position="bottom">
            <ActionIcon
              variant="filled" color={marking ? "yellow" : "dark"} size={36} radius="xl"
              onClick={() => {
                setMarking((m) => !m);
                endNaming();
                choose(null);
              }}
              disabled={!src}
              aria-label={t("Identify someone in this image")}
              aria-pressed={marking}
              style={{ position: "absolute", top: 16, right: 192, zIndex: 3 }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
                <circle cx="12" cy="10" r="2.5" />
                <path d="M8 16.5c.8-1.6 2.3-2.5 4-2.5s3.2.9 4 2.5" />
              </svg>
            </ActionIcon>
          </Tooltip>
        )}
        {marking && !panel && (
          <Text
            size="sm"
            style={{ position: "absolute", top: 22, left: "50%", transform: "translateX(-50%)", zIndex: 3, color: "#fff", background: "rgba(0, 0, 0, 0.65)", padding: "4px 10px", borderRadius: 4, pointerEvents: "none" }}
          >
            {t("Drag a box around someone's face. Esc to stop.")}
          </Text>
        )}
        <FullscreenDownloadButton handle={handle} blobUrl={src} fetchFile={converted || loadError !== null} />
        <ActionIcon
          variant="filled" color="dark" size={36} radius="xl" onClick={onClose} aria-label={t("Close")}
          style={{ position: "absolute", top: 16, right: 16, zIndex: 3 }}
        >
          ✕
        </ActionIcon>
      </Box>
      {panel && (
        <Box style={{ width: narrow ? "100%" : PANEL_WIDTH, height: narrow ? "55vh" : "100%", flexShrink: 0, overflowY: "auto", background: "var(--mantine-color-body)" }}>
          <IdentifyPanel
            key={handle}
            naming={naming}
            boxes={regions}
            chosen={chosen?.handle ?? null}
            onChoose={choose}
            editing={!!editing}
            changed={!!editing && !!chosen && editing.some((v, i) => v !== chosen.rect[i])}
            onEdit={(on) => setEdited(on && chosen ? chosen.rect : null)}
            onSaveBox={() => chosen && editing && void changeBox(chosen, { rect: editing })}
            onChangeBox={(change) => chosen && void changeBox(chosen, change)}
            known={faces?.known}
            exclude={new Set(regions.map((r) => r.handle))}
            media={handle}
            marked={regions.filter((r) => r.type === "person").map((r) => r.handle)}
            ages={ages}
            ageTexts={ageTexts}
            onAge={setAge}
            unnamed={unnamed}
            reopened={reopened}
            onReopen={(id) => {
              const face = later.find((f) => f.id === id);
              if (face) reopen(face);
            }}
            onLater={(said) => {
              if (!box) return;
              const id = reopenedId ?? Math.max(0, ...later.map((f) => f.id)) + 1;
              setLater((all) => [...all.filter((f) => f.id !== id), { ...said, id, rect: box }]);
              endNaming();
            }}
            onForget={() => endNaming(true)}
            isOn={(record) => (faces ? faces.isOn(record) : addedTo.get(record))}
            onAddTo={addTo}
            onOpenEvent={onRegion ? undefined : (event) => {
              window.location.hash = formatHash({ viewKey: "event", handle: event });
              onClose();
            }}
            taken={taken}
            onTaken={setTaken}
            setting={setting}
            onSetting={setSetting}
            savedDate={faces?.date ?? savedDate}
            onSaveDate={saveDate}
            saveIcon={faces?.saveIcon}
            onPick={(who, ageText) => void name(who, ageText)}
            onCancel={() => endNaming()}
          />
        </Box>
      )}
      </Box>
    </Modal>
  );
}
