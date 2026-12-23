// "Find an outline" on a place: looks for its boundary in the Newberry
// Library's atlas of US counties and states over time (store/usOutlines.ts)
// and on Wikidata (store/findOutline.ts), shows it, says when it looks like
// another place's, and adds it as a map overlay, with an Undo.
import { useEffect, useMemo, useState } from "react";
import { Alert, Anchor, Badge, Button, Group, Loader, Modal, NavLink, ScrollArea, Slider, Stack, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { Feature, Position } from "geojson";
import {
  addOutline, areaColor, areaTitle, areaUrl, fetchAreas, fetchOutline, nearArea, overlaySources, placeClues,
  searchAreas, suggestAreas, type Area, type PlaceClues, type Outline,
} from "../store/usOutlines";
import {
  addWikidataOutline, fetchWikidataOutline, outlineConflict, outlineFits, searchWikidataOutlines, sortByFit, wikidataOutlineColor,
  type FoundOutline, type WikidataOutline, type WikidataOutlines,
} from "../store/findOutline";
import { boundsOfOverlay, removeAddedOverlay } from "../store/mapOverlays";
import { placeNameLanguages } from "../store/placeNameLanguages";
import { normalizePlaceName, wikidataItemUrl } from "../store/wikidataApi";
import { treeAncestors } from "../store/govImport";
import { showUndoAction } from "./undoNotice";
import { displayTimespan } from "./visuals/shapeDateText";
import { t } from "../i18n/i18n";

/** From each source, so neither crowds out the other. */
const MAX_SHOWN = 12;
const SEARCH_DEBOUNCE_MS = 350;
const ATLAS_URL = "https://publications.newberry.org/ahcb/";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const idOf = (f: FoundOutline) => ("area" in f ? f.area.id : f.item.qid);
const urlOf = (f: FoundOutline) => ("area" in f ? areaUrl(f.area) : wikidataItemUrl(f.item.qid));
const nameOf = (f: FoundOutline) => ("area" in f ? areaTitle(f.area) : f.item.label);

/** "county" for one: "Decatur, Indiana" alone could be the city. Louisiana
 * has parishes, and "Norfolk (city)" already says what it is. */
function kindOf(area: Area): string | false {
  return !!area.state && area.state !== "Louisiana" && !area.name.endsWith("(city)") && t("county");
}

/** Its name, and what and where it is. */
function fullNameOf(f: FoundOutline): string {
  const more = "area" in f ? kindOf(f.area) : f.item.description;
  return more ? `${nameOf(f)} (${more})` : nameOf(f);
}

function descriptionOf(f: FoundOutline): string {
  if ("area" in f) {
    const { begin, end, otherNames } = f.area;
    return [
      kindOf(f.area),
      displayTimespan({ begin: begin.slice(0, 4), ...(end ? { end: end.slice(0, 4) } : {}) }),
      otherNames && t("also called {names}").replace("{names}", otherNames.join(", ")),
      "Atlas",
    ].filter(Boolean).join(" · ");
  }
  return [f.item.description, !f.item.ended && t("today's boundary"), "Wikidata"].filter(Boolean).join(" · ");
}

interface Loaded {
  clues: PlaceClues;
  /** Where the place's overlays came from: an outline it already has. */
  sources: Set<string>;
}

interface Props {
  /** The place's record. */
  place: Record<string, unknown> & { handle: string };
  /** Its map overlays. */
  overlays: { handle: string; desc: string }[];
  onClose: () => void;
  /** After adding, and again after an Undo. */
  onChanged: () => void;
}

export function FindOutlineDialog({ place, overlays, onClose, onChanged }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [areas, setAreas] = useState<Area[] | null>(null);
  const [atlasError, setAtlasError] = useState<string | null>(null);
  const [wikidata, setWikidata] = useState<WikidataOutlines | "failed" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Opens with the place's own name searched for.
  const [query, setQuery] = useState(() => placeClues(place, []).names[0] ?? "");
  const [typed, setTyped] = useState(false);
  const [chosen, setChosen] = useState<FoundOutline | null>(null);
  const [saving, setSaving] = useState(false);

  // Read once, for the place the dialog was opened on. Either source can
  // fail without stopping the other.
  useEffect(() => {
    let cancelled = false;
    const refs = ((place.placeref_list as { ref?: string }[] | undefined) ?? []).flatMap((r) => (r.ref ? [r.ref] : []));
    Promise.all([treeAncestors(refs), overlaySources(overlays.map((o) => o.handle))]).then(
      ([above, sources]) => { if (!cancelled) setLoaded({ clues: placeClues(place, above), sources }); },
      (err) => { if (!cancelled) setError(message(err)); },
    );
    fetchAreas().then(
      (all) => { if (!cancelled) setAreas(all); },
      (err) => { if (!cancelled) { setAreas([]); setAtlasError(message(err)); } },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const term = query.trim();
  useEffect(() => {
    setWikidata(null);
    if (term.length < 2) { setWikidata({ found: [], without: 0 }); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchWikidataOutlines(term, placeNameLanguages()[0] ?? "en", controller.signal).then(
        (result) => { if (!controller.signal.aborted) setWikidata(result); },
        () => { if (!controller.signal.aborted) setWikidata("failed"); },
      );
    }, typed ? SEARCH_DEBOUNCE_MS : 0);
    return () => { clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);

  const clues = loaded?.clues;
  const { found, more, suggested } = useMemo(() => {
    if (!clues) return { found: [], more: false, suggested: null };
    const suggestion = !typed && areas ? suggestAreas(areas, clues) : null;
    const inAtlas = suggestion?.found ?? (areas && term ? searchAreas(areas, query, clues) : []);
    const atlas = sortByFit(inAtlas.map((area) => ({ area })), clues);
    const others = sortByFit((wikidata && wikidata !== "failed" ? wikidata.found : []).map((item) => ({ item })), clues);
    // Picked for you only when it's surely this place: the Atlas's, which
    // has the most to show, else the only one on Wikidata that fits.
    let pick: FoundOutline | null = suggestion?.pick ? { area: suggestion.pick } : null;
    if (pick && outlineConflict(pick, clues)) pick = null;
    if (!pick && !typed) {
      const names = clues.names.map(normalizePlaceName);
      const same = others.filter((f) => names.includes(normalizePlaceName(f.item.label)) && outlineFits(f, clues));
      if (same.length === 1) pick = same[0];
    }
    return {
      found: sortByFit<FoundOutline>([...atlas.slice(0, MAX_SHOWN), ...others.slice(0, MAX_SHOWN)], clues),
      more: atlas.length > MAX_SHOWN || others.length > MAX_SHOWN,
      suggested: pick,
    };
  }, [clues, areas, wikidata, query, term, typed]);

  const picked = chosen ?? suggested;
  const alreadyHere = (f: FoundOutline) => !!loaded?.sources.has(urlOf(f));
  const conflict = picked && clues ? outlineConflict(picked, clues) : null;
  const searching = !loaded || !areas || !wikidata;

  async function add(f: FoundOutline) {
    setSaving(true);
    setError(null);
    try {
      const added = "area" in f ? await addOutline(place.handle, f.area) : await addWikidataOutline(place.handle, f.item);
      onChanged();
      onClose();
      showUndoAction({
        message: [
          t("Added the outline of {county}.").replace("{county}", nameOf(f)),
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
    <Modal opened onClose={saving ? () => {} : onClose} title={t("Find an outline")} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("US counties and states come from the {atlas}, which ends in 2000, and change with the historical map's year. Other outlines come from {wikidata}.")
            .split(/(\{atlas\}|\{wikidata\})/).map((part, i) => (
              part === "{atlas}" ? <Anchor key={i} href={ATLAS_URL} target="_blank" rel="noopener noreferrer" size="sm">Atlas of Historical County Boundaries</Anchor>
                : part === "{wikidata}" ? <Anchor key={i} href="https://www.wikidata.org" target="_blank" rel="noopener noreferrer" size="sm">Wikidata</Anchor>
                  : part
            ))}
        </Text>
        {overlays.length > 0 && (
          <Text size="sm">
            {t("Already on this place: {names}").replace("{names}", overlays.map((o) => o.desc || t("Map overlay")).join(", "))}
          </Text>
        )}
        <TextInput
          label={t("Find a place")}
          placeholder={t("Name, now or then")}
          value={query}
          onChange={(e) => { setQuery(e.currentTarget.value); setTyped(true); setChosen(null); }}
          rightSection={searching && !error ? <Loader size="xs" /> : undefined}
          disabled={saving}
        />
        {found.length > 0 && (
          <ScrollArea.Autosize mah={190} type="auto">
            {found.map((f) => (
              <NavLink
                key={idOf(f)}
                active={!!picked && idOf(f) === idOf(picked)}
                disabled={saving}
                onClick={() => setChosen(f)}
                label={nameOf(f)}
                description={descriptionOf(f)}
                rightSection={alreadyHere(f) ? <Badge size="xs" color="teal" variant="light">{t("Already added")}</Badge> : undefined}
              />
            ))}
            {more && <Text size="xs" c="dimmed" p="xs">{t("More were found. Add the state or country to narrow it down.")}</Text>}
          </ScrollArea.Autosize>
        )}
        {found.length === 0 && !searching && term !== "" && <Text size="sm">{t("No outline found.")}</Text>}
        {wikidata && wikidata !== "failed" && wikidata.without > 0 && (
          <Text size="xs" c="dimmed">
            {t("Places with this name that Wikidata has no outline for: {count}").replace("{count}", String(wikidata.without))}
          </Text>
        )}
        {atlasError && <Text size="xs" c="orange">{atlasError}</Text>}
        {wikidata === "failed" && <Text size="xs" c="orange">{t("Wikidata can't be reached right now.")}</Text>}
        {picked && conflict && (
          <Alert color="orange">
            {t("This place is in {where}. This is the outline of {outline}. Check that it's the right one.")
              .replace("{where}", conflict)
              .replace("{outline}", fullNameOf(picked))}
          </Alert>
        )}
        {picked && clues && ("area" in picked
          ? <AtlasPreview key={idOf(picked)} area={picked.area} coords={clues.coords} />
          : <WikidataPreview key={idOf(picked)} item={picked.item} coords={clues.coords} />)}
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button onClick={() => picked && void add(picked)} loading={saving} disabled={!picked || !loaded || alreadyHere(picked)}>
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
  // A box across the 180th meridian has an east beyond 180.
  return ([lon, lat]: number[]): [number, number] => [left + ((lon < west - 180 ? lon + 360 : lon) - west) * squash * scale, top + (north - lat) * scale];
}

function shapePath({ geometry }: Feature, project: ReturnType<typeof projector>): string {
  const rings: Position[][] = geometry?.type === "MultiPolygon" ? geometry.coordinates.flat()
    : geometry?.type === "Polygon" ? geometry.coordinates : [];
  return rings.map((ring) => `M${ring.map((p) => project(p).map((v) => v.toFixed(1)).join(",")).join("L")}Z`).join("");
}

/** `shown` filled in, over faint `others`, with a dot where the place is. */
function Drawing({ name, color, bbox, shown, others = [], coords }: {
  name: string; color: string; bbox: Area["bbox"]; shown: Feature[]; others?: Feature[]; coords: PlaceClues["coords"];
}) {
  const project = useMemo(() => projector(bbox), [bbox]);
  const inside = coords && nearArea({ bbox }, coords);
  const pin = inside ? project([coords[1], coords[0]]) : null;
  return (
    <>
      <svg
        viewBox={`0 0 ${PREVIEW_W} ${PREVIEW_H}`}
        role="img"
        aria-label={t("Outline of {county}").replace("{county}", name)}
        style={{ width: "100%", border: "1px solid var(--mantine-color-default-border)", borderRadius: 4 }}
      >
        {others.map((f, i) => (
          <path key={i} d={shapePath(f, project)} fill="none" stroke="var(--mantine-color-dimmed)" strokeWidth={0.5} opacity={0.4} />
        ))}
        {shown.map((f, i) => (
          <path key={i} d={shapePath(f, project)} fill={color} fillOpacity={0.25} fillRule="evenodd" stroke={color} strokeWidth={2} />
        ))}
        {pin && <circle cx={pin[0]} cy={pin[1]} r={4} fill="var(--mantine-color-red-6)" stroke="#fff" />}
      </svg>
      {coords && !inside && (
        <Text size="xs" c="orange">{t("This place's coordinates aren't inside this outline. Check that it's the right one.")}</Text>
      )}
    </>
  );
}

/** What `load` gives, once it's here; `load` is only called once. */
function useLoaded<T>(load: () => Promise<T>): { value: T | null; error: string | null } {
  const [state, setState] = useState<{ value: T | null; error: string | null }>({ value: null, error: null });
  useEffect(() => {
    let cancelled = false;
    load().then(
      (value) => { if (!cancelled) setState({ value, error: null }); },
      (err) => { if (!cancelled) setState({ value: null, error: message(err) }); },
    );
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

function Waiting({ error }: { error: string | null }) {
  return error ? <Alert color="red">{error}</Alert> : <Group justify="center" h={PREVIEW_H}><Loader size="sm" /></Group>;
}

function WikidataPreview({ item, coords }: { item: WikidataOutline; coords: PlaceClues["coords"] }) {
  const { value: features, error } = useLoaded(() => fetchWikidataOutline(item));
  const bbox = useMemo(() => features && boundsOfOverlay(features, []), [features]);
  if (!features || !bbox) return <Waiting error={error} />;
  return <Drawing name={item.label} color={wikidataOutlineColor(item)} bbox={bbox} shown={features} coords={coords} />;
}

function AtlasPreview({ area, coords }: { area: Area; coords: PlaceClues["coords"] }) {
  const { value: outline, error } = useLoaded<Outline>(() => fetchOutline(area));
  const [version, setVersion] = useState(area.versions - 1);
  if (!outline) return <Waiting error={error} />;
  const { features } = outline;
  const shown = features[version].properties;
  return (
    <Stack gap={6}>
      <Drawing
        name={areaTitle(area)} color={areaColor(area)} bbox={area.bbox} coords={coords}
        shown={[features[version]]} others={features.filter((_, i) => i !== version)}
      />
      {features.length > 1 && (
        <Slider
          min={0}
          max={features.length - 1}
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
    </Stack>
  );
}
