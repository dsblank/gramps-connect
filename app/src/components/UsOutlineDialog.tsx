// "US county or state outline over time" on a place: finds it in the
// Newberry Library's atlas (store/usOutlines.ts), shows how its
// boundary changed, and adds it as a map overlay, with an Undo.
import { useEffect, useMemo, useState } from "react";
import { Alert, Anchor, Badge, Button, Group, Loader, Modal, NavLink, ScrollArea, Slider, Stack, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { MultiPolygon } from "geojson";
import {
  addOutline, areaColor, areaTitle, areaUrl, fetchAreas, fetchOutline, nearArea, overlaySources, placeClues,
  searchAreas, suggestAreas, type Area, type PlaceClues, type Outline,
} from "../store/usOutlines";
import { removeAddedOverlay } from "../store/mapOverlays";
import { treeAncestors } from "../store/govImport";
import { showUndoAction } from "./undoNotice";
import { displayTimespan } from "./visuals/shapeDateText";
import { t } from "../i18n/i18n";

const MAX_SHOWN = 20;
const ATLAS_URL = "https://publications.newberry.org/ahcb/";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface Loaded {
  areas: Area[];
  clues: PlaceClues;
  /** Where the place's overlays came from: an outline it already has. */
  sources: Set<string>;
}

interface Props {
  /** The place's record. */
  place: Record<string, unknown> & { handle: string };
  /** Its map overlays' handles. */
  overlays: string[];
  onClose: () => void;
  /** After adding, and again after an Undo. */
  onChanged: () => void;
}

export function UsOutlineDialog({ place, overlays, onClose, onChanged }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Area | null>(null);
  const [saving, setSaving] = useState(false);

  // Read once, for the place the dialog was opened on.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const refs = ((place.placeref_list as { ref?: string }[] | undefined) ?? []).flatMap((r) => (r.ref ? [r.ref] : []));
      const [areas, above, sources] = await Promise.all([fetchAreas(), treeAncestors(refs), overlaySources(overlays)]);
      if (cancelled) return;
      const clues = placeClues(place, above);
      setLoaded({ areas, clues, sources });
      setPicked(suggestAreas(areas, clues).pick);
    })().catch((err) => {
      if (!cancelled) setError(message(err));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const searching = query.trim() !== "";
  const found = useMemo(() => {
    if (!loaded) return [];
    return searching ? searchAreas(loaded.areas, query, loaded.clues) : suggestAreas(loaded.areas, loaded.clues).found;
  }, [loaded, query, searching]);
  const alreadyHere = (area: Area) => !!loaded?.sources.has(areaUrl(area));

  async function add(area: Area) {
    setSaving(true);
    setError(null);
    try {
      const added = await addOutline(place.handle, area);
      onChanged();
      onClose();
      showUndoAction({
        message: [
          t("Added the outline of {county}.").replace("{county}", areaTitle(area)),
          added.coords && t("Coordinates were filled in from the overlay."),
        ].filter(Boolean).join(" "),
        onUndo: async () => {
          try {
            await removeAddedOverlay(place.handle, added);
            notifications.show({ color: "blue", message: t("Undone. The outline is gone from this place.") });
          } catch (err) {
            notifications.show({ color: "red", message: message(err) });
          }
          onChanged();
        },
      });
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  }

  return (
    <Modal opened onClose={saving ? () => {} : onClose} title={t("US county or state outline over time")} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("Adds the boundary of a county, state or territory as a map overlay that changes with the historical map's year.")}{" "}
          {t("From the {atlas}, which ends in 2000.").split("{atlas}").flatMap((part, i) => (i === 0 ? [part] : [
            <Anchor key="atlas" href={ATLAS_URL} target="_blank" rel="noopener noreferrer" size="sm">Atlas of Historical County Boundaries</Anchor>, part,
          ]))}
        </Text>
        {!loaded && !error && <Group justify="center" p="md"><Loader size="sm" /></Group>}
        {loaded && (
          <>
            <TextInput
              label={t("Find a county or state")}
              placeholder={t("Name, now or then")}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              disabled={saving}
            />
            {found.length === 0 ? (
              <Text size="sm">
                {searching ? t("No county or state found.") : t("No county or state has this place's name. Type one to find it.")}
              </Text>
            ) : (
              <ScrollArea.Autosize mah={190} type="auto">
                {found.slice(0, MAX_SHOWN).map((area) => (
                  <NavLink
                    key={area.id}
                    active={area.id === picked?.id}
                    disabled={saving}
                    onClick={() => setPicked(area)}
                    label={areaTitle(area)}
                    description={[
                      area.end
                        ? displayTimespan({ begin: area.begin.slice(0, 4), end: area.end.slice(0, 4) })
                        : displayTimespan({ begin: area.begin.slice(0, 4) }),
                      area.otherNames && t("also called {names}").replace("{names}", area.otherNames.join(", ")),
                    ].filter(Boolean).join(" · ")}
                    rightSection={alreadyHere(area) ? <Badge size="xs" color="teal" variant="light">{t("Already added")}</Badge> : undefined}
                  />
                ))}
                {found.length > MAX_SHOWN && (
                  <Text size="xs" c="dimmed" p="xs">{t("More were found. Add the state to narrow it down.")}</Text>
                )}
              </ScrollArea.Autosize>
            )}
            {picked && <AreaPreview key={picked.id} area={picked} coords={loaded.clues.coords} />}
          </>
        )}
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button onClick={() => picked && void add(picked)} loading={saving} disabled={!picked || alreadyHere(picked)}>
            {t("Add outline")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const PREVIEW_W = 520;
const PREVIEW_H = 220;

/** Draws each version to one scale, so stepping through them shows the
 * area growing and shrinking. North is up; no map behind it. */
function projector([west, south, east, north]: Area["bbox"]) {
  const squash = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const pad = 8;
  const scale = Math.min((PREVIEW_W - 2 * pad) / ((east - west) * squash), (PREVIEW_H - 2 * pad) / (north - south));
  const left = (PREVIEW_W - (east - west) * squash * scale) / 2;
  const top = (PREVIEW_H - (north - south) * scale) / 2;
  return ([lon, lat]: number[]): [number, number] => [left + (lon - west) * squash * scale, top + (north - lat) * scale];
}

function shapePath(shape: MultiPolygon, project: ReturnType<typeof projector>): string {
  return shape.coordinates.flat()
    .map((ring) => `M${ring.map((p) => project(p).map((v) => v.toFixed(1)).join(",")).join("L")}Z`).join("");
}

function AreaPreview({ area, coords }: { area: Area; coords: [number, number] | null }) {
  const [outline, setOutline] = useState<Outline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(area.versions - 1);

  useEffect(() => {
    let cancelled = false;
    fetchOutline(area).then(
      (o) => { if (!cancelled) setOutline(o); },
      (err) => { if (!cancelled) setError(message(err)); },
    );
    return () => { cancelled = true; };
  }, [area]);

  const project = useMemo(() => projector(area.bbox), [area]);
  const paths = useMemo(() => outline?.features.map((f) => shapePath(f.geometry, project)), [outline, project]);
  if (error) return <Alert color="red">{error}</Alert>;
  if (!outline || !paths) return <Group justify="center" h={PREVIEW_H}><Loader size="sm" /></Group>;

  const shown = outline.features[version].properties;
  const color = areaColor(area);
  const inside = coords && nearArea(area, coords);
  const pin = inside ? project([coords[1], coords[0]]) : null;
  return (
    <Stack gap={6}>
      <svg
        viewBox={`0 0 ${PREVIEW_W} ${PREVIEW_H}`}
        role="img"
        aria-label={t("Outline of {county}").replace("{county}", areaTitle(area))}
        style={{ width: "100%", border: "1px solid var(--mantine-color-default-border)", borderRadius: 4 }}
      >
        {paths.map((d, i) => i !== version && (
          <path key={i} d={d} fill="none" stroke="var(--mantine-color-dimmed)" strokeWidth={0.5} opacity={0.4} />
        ))}
        <path d={paths[version]} fill={color} fillOpacity={0.25} fillRule="evenodd" stroke={color} strokeWidth={2} />
        {pin && <circle cx={pin[0]} cy={pin[1]} r={4} fill="var(--mantine-color-red-6)" stroke="#fff" />}
      </svg>
      {paths.length > 1 && (
        <Slider
          min={0}
          max={paths.length - 1}
          value={version}
          onChange={setVersion}
          label={null}
          thumbLabel={t("Version of the boundary")}
        />
      )}
      <Text size="sm" fw={500}>
        {displayTimespan(shown.timespan)}
        {shown.nameThen !== area.name && ` · ${t("called {name}").replace("{name}", shown.nameThen)}`}
        {shown.stateThen && shown.stateThen !== area.state && ` · ${shown.stateThen}`}
      </Text>
      <Text size="xs" c="dimmed">{shown.change}</Text>
      {coords && !inside && (
        <Text size="xs" c="orange">{t("This place's coordinates aren't inside this outline. Check that it's the right one.")}</Text>
      )}
    </Stack>
  );
}
