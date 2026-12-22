// "US county outline over time" on a place: finds its county in the
// Newberry Library's atlas (store/countyOutlines.ts), shows how its
// boundary changed, and adds it as a map overlay, with an Undo.
import { useEffect, useMemo, useState } from "react";
import { Alert, Anchor, Badge, Button, Group, Loader, Modal, NavLink, ScrollArea, Slider, Stack, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { MultiPolygon } from "geojson";
import {
  addCountyOutline, countyClues, countyTitle, countyUrl, fetchCounties, fetchCountyOutline, nearCounty, overlaySources, removeCountyOutline,
  searchCounties, suggestCounties, type County, type CountyClues, type CountyOutline,
} from "../store/countyOutlines";
import { treeAncestors } from "../store/govImport";
import { geoshapeColorFor } from "../store/wikidataApi";
import { showUndoAction } from "./undoNotice";
import { displayTimespan } from "./visuals/shapeDateText";
import { t } from "../i18n/i18n";

const MAX_SHOWN = 20;
const ATLAS_URL = "https://publications.newberry.org/ahcb/";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface Loaded {
  counties: County[];
  clues: CountyClues;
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

export function CountyOutlineDialog({ place, overlays, onClose, onChanged }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<County | null>(null);
  const [saving, setSaving] = useState(false);

  // Read once, for the place the dialog was opened on.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const refs = ((place.placeref_list as { ref?: string }[] | undefined) ?? []).flatMap((r) => (r.ref ? [r.ref] : []));
      const [counties, above, sources] = await Promise.all([fetchCounties(), treeAncestors(refs), overlaySources(overlays)]);
      if (cancelled) return;
      const clues = countyClues(place, above);
      setLoaded({ counties, clues, sources });
      setPicked(suggestCounties(counties, clues).pick);
    })().catch((err) => {
      if (!cancelled) setError(message(err));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const searching = query.trim() !== "";
  const found = useMemo(() => {
    if (!loaded) return [];
    return searching ? searchCounties(loaded.counties, query, loaded.clues) : suggestCounties(loaded.counties, loaded.clues).found;
  }, [loaded, query, searching]);
  const alreadyHere = (county: County) => !!loaded?.sources.has(countyUrl(county.id));

  async function add(county: County) {
    setSaving(true);
    setError(null);
    try {
      const handle = await addCountyOutline(place.handle, county);
      onChanged();
      onClose();
      showUndoAction({
        message: t("Added the outline of {county}.").replace("{county}", countyTitle(county)),
        onUndo: async () => {
          try {
            await removeCountyOutline(handle);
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
    <Modal opened onClose={saving ? () => {} : onClose} title={t("US county outline over time")} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("Adds a county's boundary as a map overlay that changes with the historical map's year.")}{" "}
          {t("From the {atlas}, which ends in 2000.").split("{atlas}").flatMap((part, i) => (i === 0 ? [part] : [
            <Anchor key="atlas" href={ATLAS_URL} target="_blank" rel="noopener noreferrer" size="sm">Atlas of Historical County Boundaries</Anchor>, part,
          ]))}
        </Text>
        {!loaded && !error && <Group justify="center" p="md"><Loader size="sm" /></Group>}
        {loaded && (
          <>
            <TextInput
              label={t("Find a county")}
              placeholder={t("County and state, now or then")}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              disabled={saving}
            />
            {found.length === 0 ? (
              <Text size="sm">
                {searching ? t("No county found.") : t("No county has this place's name. Type one to find it.")}
              </Text>
            ) : (
              <ScrollArea.Autosize mah={190} type="auto">
                {found.slice(0, MAX_SHOWN).map((county) => (
                  <NavLink
                    key={county.id}
                    active={county.id === picked?.id}
                    disabled={saving}
                    onClick={() => setPicked(county)}
                    label={countyTitle(county)}
                    description={[
                      county.end
                        ? displayTimespan({ begin: county.begin.slice(0, 4), end: county.end.slice(0, 4) })
                        : displayTimespan({ begin: county.begin.slice(0, 4) }),
                      county.otherNames && t("also called {names}").replace("{names}", county.otherNames.join(", ")),
                    ].filter(Boolean).join(" · ")}
                    rightSection={alreadyHere(county) ? <Badge size="xs" color="teal" variant="light">{t("Already added")}</Badge> : undefined}
                  />
                ))}
                {found.length > MAX_SHOWN && (
                  <Text size="xs" c="dimmed" p="xs">{t("More were found. Add the state to narrow it down.")}</Text>
                )}
              </ScrollArea.Autosize>
            )}
            {picked && <CountyPreview key={picked.id} county={picked} coords={loaded.clues.coords} />}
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
 * county growing and shrinking. North is up; no map behind it. */
function projector([west, south, east, north]: County["bbox"]) {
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

function CountyPreview({ county, coords }: { county: County; coords: [number, number] | null }) {
  const [outline, setOutline] = useState<CountyOutline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(county.versions - 1);

  useEffect(() => {
    let cancelled = false;
    fetchCountyOutline(county.id).then(
      (o) => { if (!cancelled) setOutline(o); },
      (err) => { if (!cancelled) setError(message(err)); },
    );
    return () => { cancelled = true; };
  }, [county.id]);

  const project = useMemo(() => projector(county.bbox), [county]);
  const paths = useMemo(() => outline?.features.map((f) => shapePath(f.geometry, project)), [outline, project]);
  if (error) return <Alert color="red">{error}</Alert>;
  if (!outline || !paths) return <Group justify="center" h={PREVIEW_H}><Loader size="sm" /></Group>;

  const shown = outline.features[version].properties;
  const color = geoshapeColorFor("County", county.id);
  const inside = coords && nearCounty(county, coords);
  const pin = inside ? project([coords[1], coords[0]]) : null;
  return (
    <Stack gap={6}>
      <svg
        viewBox={`0 0 ${PREVIEW_W} ${PREVIEW_H}`}
        role="img"
        aria-label={t("Outline of {county}").replace("{county}", countyTitle(county))}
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
        {shown.nameThen !== county.name && ` · ${t("called {name}").replace("{name}", shown.nameThen)}`}
        {shown.stateThen !== county.state && ` · ${shown.stateThen}`}
      </Text>
      <Text size="xs" c="dimmed">{shown.change}</Text>
      {coords && !inside && (
        <Text size="xs" c="orange">{t("This place's coordinates aren't in this county. Check that it's the right one.")}</Text>
      )}
    </Stack>
  );
}
