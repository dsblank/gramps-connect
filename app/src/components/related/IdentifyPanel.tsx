// Beside an image in the full-size view while identifying people in it:
// what's known about the image (when it was made, the occasion), and, once a
// box is drawn, "Who is this?": pick one of the likely people, find someone in
// the tree, or start a new person from the typed name.
// Kept inside the lightbox's own DOM (no portals): the lightbox closes on
// clicks that land outside the photo, and a portaled dropdown would count.
import { Anchor, Box, Button, Divider, Group, Loader, SegmentedControl, Select, Stack, Text, TextInput } from "@mantine/core";
import { Modifier, type GrampsDate } from "@gramps-connect/gramps-date";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { N_, t } from "../../i18n/i18n";
import { useListSearch } from "../../store/listSearch";
import { PERSON_VIEW } from "../../store/views";
import { AgeTypingHelp, DateTypingHelp } from "../DateInput";
import { pickerResultLabel } from "../RefPickerField";
import type { BoxChange, FaceWho, ImageHolder } from "../../store/markFace";
import { displayPlaceTitle, formatDisplayDate, parseDisplayDate } from "../../store/placeIndex";
import { UNKNOWN, useGenderGuess } from "../../store/genderGuess";
import { FEMALE, MALE } from "../../store/familyLinks";
import { parseAge } from "../../store/photoMatch/ageText";
import { dateSpan, type AgeRange, type FaceGender, type OtherFace } from "../../store/photoMatch/match";
import { useLikelyPeople, type ImageSetting } from "../../store/photoMatch/useLikelyPeople";
import { CardButton } from "../CardButton";
import { LocationSelect } from "./LocationSelect";
import { eventLabel, OccasionSelect } from "./OccasionSelect";

/** A face with a box that nobody has named yet, with what was said of it. */
export interface UnnamedFace extends OtherFace {
  id: number;
  rect: number[];
  /** The age as typed. */
  ageText: string;
}

/** "about 1921" as a date. */
const aboutYear = (year: number): GrampsDate => ({ modifier: Modifier.ABOUT, quality: 0, calendar: 0, dateval: [0, 0, year, false], text: "", sortval: 0, newyear: 0 }) as unknown as GrampsDate;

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

export function IdentifyPanel({ naming, boxes, chosen, onChoose, editing, changed, onEdit, onSaveBox, onChangeBox, known = [], exclude, media, marked, ages, ageTexts, onAge, unnamed, reopened, onReopen, onLater, onForget, isOn, onAddTo, onOpenEvent, taken, onTaken, setting, onSetting, savedDate, onSaveDate, onPick, onCancel, saveIcon }: {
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
  /** The same as typed. */
  ageTexts: ReadonlyMap<string, string>;
  onAge: (handle: string, text: string) => void;
  /** Faces to name later, without the one being named now. Must be the same
   * array until they change. */
  unnamed: readonly UnnamedFace[];
  /** The one of them being named now. */
  reopened: UnnamedFace | null;
  onReopen: (id: number) => void;
  onLater: (face: Pick<UnnamedFace, "age" | "ageText" | "gender">) => void;
  /** Drops the reopened one. */
  onForget: () => void;
  /** Whether the image is on an event or place, when that changed since it
   * loaded. */
  isOn: (handle: string) => boolean | undefined;
  onAddTo: (cls: ImageHolder, handle: string) => Promise<void>;
  /** Goes to the event's page; left out where that would lose work. */
  onOpenEvent?: (event: string) => void;
  /** What was typed for when the image was made; null to show its own
   * date. Saved only by its Save button. */
  taken: string | null;
  onTaken: (text: string) => void;
  /** What the image was said to show: an occasion, or a location. */
  setting: ImageSetting;
  onSetting: (setting: ImageSetting) => void;
  /** The image's date when it's changed since it was loaded. */
  savedDate?: GrampsDate | null;
  /** Saves the date to the image. */
  onSaveDate: (date: GrampsDate) => Promise<void>;
  /** `ageText` is the age typed, if it is one; it isn't saved. */
  onPick: (who: FaceWho, ageText: string) => void;
  onCancel: () => void;
  /** Shown on the confirming buttons (the board's tree mark). */
  saveIcon?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [ageText, setAgeText] = useState("");
  const age = parseAge(ageText);
  const [gender, setGender] = useState<FaceGender>("U");
  const takenDate = useMemo(() => (taken === null ? undefined : taken.trim() ? parseDisplayDate(taken.trim()) : null), [taken]);
  const [adding, setAdding] = useState(false);
  const [savingDate, setSavingDate] = useState(false);
  const knownDate = taken === null && savedDate && dateSpan(savedDate) ? savedDate : undefined;
  const { title, likely, agesThen, agesHeading, date, own, ready, ranks, events, names, event, side, location, suggested, belongsTo, ownEvents } = useLikelyPeople({ media, marked, ages, others: unnamed, age, gender, setting, taken: takenDate ?? (takenDate === null ? null : knownDate) });
  const isThere = (handle: string) => isOn(handle) ?? belongsTo.includes(handle);
  // An event says where too: an image on one doesn't go on a place as well,
  // which would be the same thing twice, and wrong once one is corrected.
  const onEvent = [...ownEvents, ...(setting.occasion?.kind === "event" ? [setting.occasion.handle] : [])].some(isThere);
  const holder = event ? { cls: "Event" as const, handle: event.handle } : location ? { cls: "Place" as const, handle: location.handle } : null;
  const shownDate = takenDate === undefined ? knownDate ?? date : takenDate;
  // Offered once the box says something else than the image's record.
  const dateToSave = shownDate && dateSpan(shownDate) && formatDisplayDate(shownDate) !== formatDisplayDate(savedDate === undefined ? own : savedDate) ? shownDate : null;
  const [draft, setDraft] = useState<{ first: string; surname: string } | null>(null);
  const genderGuess = useGenderGuess({
    given: draft?.first ?? "",
    gender: gender === "M" ? MALE : gender === "F" ? FEMALE : UNKNOWN,
    enabled: draft !== null,
    onGuess: (guess) => setGender(guess === MALE ? "M" : guess === FEMALE ? "F" : "U"),
  });
  // Each face starts afresh, or from what was said of it.
  useEffect(() => {
    setQuery("");
    setAgeText(reopened?.ageText ?? "");
    setGender(reopened?.gender ?? "U");
    genderGuess.restart();
    setDraft(null);
  }, [naming, reopened?.id]);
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

  const typedAge = age ? ageText.trim() : "";
  const ageInput = (text: string, onChange: (text: string) => void) => (
    <>
      <TextInput
        size="xs"
        style={{ flex: 1 }}
        label={t("How old are they in the image?")}
        placeholder={t("35, about 40, before 12, between 30 and 45")}
        value={text}
        error={!!text.trim() && !parseAge(text)}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
      <Box mb={4} style={{ display: "inline-flex" }}><AgeTypingHelp /></Box>
    </>
  );
  const describe = (f: UnnamedFace) =>
    [f.gender === "U" ? "" : t(GENDERS.find((g) => g.value === f.gender)!.label), f.ageText && `${t("Age")}: ${f.ageText}`].filter(Boolean).join(", ") || t("Unknown");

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
      description={draft && genderGuess.guessedFrom && t("Guessed from other people named {name}").replace("{name}", genderGuess.guessedFrom)}
      inputWrapperOrder={["label", "input", "description", "error"]}
      onChange={(v) => { if (v) { genderGuess.chosen(); setGender(v as FaceGender); } }}
    />
  );

  return (
    <Stack gap="xs" p="md">
      <Stack gap={2}>
        <Text size="sm" fw={600}>{t("About this image")}</Text>
        {title && <Text size="sm" style={{ overflowWrap: "anywhere" }}>{title}</Text>}
      </Stack>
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
          {suggested !== null && (
            <Group gap="xs">
              <Text size="xs" c="dimmed">{t("The ages suggest about {year}.").replace("{year}", String(suggested))}</Text>
              <Button size="compact-xs" variant="light" onClick={() => onTaken(formatDisplayDate(aboutYear(suggested)))}>{t("Use this date")}</Button>
            </Group>
          )}
          <Stack gap={6}>
            <SegmentedControl
              size="xs"
              fullWidth
              aria-label={t("What to go by")}
              data={[{ value: "occasion", label: t("Occasion") }, { value: "location", label: t("Location") }]}
              value={side}
              onChange={(v) => onSetting({ ...setting, side: v as ImageSetting["side"] })}
            />
            {side === "location" ? (
              <LocationSelect value={location} onChange={(location) => onSetting({ ...setting, side, location })} />
            ) : (
              <OccasionSelect
                events={events}
                names={names}
                value={setting.occasion === undefined ? event && { kind: "event", handle: event.handle, label: eventLabel(event, names) } : setting.occasion}
                onChange={(occasion) => onSetting({ ...setting, side, occasion })}
              />
            )}
            {event && (
              <Text size="xs" c="dimmed">
                {event.place ? `${t("Place")}: ${displayPlaceTitle(event.place, event.date) || event.placeTitle || ""}` : t("This event has no place recorded.")}
                {!event.place && onOpenEvent && <>{" "}<Anchor component="button" type="button" size="xs" onClick={() => onOpenEvent(event.handle)}>{t("Open the event")}</Anchor></>}
              </Text>
            )}
          </Stack>
          {holder?.cls === "Place" && onEvent && !isThere(holder.handle) && <Text size="xs" c="dimmed">{t("This image is on an event, which says where it was.")}</Text>}
          {holder && !isThere(holder.handle) && !(holder.cls === "Place" && onEvent) && (
            <Group>
              <Button
                size="compact-xs"
                variant="light"
                loading={adding}
                rightSection={saveIcon}
                onClick={() => {
                  setAdding(true);
                  void onAddTo(holder.cls, holder.handle).finally(() => setAdding(false));
                }}
              >
                {holder.cls === "Event" ? t("Add the image to this event") : t("Add the image to this place")}
              </Button>
            </Group>
          )}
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
            <Stack gap={4} mt="xs" role="group" aria-label={t("In this image")}>
              <Text size="sm" fw={600}>{t("In this image")}</Text>
              <Text size="xs" c="dimmed">{t("Click a name, or a box in the image, to change it.")}</Text>
              {boxes.some((b) => !ages.has(b.handle) && agesThen.get(b.handle)) && <Text size="xs" c="dimmed" ta="right" px={6}>{agesHeading}</Text>}
              {boxes.map((b) => (
                <Box key={`${b.type}-${b.handle}`} style={{ borderRadius: "var(--mantine-radius-sm)", background: "var(--mantine-color-default-hover)" }}>
                  <CardButton px={6} py={3} w="100%" aria-expanded={b.handle === chosen} onClick={() => onChoose(b.handle === chosen ? null : b.handle)}>
                    <Group gap={6} wrap="nowrap" justify="space-between">
                      <Text size="xs" fw={600} truncate>{b.label}</Text>
                      {!ages.has(b.handle) && agesThen.get(b.handle) && <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>{agesThen.get(b.handle)}</Text>}
                    </Group>
                    {ages.has(b.handle) && b.handle !== chosen && <Text size="xs" c="dimmed" truncate>{t("Age")}: {ageTexts.get(b.handle)}</Text>}
                  </CardButton>
                  {b.handle === chosen && (
                    <Stack gap={6} px={6} py={6} align="flex-start">
                      {b.type === "person" && (
                        <Group gap="xs" align="flex-end" wrap="nowrap" w="100%">
                          {ageInput(ageTexts.get(b.handle) ?? "", (text) => onAge(b.handle, text))}
                        </Group>
                      )}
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
          {!editing && unnamed.length > 0 && (
            <Stack gap={4} mt="xs" role="group" aria-label={t("To name later")}>
              <Text size="sm" fw={600}>{t("To name later")}</Text>
              <Text size="xs" c="dimmed">{t("Kept only until you close the image.")}</Text>
              {unnamed.map((f) => (
                <CardButton key={f.id} px={6} py={3} onClick={() => onReopen(f.id)}>
                  <Text size="xs" fw={600} truncate>{describe(f)}</Text>
                </CardButton>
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
            <Button size="xs" variant="default" onClick={() => {
              // A guess was about the name, not about the face.
              if (genderGuess.guessedFrom) { setGender("U"); genderGuess.restart(); }
              setDraft(null);
            }}>{t("Back")}</Button>
            <Button size="xs" disabled={!draft.first.trim() && !draft.surname.trim()} rightSection={saveIcon} onClick={() => onPick({ first: draft.first.trim(), surname: draft.surname.trim(), gender }, typedAge)}>
              {t("Add")}
            </Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="xs">
          <Text size="sm" fw={600}>{t("Who is this?")}</Text>
          {ranks && (
            <Group gap="xs" align="flex-end" wrap="nowrap">
              {ageInput(ageText, setAgeText)}
              {genderSelect}
            </Group>
          )}
          {likely.length > 0 && (
            <Stack gap={4} role="group" aria-label={t("Likely people")}>
              <Text size="xs" c="dimmed">{t("Likely people")}</Text>
              {likely.map((p) => (
                <CardButton
                  key={p.handle}
                  px={6}
                  py={3}
                  onClick={() => onPick({ handle: p.handle, label: p.name }, typedAge)}
                >
                  <Text size="xs" fw={600} truncate>{p.name}</Text>
                  <Text size="xs" c="dimmed" truncate title={p.reason}>{p.reason}</Text>
                </CardButton>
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
                else onPick({ handle: v, label: data.find((o) => o.value === v)?.label ?? "" }, typedAge);
              }}
            />
            <Button size="xs" variant="light" style={{ flexShrink: 0 }} onClick={() => setDraft(splitName(q))}>{t("New Person")}</Button>
          </Group>
          <Group justify="flex-end" gap="xs">
            {reopened && <Button size="xs" variant="default" onClick={onForget}>{t("Remove the box")}</Button>}
            {ranks && <Button size="xs" variant="default" onClick={() => onLater({ age, ageText: typedAge, gender })}>{t("Name later")}</Button>}
            <Button size="xs" variant="default" onClick={onCancel}>{t("Cancel")}</Button>
          </Group>
        </Stack>
      )}
    </Stack>
  );
}
