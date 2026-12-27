// Beside an image in the full-size view while identifying people in it:
// what's known about the image (when it was made, the occasion), and, once a
// box is drawn, "Who is this?": pick one of the likely people, find someone in
// the tree, or start a new person from the typed name.
// Kept inside the lightbox's own DOM (no portals): the lightbox closes on
// clicks that land outside the photo, and a portaled dropdown would count.
import { Box, Button, Divider, Group, Loader, Select, Stack, Text, TextInput, UnstyledButton } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { N_, t } from "../../i18n/i18n";
import { useListSearch } from "../../store/listSearch";
import { PERSON_VIEW } from "../../store/views";
import { AgeTypingHelp, DateTypingHelp } from "../DateInput";
import { pickerResultLabel } from "../RefPickerField";
import type { BoxChange, FaceWho } from "../../store/markFace";
import { formatDisplayDate, parseDisplayDate } from "../../store/placeIndex";
import { parseAge } from "../../store/photoMatch/ageText";
import { dateSpan, type AgeRange, type FaceGender } from "../../store/photoMatch/match";
import { useLikelyPeople, type Occasion } from "../../store/photoMatch/useLikelyPeople";
import { eventLabel, OccasionSelect } from "./OccasionSelect";

const NEW_PERSON = "__new_person__";
const GENDERS: { value: FaceGender; label: string }[] = [
  { value: "U", label: N_("Unknown") },
  { value: "F", label: N_("Female") },
  { value: "M", label: N_("Male") },
];

/** Splits "Anna Mae Miller" into first "Anna Mae", surname "Miller"; the
 * fields stay editable, so a wrong guess is easy to fix. */
function splitName(name: string): { first: string; surname: string } {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { first: words[0] ?? "", surname: "" };
  return { first: words.slice(0, -1).join(" "), surname: words[words.length - 1] };
}

export function IdentifyPanel({ naming, boxes, chosen, onChoose, editing, changed, onEdit, onSaveBox, onChangeBox, known = [], exclude, media, marked, ages, taken, onTaken, occasion, onOccasion, savedDate, onSaveDate, onPick, onCancel, saveIcon }: {
  /** A box is drawn: ask who it is. */
  naming: boolean;
  /** Who's in the image already, with a box. */
  boxes: { type: string; handle: string; label: string }[];
  /** The one clicked, by handle, here or in the image. */
  chosen: string | null;
  onChoose: (handle: string | null) => void;
  /** The chosen one's box is being moved or resized in the image. */
  editing: boolean;
  /** ... and isn't where it was. */
  changed: boolean;
  onEdit: (on: boolean) => void;
  onSaveBox: () => void;
  onChangeBox: (change: Exclude<BoxChange, object>) => void;
  /** People to offer first (e.g. the ones pinned on the Evidence Board). */
  known?: { value: string; label: string }[];
  /** Already marked in this photo. */
  exclude: Set<string>;
  /** The photo, for suggesting who else could be in it. */
  media: string;
  /** People already marked in it, by handle. */
  marked: string[];
  /** Ages typed for them earlier. */
  ages: ReadonlyMap<string, AgeRange>;
  /** What was typed for when the image was made; null to show its own
   * date. Saved only by its Save button. */
  taken: string | null;
  onTaken: (text: string) => void;
  /** What the image was said to show; undefined to go by the event it
   * belongs to. Not saved. */
  occasion: Occasion | null | undefined;
  onOccasion: (occasion: Occasion | null) => void;
  /** The image's date when it's changed since it was loaded. */
  savedDate?: GrampsDate | null;
  /** Saves the date to the image. */
  onSaveDate: (date: GrampsDate) => Promise<void>;
  /** `age` is the one typed, if any; it isn't saved. */
  onPick: (who: FaceWho, age: AgeRange | null) => void;
  onCancel: () => void;
  /** Shown on the confirming buttons (the board's tree mark). */
  saveIcon?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [ageText, setAgeText] = useState("");
  const age = parseAge(ageText);
  const [gender, setGender] = useState<FaceGender>("U");
  const takenDate = useMemo(() => (taken === null ? undefined : taken.trim() ? parseDisplayDate(taken.trim()) : null), [taken]);
  const [savingDate, setSavingDate] = useState(false);
  const knownDate = taken === null && savedDate && dateSpan(savedDate) ? savedDate : undefined;
  const { likely, date, own, ready, ranks, events, names, event } = useLikelyPeople({ media, marked, ages, age, gender, occasion, taken: takenDate ?? (takenDate === null ? null : knownDate) });
  const shownDate = takenDate === undefined ? knownDate ?? date : takenDate;
  // Offered once the box says something else than the image's record.
  const dateToSave = shownDate && dateSpan(shownDate) && formatDisplayDate(shownDate) !== formatDisplayDate(savedDate === undefined ? own : savedDate) ? shownDate : null;
  const [draft, setDraft] = useState<{ first: string; surname: string } | null>(null);
  // Each face starts afresh.
  useEffect(() => {
    setQuery("");
    setAgeText("");
    setGender("U");
    setDraft(null);
  }, [naming]);
  // The People list's own search, as in every other picker.
  const { items, loading } = useListSearch(PERSON_VIEW, query);
  const found = items.map((item) => ({ value: item.handle, label: pickerResultLabel("person", item) }));

  const q = query.trim();
  const lower = q.toLowerCase();
  const seen = new Set(exclude);
  const data: { value: string; label: string }[] = [];
  for (const o of [...known.filter((k) => !q || k.label.toLowerCase().includes(lower)), ...found]) {
    if (seen.has(o.value)) continue;
    seen.add(o.value);
    data.push(o);
  }
  if (q.length >= 2) data.push({ value: NEW_PERSON, label: `${t("New Person")}: ${q}` });

  // In both forms: what was chosen for the face carries over to a new person.
  const genderSelect = (
    <Select
      size="xs"
      w={draft ? undefined : 95}
      label={t("Gender")}
      data={GENDERS.map((g) => ({ ...g, label: t(g.label) }))}
      value={gender}
      allowDeselect={false}
      comboboxProps={{ withinPortal: false }}
      onChange={(v) => v && setGender(v as FaceGender)}
    />
  );

  return (
    <Stack gap="xs" p="md">
      <Text size="sm" fw={600}>{t("About this image")}</Text>
      {ready ? (
        <>
          <Group gap="xs" align="flex-end" wrap="nowrap">
            <TextInput
              size="xs"
              style={{ flex: 1 }}
              label={t("When was the image made?")}
              placeholder={t("about Jan 1983, before 1960, 1745/6…")}
              value={taken ?? formatDisplayDate(shownDate)}
              error={!!takenDate && !dateSpan(takenDate)}
              onChange={(e) => onTaken(e.currentTarget.value)}
            />
            {dateToSave && (
              <Button
                size="xs"
                variant="light"
                loading={savingDate}
                rightSection={saveIcon}
                onClick={() => {
                  setSavingDate(true);
                  void onSaveDate(dateToSave).finally(() => setSavingDate(false));
                }}
              >
                {t("Save")}
              </Button>
            )}
            <Box mb={4} style={{ display: "inline-flex" }}><DateTypingHelp plain /></Box>
          </Group>
          <OccasionSelect
            events={events}
            names={names}
            value={occasion === undefined ? event && { kind: "event", handle: event.handle, label: eventLabel(event, names) } : occasion}
            onChange={onOccasion}
          />
        </>
      ) : <Loader size="xs" />}
      <Divider my={4} />
      {!naming ? (
        <>
          <Text size="sm" c="dimmed">
            {editing
              ? t("Drag a box around their face. Drag the box to move it, or its corners to resize it.")
              : t("Drag a box around someone's face. Esc to stop.")}
          </Text>
          {editing && (
            <Box mt="xs">
              <Text size="sm" fw={600} truncate>{boxes.find((b) => b.handle === chosen)?.label}</Text>
              <Group gap="xs" mt={6}>
                <Button size="compact-sm" rightSection={saveIcon} disabled={!changed} onClick={onSaveBox}>{t("Save")}</Button>
                <Button size="compact-sm" variant="default" onClick={() => onEdit(false)}>{t("Cancel")}</Button>
              </Group>
            </Box>
          )}
          {!editing && boxes.length > 0 && (
            <Stack gap={2} mt="xs" role="group" aria-label={t("In this image")}>
              <Text size="sm" fw={600}>{t("In this image")}</Text>
              <Text size="xs" c="dimmed">{t("Click a name, or a box in the image, to change it.")}</Text>
              {boxes.map((b) => (
                <Box key={`${b.type}-${b.handle}`} px={6} py={3} style={{ borderRadius: "var(--mantine-radius-sm)", background: "var(--mantine-color-default-hover)" }}>
                  <UnstyledButton w="100%" aria-expanded={b.handle === chosen} onClick={() => onChoose(b.handle === chosen ? null : b.handle)}>
                    <Text size="xs" fw={600} truncate>{b.label}</Text>
                  </UnstyledButton>
                  {b.handle === chosen && (
                    <Stack gap={6} my={6} align="flex-start">
                      <Button size="compact-xs" variant="light" onClick={() => onEdit(true)}>{t("Change the box")}</Button>
                      <Group gap="xs" wrap="nowrap">
                        <Button size="compact-xs" variant="light" rightSection={saveIcon} style={{ flexShrink: 0 }} onClick={() => onChangeBox("clear")}>{t("Remove the box")}</Button>
                        <Text size="xs" c="dimmed">{t("The image stays on their page.")}</Text>
                      </Group>
                      <Group gap="xs" wrap="nowrap">
                        <Button size="compact-xs" variant="light" rightSection={saveIcon} style={{ flexShrink: 0 }} onClick={() => onChangeBox("detach")}>{t("Not in this image")}</Button>
                        <Text size="xs" c="dimmed">{t("Takes it off their page too.")}</Text>
                      </Group>
                    </Stack>
                  )}
                </Box>
              ))}
            </Stack>
          )}
        </>
      ) : draft ? (
        <Stack gap="xs">
          <Text size="sm" fw={600}>{t("New Person")}</Text>
          <TextInput size="xs" label={t("First name")} value={draft.first} onChange={(e) => setDraft({ ...draft, first: e.currentTarget.value })} data-autofocus />
          <TextInput size="xs" label={t("Surname")} value={draft.surname} onChange={(e) => setDraft({ ...draft, surname: e.currentTarget.value })} />
          {genderSelect}
          <Group justify="flex-end" gap="xs">
            <Button size="xs" variant="default" onClick={() => setDraft(null)}>{t("Back")}</Button>
            <Button size="xs" disabled={!draft.first.trim() && !draft.surname.trim()} rightSection={saveIcon} onClick={() => onPick({ first: draft.first.trim(), surname: draft.surname.trim(), gender }, age)}>
              {t("Add")}
            </Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="xs">
          <Text size="sm" fw={600}>{t("Who is this?")}</Text>
          {ranks && (
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                label={t("How old are they in the image?")}
                placeholder={t("35, about 40, before 12, between 30 and 45")}
                value={ageText}
                error={!!ageText.trim() && !age}
                onChange={(e) => setAgeText(e.currentTarget.value)}
              />
              <Box mb={4} style={{ display: "inline-flex" }}><AgeTypingHelp /></Box>
              {genderSelect}
            </Group>
          )}
          {likely.length > 0 && (
            <Stack gap={2} role="group" aria-label={t("Likely people")}>
              <Text size="xs" c="dimmed">{t("Likely people")}</Text>
              {likely.map((p) => (
                <UnstyledButton
                  key={p.handle}
                  px={6}
                  py={3}
                  style={{ borderRadius: "var(--mantine-radius-sm)", background: "var(--mantine-color-default-hover)" }}
                  onClick={() => onPick({ handle: p.handle, label: p.name }, age)}
                >
                  <Text size="xs" fw={600} truncate>{p.name}</Text>
                  <Text size="xs" c="dimmed" truncate title={p.reason}>{p.reason}</Text>
                </UnstyledButton>
              ))}
            </Stack>
          )}
          <Group gap="xs" wrap="nowrap">
            <Select
              size="xs"
              style={{ flex: 1 }}
              autoFocus
              placeholder={t("Type a name")}
              searchable
              value={null}
              data={data}
              searchValue={query}
              onSearchChange={setQuery}
              filter={({ options }) => options}
              comboboxProps={{ withinPortal: false }}
              // Nothing before typing: it would cover what's below.
              nothingFoundMessage={!q ? undefined : q.length < 2 ? t("Type at least two letters") : loading ? t("Searching…") : t("No one found")}
              rightSection={loading ? <Loader size="xs" /> : undefined}
              onChange={(v) => {
                if (!v) return;
                if (v === NEW_PERSON) setDraft(splitName(q));
                else onPick({ handle: v, label: data.find((o) => o.value === v)?.label ?? "" }, age);
              }}
            />
            <Button size="xs" variant="light" style={{ flexShrink: 0 }} onClick={() => setDraft(splitName(q))}>{t("New Person")}</Button>
          </Group>
          <Group justify="flex-end">
            <Button size="xs" variant="default" onClick={onCancel}>{t("Cancel")}</Button>
          </Group>
        </Stack>
      )}
    </Stack>
  );
}
