// A live "layers" list for every image overlay, drawn region and line (a
// route, a GPS track) attached to the currently-plotted places -- lets someone with several overlapping
// historical-map overlays (see the plan) see them, jump the map to one,
// dim one independently of the others, and hide one from view, all without
// opening MapItemEditorDialog.tsx's full drawing editor.
//
// Opacity here is a view-time *override*, not an edit: an image or region's
// own opacity is only ever set/changed in that full editor, and is what
// renders on the map by default. This panel's slider (like its show/hide
// checkbox) only ever overrides what's *displayed*, for the rest of this
// session -- it never writes to anyone's KML file, so it can't collide with
// (or be collided into by) another edit the way a persisted opacity control
// once did here.
import { useEffect, useState } from "react";
import { Checkbox, Collapse, Group, Paper, ScrollArea, Slider, Stack, Text, UnstyledButton } from "@mantine/core";
import type { Feature } from "geojson";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { shapesInYear, shapeTimespan } from "@gramps-connect/story/map-edit";
import { formatDisplayDate } from "../../store/placeIndex";
import type { MapPlace } from "../../store/visualData";
import {
  fetchAllKmlFeatures, fetchAllKmlImageOverlays, fetchAllKmlLines, fetchAllKmlRegions, type KmlImageOverlay, type KmlLine, type KmlRegion,
} from "../../store/kmlMedia";
import { fetchObjectsByHandle } from "../../store/objectsByHandle";
import { getToken } from "../../auth/auth";
import { overlayDateVisible } from "./mapStyles";
import { displayTimespan } from "./shapeDateText";
import { t } from "../../i18n/i18n";

type RowKind = "image" | "region" | "line";

/** A row's own identity, shared with MapCanvas.tsx so a checked-off or
 * opacity-overridden item there matches back to the exact overlay, region
 * or line this panel is showing a control for. */
function rowKey(kind: RowKind, kmlHandle: string, indexInFile: number): string {
  return `${kind}:${kmlHandle}:${indexInFile}`;
}

interface OverlayRow {
  kind: RowKind;
  kmlHandle: string;
  indexInFile: number;
  name?: string;
  /** This item's own saved opacity (from MapItemEditorDialog.tsx) -- what
   * the slider below shows/starts at absent an override for this row (see
   * `opacityOverrides`). Always 1 for a line, which has no saved opacity. */
  opacity: number;
  placeTitle: string;
  /** [west, south, east, north] -- the bounding box of an image's 4 corners,
   * or of a region's ring vertices (dropping GeoJSON's closing repeat of the
   * first point); either way, what a click here fits the map to. A bounding
   * box (rather than just a centroid) lets MapCanvas zoom *out* when the
   * overlay is bigger than the current view, not just ease sideways at
   * whatever zoom the map already happened to be at. */
  bounds: [number, number, number, number];
  /** Images only -- see KmlImageOverlay.order. Regions and lines have no
   * stacking concept of their own yet, so they simply list after every
   * image (regions, then lines), in whatever order they were fetched. */
  order: number;
}

function boundsOf(coords: [number, number][]): [number, number, number, number] {
  const lngs = coords.map((c) => c[0]);
  const lats = coords.map((c) => c[1]);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
}

function imageToRow(overlay: KmlImageOverlay, placeTitle: string): OverlayRow {
  return {
    kind: "image", kmlHandle: overlay.kmlHandle, indexInFile: overlay.indexInFile, name: overlay.name,
    opacity: overlay.opacity, placeTitle, bounds: boundsOf(overlay.corners), order: overlay.order,
  };
}

function regionToRow(region: KmlRegion, placeTitle: string): OverlayRow {
  // GeoJSON closes a ring by repeating its first point as its last --
  // dropped here so it isn't double-counted in the bounds.
  const verts = region.ring.slice(0, -1);
  return {
    kind: "region", kmlHandle: region.kmlHandle, indexInFile: region.indexInFile, name: region.name,
    opacity: region.opacity, placeTitle, bounds: boundsOf(verts), order: Infinity,
  };
}

function lineToRow(line: KmlLine, placeTitle: string): OverlayRow {
  return {
    kind: "line", kmlHandle: line.kmlHandle, indexInFile: line.indexInFile, name: line.name,
    opacity: 1, placeTitle, bounds: boundsOf(line.coords), order: Infinity,
  };
}

function untitled(kind: RowKind): string {
  if (kind === "image") return t("Untitled overlay");
  if (kind === "region") return t("Untitled region");
  return t("Untitled line");
}

/** Map file handle -> its Media description ("Indiana 1817"). Best-effort:
 * a failed fetch just means unnamed rows stay "Untitled". */
async function fetchFileDescs(handles: string[]): Promise<Map<string, string>> {
  try {
    const records = await fetchObjectsByHandle(await getToken(), "media", handles);
    return new Map([...records].map(([handle, media]) => [handle, String(media.desc ?? "").trim()]));
  } catch {
    return new Map();
  }
}

/** A feature with no name of its own (an uploaded file's features often
 * carry none) is labelled with its file's Media description, which is what
 * the overlay is called everywhere else in the app. Several unnamed rows from
 * the same file get "(1)", "(2)"... so they stay tellable apart. */
function nameFromFileDesc(rows: OverlayRow[], descs: Map<string, string>): OverlayRow[] {
  const unnamedPerFile = new Map<string, number>();
  for (const row of rows) {
    if (!row.name) unnamedPerFile.set(row.kmlHandle, (unnamedPerFile.get(row.kmlHandle) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const desc = descs.get(row.kmlHandle);
    if (row.name || !desc) return row;
    const n = (seen.get(row.kmlHandle) ?? 0) + 1;
    seen.set(row.kmlHandle, n);
    return { ...row, name: (unnamedPerFile.get(row.kmlHandle) ?? 0) > 1 ? `${desc} (${n})` : desc };
  });
}

/** Rows that are successive versions of one boundary -- same file, same
 * name, their own dates, never two at once -- as one group each; every other
 * row is a group of its own. A county from the historical atlas has up to
 * a few dozen versions, of which the map shows one. */
function groupVersions(rows: OverlayRow[], shapes: Map<string, Feature[]>): OverlayRow[][] {
  const groups = new Map<string, OverlayRow[]>();
  for (const row of rows) {
    const shape = row.kind === "image" ? undefined : shapes.get(row.kmlHandle)?.[row.indexInFile];
    const dated = shape && shapeTimespan(shape) && row.name;
    const key = dated ? `${row.kind}:${row.kmlHandle}:${row.name}` : `one:${rowKey(row.kind, row.kmlHandle, row.indexInFile)}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const span = (row: OverlayRow) => shapeTimespan(shapes.get(row.kmlHandle)![row.indexInFile])!;
  return [...groups.values()].flatMap((group) => {
    if (group.length === 1) return [group];
    const inOrder = [...group].sort((a, b) => (span(a).begin ?? "").localeCompare(span(b).begin ?? ""));
    const successive = inOrder.every((row, i) => {
      const end = span(row).end;
      const next = inOrder[i + 1];
      return !next || (!!end && end <= (span(next).begin ?? ""));
    });
    return successive ? [inOrder] : group.map((row) => [row]);
  });
}

interface OverlayLayersPanelProps {
  /** Same set MapView passes to MapCanvas -- the panel only ever lists
   * items actually visible (or hidden-by-date) on the map right now. */
  places: MapPlace[];
  ohmYear: number | null;
  /** Fired when a row is clicked, so MapView can fit the map to that item's
   * bounding box -- zooming out as readily as in, unlike a plain centroid
   * ease. */
  onFlyTo: (bounds: [number, number, number, number]) => void;
  /** Which rows (by rowKey) are checked off the map for the rest of this
   * session -- owned by MapView (not persisted anywhere; a plain view
   * preference, not an edit to anyone's file) so MapCanvas can see it too
   * and actually stop drawing them. */
  hiddenKeys: Set<string>;
  onToggleHidden: (key: string) => void;
  /** Which rows (by rowKey) have a view-time opacity override in place --
   * same "owned by MapView, not persisted" nature as `hiddenKeys`. A row
   * with no entry here shows its own saved opacity. */
  opacityOverrides: Map<string, number>;
  onOverrideOpacity: (key: string, opacity: number) => void;
  /** Set on a person's map when they moved between places: a row of its own
   * above the overlays, for the lines worked out from their events. Off
   * until asked for, unlike an overlay, so it isn't one of `hiddenKeys`. */
  journey?: {
    shown: boolean;
    onToggle: () => void;
    opacity: number;
    onOpacity: (opacity: number) => void;
    onFlyTo: () => void;
  };
}

export function OverlayLayersPanel({
  places, ohmYear, onFlyTo, hiddenKeys, onToggleHidden, opacityOverrides, onOverrideOpacity, journey,
}: OverlayLayersPanelProps) {
  // Not sorted: `places` comes in MapCanvas's own drawing order (the opened
  // place, then what it encloses, level by level), so regions and lines
  // list the way they stack on the map -- country, then states, then
  // counties.
  const kmlKey = [...new Set(places.flatMap((place) => place.kmlMedia))].join(",");
  const [rows, setRows] = useState<OverlayRow[]>([]);
  // Each file's shapes, as MapCanvas draws them: for a row's own dates, and
  // whether they put it on the map now.
  const [shapes, setShapes] = useState<Map<string, Feature[]>>(new Map());
  // Expanded by default -- the panel only appears at all once a place with
  // an overlay is on screen, and selecting that place is already the
  // deliberate act; the controls it exists to offer shouldn't need a second
  // click to reveal.
  const [opened, setOpened] = useState(true);

  useEffect(() => {
    if (kmlKey === "") {
      setRows([]);
      return;
    }
    let cancelled = false;
    const handles = kmlKey.split(",");
    const placeByKmlHandle = new Map(
      places.flatMap((place) => place.kmlMedia.map((handle) => [handle, place] as const))
    );
    Promise.all([
      fetchAllKmlImageOverlays(handles), fetchAllKmlRegions(handles), fetchAllKmlLines(handles),
      fetchFileDescs(handles), Promise.all(handles.map((handle) => fetchAllKmlFeatures([handle]))),
    ]).then(([overlays, regions, lines, descs, files]) => {
      if (cancelled) return;
      setShapes(new Map(handles.map((handle, i) => [handle, files[i]])));
      const titleOf = (kmlHandle: string) => placeByKmlHandle.get(kmlHandle)?.title ?? "";
      const imageRows = overlays.map((o) => imageToRow(o, titleOf(o.kmlHandle)));
      const regionRows = regions.map((r) => regionToRow(r, titleOf(r.kmlHandle)));
      const lineRows = lines.map((l) => lineToRow(l, titleOf(l.kmlHandle)));
      imageRows.sort((a, b) => a.order - b.order);
      setRows(nameFromFileDesc([...imageRows, ...regionRows, ...lineRows], descs));
    });
    return () => {
      cancelled = true;
    };
    // `places` is read for its own kmlMedia/title only when this actually
    // refetches (kmlKey changing) -- not a dependency itself, same
    // reasoning as MapCanvas.tsx's identical exclusion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kmlKey]);

  function nameDateOf(row: OverlayRow): GrampsDate | undefined {
    return places.find((place) => place.kmlMedia.includes(row.kmlHandle))?.nameDate;
  }

  const inYear = new Map([...shapes].map(([handle, features]) => [handle, shapesInYear(features, ohmYear)]));
  const isInYear = (row: OverlayRow) => inYear.get(row.kmlHandle)?.[row.indexInFile] ?? true;
  const groups = groupVersions(rows, shapes);

  const count = groups.length + (journey ? 1 : 0);
  if (count === 0) return null;

  return (
    // Clear of the map's own zoom buttons, in the corner beside it.
    <Paper withBorder shadow="md" p="xs" style={{ position: "absolute", right: 52, top: 12, width: 260, zIndex: 3 }}>
      <UnstyledButton onClick={() => setOpened((o) => !o)} style={{ display: "block", width: "100%" }}>
        <Group justify="space-between" wrap="nowrap">
          <Text size="xs" fw={600} c="dimmed">
            {t("Overlays")} {count > 1 ? `(${count})` : ""}
          </Text>
          <Text size="xs" c="dimmed">{opened ? "▾" : "▸"}</Text>
        </Group>
      </UnstyledButton>
      <Collapse in={opened}>
        {/* As wide as the panel, not as its longest name, so names shorten
            and the lines under them wrap. */}
        <ScrollArea.Autosize mah={320} mt={8} styles={{ content: { display: "block", width: "100%", minWidth: 0 } }}>
          <Stack gap={10}>
            {journey && (
              <Stack gap={4}>
                <Group gap={6} wrap="nowrap" align="flex-start">
                  <Checkbox
                    size="xs"
                    mt={2}
                    checked={journey.shown}
                    onChange={journey.onToggle}
                    aria-label={`${t("Show on map")}: ${t("Journey")}`}
                  />
                  <UnstyledButton
                    onClick={journey.onFlyTo}
                    title={t("Go to overlay")}
                    disabled={!journey.shown}
                    style={{ flex: 1, minWidth: 0, textAlign: "left" }}
                  >
                    <Text size="xs" fw={500} truncate c={journey.shown ? undefined : "dimmed"}>{t("Journey")}</Text>
                    <Text size="xs" c="dimmed">{t("Places in date order, not the route taken")}</Text>
                  </UnstyledButton>
                </Group>
                <Slider
                  size="xs"
                  ml={26}
                  min={0}
                  max={1}
                  step={0.05}
                  value={journey.opacity}
                  label={(v) => `${Math.round(v * 100)}%`}
                  onChange={journey.onOpacity}
                  disabled={!journey.shown}
                />
              </Stack>
            )}
            {groups.map((group) => {
              // The version on the map now, or else the last one.
              const row = group.find(isInYear) ?? group[group.length - 1];
              const key = rowKey(row.kind, row.kmlHandle, row.indexInFile);
              const keys = group.map((r) => rowKey(r.kind, r.kmlHandle, r.indexInFile));
              // An image goes by its place's date, a shape by its own.
              const nameDate = row.kind === "image" ? nameDateOf(row) : undefined;
              const shape = row.kind === "image" ? undefined : shapes.get(row.kmlHandle)?.[row.indexInFile];
              const span = shape && shapeTimespan(shape);
              const dates = nameDate ? formatDisplayDate(nameDate) : span ? displayTimespan(span) : "";
              const visibleNow = row.kind === "image"
                ? overlayDateVisible(nameDate, ohmYear)
                : isInYear(row);
              const nameThen = shape?.properties?.nameThen;
              const formerName = typeof nameThen === "string" && nameThen !== "" && row.name !== nameThen && !row.name?.startsWith(`${nameThen},`) ? nameThen : "";
              const shown = !hiddenKeys.has(key);
              // The override if one's been set this session, otherwise the
              // item's own saved value -- see this component's own doc
              // comment on why there's no separate "reset" affordance:
              // dragging back never needs one, it just sets the override to
              // the same number the row already started at.
              const opacity = opacityOverrides.get(key) ?? row.opacity;
              return (
                <Stack key={keys[0]} gap={4}>
                  <Group gap={6} wrap="nowrap" align="flex-start">
                    <Checkbox
                      size="xs"
                      mt={2}
                      checked={shown}
                      onChange={() => keys.forEach(onToggleHidden)}
                      aria-label={t("Show on map")}
                    />
                    <UnstyledButton
                      onClick={() => onFlyTo(row.bounds)}
                      title={t("Go to overlay")}
                      disabled={!shown}
                      style={{ flex: 1, minWidth: 0, textAlign: "left" }}
                    >
                      <Text size="xs" fw={500} truncate c={shown && visibleNow ? undefined : "dimmed"}>
                        {row.name || untitled(row.kind)}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {row.placeTitle}
                        {formerName ? ` · ${t("called {name}").replace("{name}", formerName)}` : ""}
                        {dates ? ` · ${dates}` : ""}
                        {!visibleNow ? ` (${t("hidden now")})` : ""}
                      </Text>
                      {shape?.properties?.approximate === true && <Text size="xs" c="dimmed">{t("Approximate")}</Text>}
                      {typeof shape?.properties?.landDescription === "string" && (
                        <Text size="xs" c="dimmed" lineClamp={3}>“{shape.properties.landDescription}”</Text>
                      )}
                    </UnstyledButton>
                  </Group>
                  <Slider
                    size="xs"
                    ml={26}
                    // 0 is allowed: a region's border is drawn by its
                    // own line layer, so 0% leaves just the outline.
                    min={0}
                    max={1}
                    step={0.05}
                    value={opacity}
                    label={(v) => `${Math.round(v * 100)}%`}
                    onChange={(v) => keys.forEach((k) => onOverrideOpacity(k, v))}
                    disabled={!shown}
                  />
                </Stack>
              );
            })}
          </Stack>
        </ScrollArea.Autosize>
      </Collapse>
    </Paper>
  );
}
