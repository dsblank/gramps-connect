import { useEffect, useMemo, useState } from "react";
import { ActionIcon, Alert, Button, Checkbox, Group, NumberInput, ScrollArea, Select, SimpleGrid, Stack, Switch, Table, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { getLocale } from "@gramps-connect/gramps-date";
import { describeDateFormat, describeGrampsFormat } from "./displayFormatLabels";
import { ImportDesktopSettingsDialog } from "./ImportDesktopSettingsDialog";
import { formatGrampsId } from "../store/grampsIds";
import { hasPermissions } from "../auth/auth";
import { dateLocaleCode, formatPlaceWith, samplePlaceHandle, useDisplayFormatVersion } from "../store/placeIndex";
import {
  BUILTIN_NAME_FORMATS,
  DEFAULT_NAME_FORMAT,
  chooseGrampsFormat,
  grampsFormatFor,
  sharedFormatFor,
  GRAMPS_DEFAULT_ID_TEMPLATES,
  ID_TYPES,
  isValidIdTemplate,
  DEFAULT_DATE_ABOUT_RANGE,
  isValidAboutRange,
  type IdType,
  type DisplaySettings,
  type CustomNameFormat,
  type PlaceFormatDef,
  fetchCustomNameFormats,
  loadDisplaySettings,
  saveDisplaySettings,
} from "../store/displaySettings";
import { SURNAME_GUESSING, type SurnameGuessing } from "../store/surnameGuessing";
import { DEFAULT_LIVING, isValidLiving, LIVING_KEYS, LIVING_RANGES, type LivingSettings } from "../store/lifeEstimate/limits";
import { CitationTemplateSettings } from "./CitationTemplateSettings";
import { t, N_ } from "../i18n/i18n";


const ID_TYPE_LABELS: Record<IdType, string> = {
  person: N_("People"),
  family: N_("Families"),
  event: N_("Events"),
  place: N_("Places"),
  source: N_("Sources"),
  citation: N_("Citations"),
  repository: N_("Repositories"),
  media: N_("Media"),
  note: N_("Notes"),
};

const STREET_OPTIONS = [
  { value: "0", label: N_("None") },
  { value: "1", label: N_("Number Street") },
  { value: "2", label: N_("Street Number") },
];

/** Named as in Gramps' own Preferences. */
const LIVING_FIELDS: Record<keyof LivingSettings, { label: string; description?: string }> = {
  maxAge: {
    label: N_("Living age limit"),
    description: N_("Someone with no death recorded counts as living until this many years after their birth, as in Gramps' own preferences. Used by the Home page's anniversaries."),
  },
  maxSiblingGap: { label: N_("Maximum sibling age difference") },
  minGeneration: { label: N_("Minimum years between generations") },
  avgGeneration: { label: N_("Average years between generations"), description: N_("Only used by Gramplets that ask for it.") },
};

/** The tree's settings, one Preferences tab each. */
export type TreeSection = "dates" | "names" | "places" | "citations" | "living" | "ids";
export const TREE_SECTIONS: { value: TreeSection; label: string }[] = [
  { value: "dates", label: N_("Dates") },
  { value: "names", label: N_("Names") },
  { value: "places", label: N_("Places") },
  { value: "citations", label: N_("Citations") },
  { value: "living", label: N_("Living People") },
  { value: "ids", label: N_("New records") },
];

/** Which sections of `a` differ from `b`, in tab order. */
function sectionsDiffering(a: DisplaySettings, b: DisplaySettings): TreeSection[] {
  const differs = (x: unknown, y: unknown) => JSON.stringify(x) !== JSON.stringify(y);
  const out: TreeSection[] = [];
  if (differs(a.date, b.date)) out.push("dates");
  if (differs(a.name, b.name)) out.push("names");
  if (differs(a.place, b.place)) out.push("places");
  if (differs(a.citation, b.citation)) out.push("citations");
  if (differs(a.living, b.living)) out.push("living");
  if (differs(a.ids, b.ids)) out.push("ids");
  return out;
}

/** Per-tree display settings editor -- the subtabs of PreferencesDialog.tsx's
 * tree tab (one `section` at a time), open to every user. Only EditTree
 * (Owner/Admin) can change them, which PUT /api/trees/-/config requires;
 * everyone else sees the same controls read-only. It stays mounted while
 * the tabs change, so edits on several tabs are kept until Save, which
 * writes them all in one PUT (see displaySettings.ts). `onDirty` says
 * which sections have unsaved edits, to mark their tabs; `onImported`,
 * after an Import from Gramps desktop, which ones it changed (still
 * unsaved), so the dialog can show the first. */
export function DisplaySettingsPanel({
  active,
  section,
  onDirty,
  onImported,
}: {
  active: boolean;
  /** "import": Import from Gramps desktop. null: nothing shown (the
   * dialog's General tab), but unsaved edits are kept. */
  section: TreeSection | "import" | null;
  onDirty?: (sections: TreeSection[]) => void;
  onImported?: (changed: TreeSection[]) => void;
}) {
  const [saved, setSaved] = useState<DisplaySettings | null>(null);
  const [draft, setDraft] = useState<DisplaySettings | null>(null);
  const [customNameFormats, setCustomNameFormats] = useState<CustomNameFormat[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [importOpened, setImportOpened] = useState(false);
  const canEdit = hasPermissions("EditTree");
  // Re-renders as the Places cache loads, for the live examples below.
  useDisplayFormatVersion();

  useEffect(() => {
    if (!active) return;
    setLoadError(null);
    loadDisplaySettings()
      .then((settings) => {
        setSaved(settings);
        setDraft(settings);
      })
      .catch((err: any) => setLoadError(err.message ?? String(err)));
    // Custom formats are optional -- a failure just leaves the built-ins.
    fetchCustomNameFormats()
      .then(setCustomNameFormats)
      .catch(() => setCustomNameFormats([]));
  }, [active]);

  // Which sections differ from what's saved, for their tabs.
  const dirtySections = useMemo(
    () => (draft && saved ? sectionsDiffering(draft, saved) : []),
    [draft, saved],
  );
  const dirtyKey = dirtySections.join(",");
  useEffect(() => onDirty?.(dirtySections), [dirtyKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOptions = useMemo(
    () => [
      ...BUILTIN_NAME_FORMATS.map((opt) => ({
        value: String(opt.number),
        label: `${t(opt.name)}  (${opt.format || DEFAULT_NAME_FORMAT})`,
        format: opt.format,
        disabled: false,
      })),
      // The tree's own formats, shown as written in desktop's editor. One
      // that can't be converted to %-codes (translated keywords, ...) is
      // listed but not selectable -- the server would reject it.
      ...customNameFormats.map((opt) => ({
        value: String(opt.number),
        label: `${opt.name}  (${opt.original})${opt.usable ? "" : ` — ${t("not supported")}`}`,
        format: opt.format,
        disabled: !opt.usable,
      })),
    ],
    [customNameFormats],
  );

  // Recomputed each render: cheap next to the table, and it picks up the
  // Places cache as soon as it loads.
  const sampleHandle = samplePlaceHandle();

  if (loadError) return section === null ? null : <Alert color="red">{loadError}</Alert>;
  if (!draft || !saved) return null;

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  // The picker lists the interface language's own formats (as desktop's
  // Preferences does); see chooseGrampsFormat for how a pick is stored.
  const localeCode = dateLocaleCode();
  const dateIndex = grampsFormatFor(draft, localeCode);
  // Save would silently drop an invalid template (normalizeDisplaySettings).
  const idsValid = ID_TYPES.every((type) => draft.ids[type] === "" || isValidIdTemplate(draft.ids[type]));
  const livingValid = LIVING_KEYS.every((key) => isValidLiving(key, draft.living[key]));
  // A stored format string that matches no listed option (e.g. a custom
  // format since deleted from the tree) still shows, as its own entry.
  const selectedName = nameOptions.find((opt) => !opt.disabled && opt.format === draft.name.format);
  const nameSelectData = selectedName
    ? nameOptions
    : [...nameOptions, { value: "stored", label: `${t("Custom")}  (${draft.name.format})`, format: draft.name.format, disabled: false }];

  function update(fn: (d: DisplaySettings) => DisplaySettings) {
    setDraft((d) => (d ? fn(d) : d));
  }

  function updatePlaceFormat(index: number, patch: Partial<PlaceFormatDef>) {
    update((d) => ({
      ...d,
      place: { ...d.place, formats: d.place.formats.map((f, i) => (i === index ? { ...f, ...patch } : f)) },
    }));
  }

  function addPlaceFormat() {
    update((d) => ({
      ...d,
      place: {
        ...d.place,
        formats: [...d.place.formats, { name: t("New"), levels: ":", language: "", street: 0, reverse: false }],
      },
    }));
  }

  function removePlaceFormat(index: number) {
    update((d) => {
      const formats = d.place.formats.filter((_, i) => i !== index);
      // Keep the same format selected if it survives; otherwise fall back to Full.
      const active = d.place.active === index ? 0 : d.place.active > index ? d.place.active - 1 : d.place.active;
      return { ...d, place: { ...d.place, formats, active } };
    });
  }

  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    try {
      await saveDisplaySettings(draft);
      setSaved(draft);
      notifications.show({ color: "green", message: t("Display settings saved.") });
    } catch (err: any) {
      notifications.show({ color: "red", message: err.message ?? String(err) });
    } finally {
      setSaving(false);
    }
  }

  // Fills the height its parent gives it: the settings scroll, and the
  // Save bar stays in view below them.
  return (
    <Stack gap="sm" style={{ flex: 1, minHeight: 0 }}>
      <ScrollArea type="auto" offsetScrollbars style={{ flex: 1, minHeight: 0 }}>
      <Stack gap="md">
      {section === "import" && canEdit && (
        <Stack gap="xs" align="flex-start">
          <Text size="sm">
            {t("Copy your display preferences from Gramps on your computer (date, name, place and citation formats, Gramps IDs, the living age limit) into this tree. You pick which ones to bring in, then check the marked tabs and press Save.")}
          </Text>
          <Button variant="default" onClick={() => setImportOpened(true)}>
            {t("Import from Gramps desktop…")}
          </Button>
        </Stack>
      )}
      {section !== null && section !== "import" && !canEdit && (
        <Text size="sm" c="dimmed">
          {t("Only the tree's owner can change these settings.")}
        </Text>
      )}
      <ImportDesktopSettingsDialog
        opened={importOpened}
        onClose={() => setImportOpened(false)}
        current={draft}
        customNameFormats={customNameFormats}
        onApply={(next) => {
          const changed = draft ? sectionsDiffering(next, draft) : [];
          setDraft(next);
          onImported?.(changed);
          notifications.show({
            message: changed.length
              ? t("Imported. Check the marked tabs, then press Save to keep them.")
              : t("Imported. Nothing was different from this tree's settings."),
          });
        }}
      />

      {section === "dates" && (
        <>
          <Select
            label={t("Date format")}
            disabled={!canEdit}
            allowDeselect={false}
            value={String(dateIndex)}
            onChange={(value) => value != null && update((d) => chooseGrampsFormat(d, localeCode, Number(value)))}
            data={getLocale(localeCode).formatNames.map((_, index) => ({
              value: String(index),
              label: describeGrampsFormat(localeCode, index),
            }))}
            description={
              sharedFormatFor(localeCode, dateIndex) === undefined
                ? `${t("This format only exists in this language, so only people using Gramps Connect in it see it. Everyone else gets:")} ${describeDateFormat(draft.date.format)}`
                : undefined
            }
          />
          <NumberInput
            size="xs"
            w={220}
            mt="sm"
            label={t('"About" dates reach')}
            description={t('How many years either side an "about" or estimated date reaches, as in Gramps\' own preferences. Used by the Places tree\'s date control: a name dated "about 1850" counts for 1800–1900 at the default 50.')}
            disabled={!canEdit}
            min={0}
            max={200}
            allowDecimal={false}
            suffix={t(" years")}
            value={draft.date.aboutRange}
            error={isValidAboutRange(draft.date.aboutRange) ? undefined : t("A whole number from 0 to 200")}
            onChange={(value) => update((d) => ({ ...d, date: { ...d.date, aboutRange: typeof value === "number" ? value : DEFAULT_DATE_ABOUT_RANGE } }))}
          />
        </>
      )}

      {section === "names" && (
        <>
          <Select
            label={t("Name format")}
            disabled={!canEdit}
            allowDeselect={false}
            value={selectedName?.value ?? "stored"}
            onChange={(value) => {
              const opt = nameSelectData.find((o) => o.value === value);
              if (opt) update((d) => ({ ...d, name: { ...d.name, format: opt.format } }));
            }}
            data={nameSelectData.map(({ value, label, disabled }) => ({ value, label, disabled }))}
          />
          <Select
            label={t("Surname guessing")}
            description={t("The surname a new child starts with, or a new parent added to a child. You can change it before saving.")}
            disabled={!canEdit}
            allowDeselect={false}
            value={draft.name.surnames}
            onChange={(value) => value && update((d) => ({ ...d, name: { ...d.name, surnames: value as SurnameGuessing } }))}
            data={SURNAME_GUESSING.map(({ value, label }) => ({ value, label: t(label) }))}
          />
        </>
      )}

      {section === "places" && (
        <>
          <Switch
            label={t("Enable automatic place title generation")}
            description={t("This changes how titles are shown, not the titles saved on each place. Searching by county uses the saved ones. To update them, select two or more places in the Places list, then choose Titles at the top right.")}
            disabled={!canEdit}
            checked={draft.place.auto}
            onChange={(e) => {
              const auto = e.currentTarget.checked;
              update((d) => ({ ...d, place: { ...d.place, auto } }));
            }}
          />
          <Select
            label={t("Place format")}
            disabled={!canEdit || !draft.place.auto}
            allowDeselect={false}
            value={String(draft.place.active)}
            onChange={(value) => value != null && update((d) => ({ ...d, place: { ...d.place, active: Number(value) } }))}
            data={draft.place.formats.map((f, i) => ({ value: String(i), label: f.name || t("(unnamed)") }))}
          />
          <Table withTableBorder verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("Name")}</Table.Th>
                <Table.Th>{t("Levels")}</Table.Th>
                <Table.Th>{t("Language")}</Table.Th>
                <Table.Th>{t("Street format")}</Table.Th>
                <Table.Th>{t("Reverse")}</Table.Th>
                <Table.Th>{t("Example")}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {draft.place.formats.map((fmt, i) => {
                // Format 0 is desktop's fixed "Full" -- not editable there either.
                const locked = i === 0 || !canEdit;
                return (
                  <Table.Tr key={i}>
                    <Table.Td>
                      <TextInput size="xs" value={fmt.name} disabled={locked} onChange={(e) => updatePlaceFormat(i, { name: e.currentTarget.value })} />
                    </Table.Td>
                    <Table.Td>
                      <TextInput size="xs" value={fmt.levels} disabled={locked} onChange={(e) => updatePlaceFormat(i, { levels: e.currentTarget.value })} />
                    </Table.Td>
                    <Table.Td>
                      <TextInput size="xs" w={70} value={fmt.language} disabled={locked} onChange={(e) => updatePlaceFormat(i, { language: e.currentTarget.value })} />
                    </Table.Td>
                    <Table.Td>
                      <Select
                        size="xs"
                        allowDeselect={false}
                        disabled={locked}
                        value={String(fmt.street)}
                        onChange={(value) => value != null && updatePlaceFormat(i, { street: Number(value) as 0 | 1 | 2 })}
                        data={STREET_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))}
                      />
                    </Table.Td>
                    <Table.Td>
                      <Checkbox checked={fmt.reverse} disabled={locked} onChange={(e) => updatePlaceFormat(i, { reverse: e.currentTarget.checked })} />
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {sampleHandle ? formatPlaceWith(sampleHandle, fmt) ?? "…" : "…"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {!locked && (
                        <ActionIcon variant="subtle" color="red" onClick={() => removePlaceFormat(i)} aria-label={t("Remove")}>
                          ✕
                        </ActionIcon>
                      )}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
          <Text size="xs" c="dimmed">
            {t('Levels selects which parts of the place hierarchy to show, counting from the place itself (0) upward: ":" is all, "0:2" the first two, "-1" the last. A "p" prefix counts from the populated place (city, town, village…), e.g. "p:".')}
          </Text>
          {canEdit && (
            <Group>
              <Button variant="default" size="xs" onClick={addPlaceFormat}>
                {t("Add place format")}
              </Button>
            </Group>
          )}
        </>
      )}

      {section === "citations" && (
        <>
          <CitationTemplateSettings
            citation={draft.citation}
            canEdit={canEdit}
            onChange={(citation) => update((d) => ({ ...d, citation }))}
          />
        </>
      )}

      {section === "living" && (
        <>
          <Text size="xs" c="dimmed">
            {t("Estimated birth and death dates, and what the app suggests about people in images, go by these too. After changing them, run Tools > Estimate Birth and Death Dates again if this tree has estimates.")}
          </Text>
          {LIVING_KEYS.map((key) => {
            const [min, max] = LIVING_RANGES[key];
            const { label, description } = LIVING_FIELDS[key];
            return (
              <NumberInput
                key={key}
                size="xs"
                w={260}
                label={t(label)}
                description={description && t(description)}
                disabled={!canEdit}
                min={min}
                max={max}
                allowDecimal={false}
                value={draft.living[key]}
                error={isValidLiving(key, draft.living[key]) ? undefined : t("A whole number from {min} to {max}").replace("{min}", String(min)).replace("{max}", String(max))}
                onChange={(value) => update((d) => ({ ...d, living: { ...d.living, [key]: typeof value === "number" ? value : DEFAULT_LIVING[key] } }))}
              />
            );
          })}
        </>
      )}

      {section === "ids" && (
        <>
          <Text size="xs" c="dimmed">
            {t('The Gramps ID given to each new record, like Gramps\' own "I%04d" (I0001, I0002, ...). Gramps Connect picks the next unused number. Leave a type empty to let the server number it the standard Gramps way (I0001, F0001, ...). Imported files keep their own IDs.')}
          </Text>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="xs" verticalSpacing="xs">
            {ID_TYPES.map((type) => {
              const value = draft.ids[type];
              const valid = value === "" || isValidIdTemplate(value);
              return (
                <TextInput
                  key={type}
                  size="xs"
                  label={t(ID_TYPE_LABELS[type])}
                  placeholder={t("Server default")}
                  disabled={!canEdit}
                  value={value}
                  error={valid ? undefined : t('Needs one number field, e.g. "I%04d"')}
                  description={value && valid ? `${t("e.g.")} ${formatGrampsId(value, 42)}` : undefined}
                  onChange={(e) => {
                    const next = e.currentTarget.value.trim();
                    update((d) => ({ ...d, ids: { ...d.ids, [type]: next } }));
                  }}
                />
              );
            })}
          </SimpleGrid>
          {canEdit && (
            <Group>
              <Button variant="default" size="xs" onClick={() => update((d) => ({ ...d, ids: { ...GRAMPS_DEFAULT_ID_TEMPLATES } }))}>
                {t("Use Gramps' default IDs")}
              </Button>
            </Group>
          )}
        </>
      )}

      </Stack>
      </ScrollArea>
      {canEdit && section !== null && section !== "import" && (
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            {dirtySections.length > 0 &&
              `${t("Unsaved changes:")} ${TREE_SECTIONS.filter((x) => dirtySections.includes(x.value)).map((x) => t(x.label)).join(", ")}`}
          </Text>
          <Group gap="xs">
            <Button variant="default" disabled={!dirty || saving} onClick={() => setDraft(saved)}>
              {t("Revert")}
            </Button>
            <Button disabled={!dirty || !idsValid || !livingValid} loading={saving} onClick={handleSave}>
              {t("Save")}
            </Button>
          </Group>
        </Group>
      )}
    </Stack>
  );
}
