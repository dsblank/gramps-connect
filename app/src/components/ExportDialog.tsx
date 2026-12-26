import { useEffect, useState } from "react";
import {
  Alert,
  Anchor,
  Button,
  Collapse,
  Group,
  Loader,
  Modal,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
} from "@mantine/core";
import { getToken, hasPermissions } from "../auth/auth";
import {
  DEFAULT_LIVING,
  DEFAULT_PEOPLE,
  DEFAULT_YEARS_AFTER_DEATH,
  exportQueryParams,
  exportQueryTooLong,
  initialToggleValues,
  listExporters,
  LIVING_MODES,
  PEOPLE_FILTERS,
  PLACES_ONLY,
  PLACES_ONLY_EXTENSION,
  placeChoiceExpr,
  SAVED_FILTER_PREFIX,
  supportsExportRules,
  togglesFor,
  type ExporterSummary,
  type PlaceChoice,
} from "../store/exportersApi";
import { defaultExportSettings, getExportSettings, rememberExportSettings, type ExportSettings } from "../store/exportSettings";
import { loadChartFilters, type ChartFilter } from "../store/chartFilters";
import { goqlEnvValues } from "../store/goqlEnv";
import { envNamesIn } from "../store/goqlEnvNames";
import { getHomePersonHandle } from "../store/homePersonPreference";
import { exportLabel, stripMnemonic } from "../store/jobsPromote";
import { rememberPersonLabel, usePersonLabels } from "../store/personLabels";
import { startTreeExport } from "../store/startExport";
import { fetchPage } from "../store/api";
import { fetchTagRecords, sortTags, type TagRecord } from "../store/tagOrder";
import { PERSON_VIEW, PLACE_VIEW } from "../store/views";
import { RecordPicker } from "./RecordPicker";
import { pickerResultLabel } from "./RefPickerField";
import { t } from "../i18n/i18n";

type Stage = "loading" | "ready" | "error";

// Matches gramps-web-api's PERMISSIONS map (auth/const.py).
const PERM_VIEW_PRIVATE = "ViewPrivate";

// Offered first when it's installed: the only format that round-trips a
// tree without loss, and the one desktop Gramps recommends for backups.
const PREFERRED_EXTENSION = "gramps";

interface ExportDialogProps {
  opened: boolean;
  onClose: () => void;
}

// Fetched once per session, on the first open of the dialog, and shared by
// every instance of it (App.tsx renders one of two header layouts, each
// with its own MenuBar, and swaps between them on resize). The list is
// fixed for the life of the server process -- it's the set of installed
// exporter plugins, not tree data -- so there's nothing to invalidate.
// Same arrangement MenuBar.tsx uses for the reports list.
let exportersPromise: Promise<ExporterSummary[]> | null = null;

function loadExporters(): Promise<ExporterSummary[]> {
  if (!exportersPromise) {
    exportersPromise = (async () => listExporters(await getToken()))().catch((err) => {
      // Don't cache the failure: the next open should try again.
      exportersPromise = null;
      throw err;
    });
  }
  return exportersPromise;
}

// Asked once per session too. If the question itself fails, "Places only"
// and the saved filters just aren't offered, and the next open asks again.
let exportRulesPromise: Promise<boolean> | null = null;

function loadExportRules(): Promise<boolean> {
  if (!exportRulesPromise) {
    exportRulesPromise = (async () => supportsExportRules(await getToken()))().catch(() => {
      exportRulesPromise = null;
      return false;
    });
  }
  return exportRulesPromise;
}

function defaultExtension(exporters: ExporterSummary[]): string {
  return (exporters.find((exporter) => exporter.extension === PREFERRED_EXTENSION) ?? exporters[0])?.extension ?? PREFERRED_EXTENSION;
}

/** What the export does with living people, for the line above the Export
 * button: the setting itself is out of sight under Options. */
function livingSummary(living: string): string {
  if (living === DEFAULT_LIVING) return t("living people included");
  if (living === "ExcludeAll") return t("living people left out");
  return t("living people's details limited");
}

/** Family Trees -> Export... flow: pick a format, adjust what goes into
 * it, and dispatch the export.
 *
 * The finished file isn't downloaded here. It goes down the same pipeline
 * a report does -- promoted to an `export`-tagged Media object, announced
 * by toast, and downloadable from the Output view (see store/jobsPromote.ts
 * and related/GeneratedItemActions.tsx) -- which is what lets an export
 * that takes minutes survive this dialog, this tab, and this session. */
export function ExportDialog({ opened, onClose }: ExportDialogProps) {
  const [stage, setStage] = useState<Stage>("loading");
  const [exporters, setExporters] = useState<ExporterSummary[]>([]);
  const [extension, setExtension] = useState<string>(PREFERRED_EXTENSION);
  const [toggles, setToggles] = useState<Record<string, boolean>>(initialToggleValues);
  const [living, setLiving] = useState(DEFAULT_LIVING);
  const [yearsAfterDeath, setYearsAfterDeath] = useState(DEFAULT_YEARS_AFTER_DEATH);
  const [chosenPeople, setPeople] = useState(DEFAULT_PEOPLE);
  // Null until the server has answered.
  const [canUseRules, setCanUseRules] = useState<boolean | null>(null);
  // The tree's saved People filters, compiled; read again on every open, so
  // a filter just edited goes out as it is now. Null until they arrive.
  const [savedFilters, setSavedFilters] = useState<ChartFilter[] | null>(null);
  const [filterError, setFilterError] = useState("");
  const [starting, setStarting] = useState(false);
  const [startPerson, setStartPerson] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [placeKind, setPlaceKind] = useState("all"); // "all", "tag", "inside", or SAVED_FILTER_PREFIX plus an id
  const [placeFilters, setPlaceFilters] = useState<ChartFilter[] | null>(null);
  const [placeTag, setPlaceTag] = useState<string | null>(null);
  const [topPlace, setTopPlace] = useState<{ handle: string; label: string } | null>(null);
  const [pickingPlace, setPickingPlace] = useState(false);
  const [tags, setTags] = useState<TagRecord[] | null>(null);
  // How many places the choice finds, for the expression it was counted for.
  const [placeCount, setPlaceCount] = useState<{ expr: string; count?: number; error?: string } | null>(null);
  const labelOf = usePersonLabels(startPerson ? [startPerson] : []);
  const startLabel = startPerson ? labelOf(startPerson) : undefined;
  const [showOptions, setShowOptions] = useState(false);
  const [error, setError] = useState("");

  function applySettings(settings: ExportSettings, available: ExporterSummary[]) {
    setExtension(
      available.some((candidate) => candidate.extension === settings.extension)
        ? settings.extension!
        : defaultExtension(available)
    );
    setPeople(settings.people);
    setStartPerson(settings.startPerson);
    setLiving(settings.living);
    setYearsAfterDeath(settings.yearsAfterDeath);
    setToggles(settings.toggles);
    setPlaceKind(settings.placeKind);
    setPlaceTag(settings.placeTag);
    setTopPlace(settings.topPlace);
    setFilterError("");
  }

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    setStage("loading");
    setCanUseRules(null);
    setSavedFilters(null);
    setFilterError("");
    void loadExportRules().then(async (can) => {
      if (cancelled) return;
      setCanUseRules(can);
      if (!can) return;
      try {
        const filters = await loadChartFilters(await getToken());
        if (!cancelled) setSavedFilters(filters);
      } catch (err: any) {
        if (!cancelled) setFilterError(`${t("Couldn't load saved filters:")} ${err.message ?? String(err)}`);
      }
    });
    loadExporters()
      .then((list) => {
        if (cancelled) return;
        setExporters(list);
        // Every open starts from the last export of this tree, so what was
        // changed and then cancelled is forgotten.
        applySettings(getExportSettings(), list);
        setStage(list.length === 0 ? "error" : "ready");
        if (list.length === 0) setError(t("This server has no exporters installed."));
      })
      .catch((err: any) => {
        if (cancelled) return;
        setError(err.message ?? String(err));
        setStage("error");
      });
    return () => {
      cancelled = true;
    };
  }, [opened]);

  const exporter = exporters.find((candidate) => candidate.extension === extension) ?? null;
  // Only one format can hold places alone. Under another, the choice goes
  // back to everyone, and returns with the format. A remembered choice stays
  // when the server can't do it (any more), and nothing can be exported
  // until another is made: it must not turn into everyone by itself.
  const offerPlacesOnly =
    extension === PLACES_ONLY_EXTENSION && (canUseRules === true || chosenPeople === PLACES_ONLY);
  const people = chosenPeople === PLACES_ONLY && !offerPlacesOnly ? DEFAULT_PEOPLE : chosenPeople;
  const placesOnly = people === PLACES_ONLY;
  const usesSavedFilter = people.startsWith(SAVED_FILTER_PREFIX);
  const savedFilter = usesSavedFilter
    ? savedFilters?.find((filter) => SAVED_FILTER_PREFIX + filter.id === people) ?? null
    : null;
  const filtersPeople = people !== DEFAULT_PEOPLE && !placesOnly;
  const startsFromPerson = filtersPeople && !usesSavedFilter;
  const optionToggles = togglesFor(extension, people);

  function setToggle(key: string, value: boolean) {
    setToggles((prev) => ({ ...prev, [key]: value }));
  }

  /** A people filter starts from the home person until another is chosen.
   * Choosing one also leaves out records nothing links to: the server's
   * person filter keeps every event, place, source, note and media record
   * in the tree (FilterProxyDb), and only that option (`reference`, which
   * runs after it) trims them to what the chosen people link to. It stays
   * an option, under Options, for anyone who wants the rest. */
  function choosePeople(next: string) {
    setPeople(next);
    setFilterError("");
    if (next === DEFAULT_PEOPLE || next === PLACES_ONLY) return;
    if (!filtersPeople) setToggle("reference", true);
    if (!next.startsWith(SAVED_FILTER_PREFIX) && !startPerson) setStartPerson(getHomePersonHandle());
  }

  // A people filter needs someone to start from who still exists; a saved
  // filter has to be there still, and usable. Neither falls back to everyone.
  const peopleReady = usesSavedFilter
    ? !!savedFilter?.whereExpr
    : !startsFromPerson || (startPerson !== null && startLabel !== null);

  const placeHandle = placeKind === "tag" ? placeTag : placeKind === "inside" ? topPlace?.handle ?? null : null;
  const placeFilter = placesOnly
    ? placeFilters?.find((filter) => SAVED_FILTER_PREFIX + filter.id === placeKind) ?? null
    : null;
  // Null until the choice is complete, or for a filter that's gone or can't
  // be used: that never falls back to all places.
  const places: PlaceChoice | null =
    placeKind === "all" ? { kind: "all" }
    : placeFilter?.whereExpr ? { kind: "filter", expr: placeFilter.whereExpr }
    : placeHandle ? { kind: placeKind === "tag" ? "tag" : "inside", handle: placeHandle }
    : null;
  const placeExpr = placesOnly && places ? placeChoiceExpr(places) : null;
  const counted = placeExpr !== null && placeCount?.expr === placeExpr ? placeCount : null;
  // Counted first, so a tag no place has doesn't make an empty file.
  const placesReady = !placesOnly || (canUseRules === true && (placeKind === "all" || Boolean(counted?.count)));

  // A remembered choice that's gone: its list has arrived without it.
  const choiceGone =
    (canUseRules === false && (usesSavedFilter || placesOnly)) ||
    (usesSavedFilter && savedFilters !== null && !savedFilter) ||
    (placesOnly && placeKind.startsWith(SAVED_FILTER_PREFIX) && placeFilters !== null && !placeFilter);

  const optionValue = (toggle: { key: string; initial: boolean }) => toggles[toggle.key] ?? toggle.initial;
  const changed =
    extension !== defaultExtension(exporters) ||
    people !== DEFAULT_PEOPLE ||
    living !== DEFAULT_LIVING ||
    optionToggles.some((toggle) => optionValue(toggle) !== toggle.initial);

  const peopleLabel = placesOnly
    ? t("Places only")
    : savedFilter?.name ?? t(PEOPLE_FILTERS.find((filter) => filter.value === people)?.label ?? "");
  const summary = [
    startsFromPerson && startLabel ? `${peopleLabel}: ${startLabel}` : peopleLabel,
    ...(placesOnly ? [] : [livingSummary(living)]),
    // The server leaves them out anyway for someone who may not see them.
    toggles.private || !hasPermissions(PERM_VIEW_PRIVATE) ? t("private records left out") : t("private records included"),
  ].filter(Boolean).join(" · ");

  // Tags are read each time they're needed: one may be new since last time.
  const wantsTags = opened && placesOnly && placeKind === "tag";
  useEffect(() => {
    if (!wantsTags) return;
    let cancelled = false;
    (async () => fetchTagRecords(await getToken()))()
      .then((list) => {
        if (!cancelled) setTags(sortTags(list));
      })
      .catch((err: any) => {
        if (!cancelled) setTags([]);
        console.error("[export] couldn't load tags", err);
      });
    return () => {
      cancelled = true;
    };
  }, [wantsTags]);

  // Read on every open, like the People filters, but only once needed.
  const wantsPlaceFilters = opened && placesOnly;
  useEffect(() => {
    if (!wantsPlaceFilters) return;
    let cancelled = false;
    setPlaceFilters(null);
    (async () => loadChartFilters(await getToken(), "Place"))()
      .then((filters) => {
        if (!cancelled) setPlaceFilters(filters);
      })
      .catch((err: any) => {
        if (!cancelled) setFilterError(`${t("Couldn't load saved filters:")} ${err.message ?? String(err)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [wantsPlaceFilters]);

  useEffect(() => {
    if (!opened || placeExpr === null) return;
    let cancelled = false;
    setPlaceCount(null);
    (async () => fetchPage(PLACE_VIEW, await getToken(), null, true, placeExpr, PLACE_VIEW.orderBy, 1, []))()
      .then(({ totalCount }) => {
        if (!cancelled) setPlaceCount({ expr: placeExpr, count: totalCount ?? 0 });
      })
      .catch((err: any) => {
        if (!cancelled) setPlaceCount({ expr: placeExpr, error: err.message ?? String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [opened, placeExpr]);

  /** Starts the export and closes at once -- see startTreeExport() on why
   * the request isn't awaited here. Only a saved filter's home person and
   * bookmarks are looked up first, so the dialog can say if one is missing. */
  async function handleExport() {
    if (!exporter || !placesReady) return;
    let params: Record<string, string>;
    setStarting(true);
    setFilterError("");
    try {
      const filterExpr = savedFilter?.whereExpr;
      const envExpr = filterExpr ?? placeFilter?.whereExpr;
      params = exportQueryParams(extension, {
        toggles, living, yearsAfterDeath, people, startPerson, filterExpr,
        places: places ?? undefined,
        filterEnv: envExpr ? await goqlEnvValues(envNamesIn(envExpr)) : undefined,
      });
      if (exportQueryTooLong(params)) {
        throw new Error(
          placesOnly
            ? t("it has too many places or bookmarks in it to send with an export")
            : t("it has too many people or bookmarks in it to send with an export")
        );
      }
    } catch (err: any) {
      setFilterError(`${t("This filter can't be used:")} ${err.message ?? String(err)}`);
      return;
    } finally {
      setStarting(false);
    }
    rememberExportSettings({
      extension, people, startPerson, living, yearsAfterDeath, toggles, placeKind, placeTag, topPlace,
    });
    onClose();
    const what = placesOnly ? ["places only", placeFilter?.name].filter(Boolean).join(", ") : savedFilter?.name;
    startTreeExport(extension, exporter.name, params, what ? exportLabel(exporter.name, what) : undefined);
  }

  return (
    // Escape closes only the person search while it's open.
    <Modal opened={opened} onClose={onClose} title={t("Export Family Tree")} closeOnEscape={!picking && !pickingPlace}>
      <Stack gap="md">
        {stage === "loading" && (
          <Group justify="center" py="md">
            <Loader size="sm" />
            <Text size="sm">{t("Loading formats…")}</Text>
          </Group>
        )}

        {/* Only ever a failure to *list the formats* -- once Export is
            pressed the dialog is gone, and how the run itself went is
            reported by toast (see handleExport). */}
        {stage === "error" && (
          <>
            <Alert color="red" title={t("Could not load export formats")}>
              {error}
            </Alert>
            <Group justify="flex-end">
              <Button variant="subtle" onClick={onClose}>
                {t("Close")}
              </Button>
            </Group>
          </>
        )}

        {stage === "ready" && (
          <>
            <Select
              label={t("Format")}
              data={exporters.map((candidate) => ({
                value: candidate.extension,
                label: `${stripMnemonic(candidate.name)} (.${candidate.extension})`,
              }))}
              value={extension}
              onChange={(next) => setExtension(next ?? extension)}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true }}
            />

            {exporter?.description && (
              <Text size="sm" c="dimmed">
                {exporter.description}
              </Text>
            )}

            {/* Same warning gramps-web shows above its own export button:
                the server filters private records out of the export for a
                user who may not see them, so what comes back is quietly
                smaller than the tree. */}
            {!hasPermissions(PERM_VIEW_PRIVATE) && (
              <Text size="sm" c="orange">
                {t("You do not have permission to view private records, so the export will be incomplete.")}
              </Text>
            )}

            {/* The server's built-in person filters (PEOPLE_FILTERS),
                each from one starting person, as in desktop Gramps'
                export assistant; then the tree's saved People filters. */}
            <Select
              label={t("What to export")}
              data={[
                ...PEOPLE_FILTERS.map((filter) => ({ value: filter.value, label: t(filter.label) })),
                ...(offerPlacesOnly ? [{ value: PLACES_ONLY, label: t("Places only") }] : []),
                ...(savedFilters?.length
                  ? [{
                      group: t("Saved filters"),
                      items: savedFilters.map((filter) => ({ value: SAVED_FILTER_PREFIX + filter.id, label: filter.name })),
                    }]
                  : []),
              ]}
              value={people}
              onChange={(next) => choosePeople(next ?? people)}
              allowDeselect={false}
              comboboxProps={{ withinPortal: true }}
            />
            {placesOnly && (
              <Select
                label={t("Which places")}
                data={[
                  { value: "all", label: t("All places") },
                  { value: "tag", label: t("Places with a tag") },
                  { value: "inside", label: t("A place and everything in it") },
                  ...(placeFilters?.length
                    ? [{
                        group: t("Saved filters"),
                        items: placeFilters.map((filter) => ({ value: SAVED_FILTER_PREFIX + filter.id, label: filter.name })),
                      }]
                    : []),
                ]}
                value={placeKind}
                onChange={(next) => {
                  setPlaceKind(next ?? placeKind);
                  setFilterError("");
                }}
                allowDeselect={false}
                comboboxProps={{ withinPortal: true }}
              />
            )}
            {placesOnly && placeKind === "tag" && (
              <Select
                aria-label={t("Choose a tag")}
                placeholder={t("Choose a tag")}
                nothingFoundMessage={t("No tags found")}
                data={(tags ?? []).map((tag) => ({ value: tag.handle, label: String(tag.name ?? "") }))}
                value={placeTag}
                onChange={setPlaceTag}
                searchable
                allowDeselect={false}
                comboboxProps={{ withinPortal: true }}
              />
            )}
            {placesOnly && placeKind === "inside" && (
              <Group gap="xs" wrap="nowrap">
                <Text size="sm" truncate c={topPlace ? undefined : "dimmed"}>
                  {topPlace?.label ?? t("No place chosen yet")}
                </Text>
                <Button size="compact-sm" variant="light" onClick={() => setPickingPlace(true)}>
                  {topPlace ? t("Change…") : t("Choose…")}
                </Button>
              </Group>
            )}
            {counted && (
              <Text size="xs" c={counted.count ? "dimmed" : "red"}>
                {counted.error ??
                  (counted.count
                    ? `${counted.count === 1 ? t("1 place") : t("{count} places").replace("{count}", counted.count.toLocaleString())}. ${t("The places they're in come along too.")}`
                    : t("No places found"))}
              </Text>
            )}
            <Modal opened={pickingPlace} onClose={() => setPickingPlace(false)} title={t("Choose a place")} zIndex={1000}>
              <RecordPicker
                view={PLACE_VIEW}
                searchField="gramps_id"
                placeholder={PLACE_VIEW.simpleSearch?.placeholder ?? t("Search…")}
                buildExpr={PLACE_VIEW.simpleSearch?.buildExpr}
                renderLabel={(item) => pickerResultLabel(PLACE_VIEW.key, item)}
                onPick={(item) => {
                  setTopPlace({ handle: item.handle, label: pickerResultLabel(PLACE_VIEW.key, item) });
                  setPickingPlace(false);
                }}
                confirmWithButton
              />
            </Modal>
            {placesOnly && (
              <Text size="sm" c="dimmed">
                {t(
                  "Places come with their notes, tags, citations and media records, but not the media files. Best for starting a new tree: importing into a tree that already has some of these places adds them a second time."
                )}
              </Text>
            )}
            {savedFilter?.whereExpr && (
              <Text size="xs" c="dimmed">
                {toggles.reference
                  ? t("The people this filter finds. Records nothing links to are left out; see Options.")
                  : t("The people this filter finds.")}
              </Text>
            )}
            {choiceGone && !filterError && (
              <Text size="sm" c="red">
                {t("What you exported last time isn't available any more. Choose something else.")}
              </Text>
            )}
            {(filterError || savedFilter?.error || placeFilter?.error) && (
              <Text size="sm" c="red">
                {filterError || `${t("This filter can't be used:")} ${savedFilter?.error ?? placeFilter?.error}`}
              </Text>
            )}
            {startsFromPerson && (
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  {t("Starting from")}
                </Text>
                <Group gap="xs" wrap="nowrap">
                  <Text size="sm" truncate c={startPerson && startLabel !== null ? undefined : "dimmed"}>
                    {!startPerson ? t("No one chosen yet") : startLabel === null ? t("Not found") : startLabel ?? "…"}
                  </Text>
                  <Button size="compact-sm" variant="light" onClick={() => setPicking(true)}>
                    {startPerson ? t("Change…") : t("Choose…")}
                  </Button>
                </Group>
                <Text size="xs" c="dimmed">
                  {toggles.reference
                    ? t("Includes this person. Records nothing links to are left out; see Options.")
                    : t("Includes this person.")}
                </Text>
              </Stack>
            )}
            <Modal opened={picking} onClose={() => setPicking(false)} title={t("Choose a person")} zIndex={1000}>
              <RecordPicker
                view={PERSON_VIEW}
                searchField="gramps_id"
                placeholder={PERSON_VIEW.simpleSearch?.placeholder ?? t("Search…")}
                buildExpr={PERSON_VIEW.simpleSearch?.buildExpr}
                renderLabel={(item) => pickerResultLabel(PERSON_VIEW.key, item)}
                onPick={(item) => {
                  rememberPersonLabel(item.handle, pickerResultLabel(PERSON_VIEW.key, item));
                  setStartPerson(item.handle);
                  setPicking(false);
                }}
                confirmWithButton
              />
            </Modal>

            <Anchor component="button" type="button" size="sm" onClick={() => setShowOptions((v) => !v)}>
              {showOptions ? "▾" : "▸"} {t("Options")} ({optionToggles.length + (placesOnly ? 0 : 1)})
            </Anchor>
            <Collapse in={showOptions}>
              <Stack gap="md">
                {!placesOnly && (
                  <Select
                    label={t("Living People")}
                    data={LIVING_MODES.map((mode) => ({ value: mode.value, label: t(mode.label) }))}
                    value={living}
                    onChange={(next) => setLiving(next ?? living)}
                    allowDeselect={false}
                    comboboxProps={{ withinPortal: true }}
                  />
                )}
                {/* Only means anything once living people are restricted:
                    it widens who counts as living (LivingProxyDb), so it
                    would be an inert field under "Include all". */}
                {!placesOnly && living !== DEFAULT_LIVING && (
                  <NumberInput
                    label={t("Years after death")}
                    description={t("Treat someone as living for this long after they died.")}
                    min={0}
                    allowDecimal={false}
                    value={yearsAfterDeath}
                    onChange={(next) => setYearsAfterDeath(Number(next) || 0)}
                  />
                )}
                {optionToggles.map((toggle) => (
                  <Switch
                    key={toggle.key}
                    label={t(toggle.label)}
                    description={toggle.description}
                    checked={optionValue(toggle)}
                    onChange={(event) => setToggle(toggle.key, event.currentTarget.checked)}
                  />
                ))}
              </Stack>
            </Collapse>

            {/* Where the file ends up depends on whether this user may add
                records -- see jobsPoll.ts's deliverJob(). */}
            <Text size="sm" c="dimmed">
              {hasPermissions("AddObject")
                ? t("The finished file appears in Output, where you can download it.")
                : t("The finished file downloads to your computer when it's ready.")}
            </Text>

            {/* The settings may be the last export's, so say what will go out
                before it does, options that are folded away included. */}
            {!choiceGone && (
              <Text size="sm">{summary}</Text>
            )}

            <Group justify="flex-end">
              {changed && (
                <Anchor
                  component="button"
                  type="button"
                  size="sm"
                  mr="auto"
                  onClick={() => applySettings(defaultExportSettings(), exporters)}
                >
                  {t("Reset to defaults")}
                </Anchor>
              )}
              <Button variant="default" onClick={onClose}>
                {t("Cancel")}
              </Button>
              <Button onClick={handleExport} disabled={!exporter || !peopleReady || !placesReady} loading={starting}>
                {t("Export")}
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}
