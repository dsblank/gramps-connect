// "Got a lead?": the Evidence Board's guide from one document or photo to
// records that cite it (store/board/lead.ts has the logic and what each
// step stages). It lives in the sidebar, a step at a time; every answer
// becomes loose ends and cards on the board at once, so stopping halfway
// loses nothing and the rest can be done by hand.
import { FEMALE, MALE } from "../../store/familyLinks";
import { UNKNOWN, useGenderGuess } from "../../store/genderGuess";
import { Autocomplete, Badge, Box, Button, UnstyledButton, Chip, FileButton, Group, Loader, Paper, Select, Stack, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useEffect, useState } from "react";
import { lowerFirst, t, N_ } from "../../i18n/i18n";
import { ATTACH_TARGETS, attachDefaults, closeFamilyOf, closeFamilyToLoad, DOC_KINDS, type AttachTarget, eventsToLoad, existingEvent, familyToLoad, KIND_OCCASION, OCCASIONS, PART_ROLES, relationChoices, relativesOf, type RelationChoice } from "../../store/board/lead";
import { loadRecords, type GrampsClass, type Records } from "../../store/board/records";
import { titleOf } from "../../store/board/view";
import { parseDisplayDate, formatDisplayDate } from "../../store/placeIndex";
import { MEDIA_VIEW, PERSON_VIEW, REPOSITORY_VIEW, SOURCE_VIEW } from "../../store/views";
import { getVisits } from "../../store/visitedHistory";
import { useListSearch } from "../../store/listSearch";
import { RecordPicker } from "../RecordPicker";
import { formatChoices, leadFormat, treeFormatName, type DetailField, type DetailValue } from "../../store/board/citationDetails";
import { applyChanges, ChangeBuilder } from "../../store/board/changes";
import { boardCitationText } from "../../store/board/citationText";
import { addLeadCitation, addLeadSource } from "../../store/board/lead";
import type { TemplateRun } from "../../store/citationTemplateSyntax";
import { CitationLinesView } from "../related/CitationLines";
import { useDisplaySettings } from "../../store/displaySettings";
import { STORAGE_KEYS } from "../../store/storageKeys";
import { getTreeId } from "../../auth/auth";
import { normalizeFolder } from "../../store/mediaFolderPath";
import { getViewStore } from "../../store/registry";
import { knownMediaFolders } from "../MoveToFolder";
import { pickerResultLabel } from "../RefPickerField";
import { EventPlacePicker } from "./BoardPanels";
import { TreeMark } from "./TreeMark";

export type LeadStep = "file" | "what" | "where" | "who" | "occasion" | "roles" | "done";
const STEPS: LeadStep[] = ["file", "what", "where", "who", "occasion", "roles"];
/** Each step's question, for the progress bar and for "Your answer". */
const STEP_QUESTIONS: Record<LeadStep, string> = {
  file: N_("Start with the evidence itself."),
  what: N_("What is it?"),
  where: N_("Where did you get it?"),
  who: N_("Who is in it, or named in it?"),
  occasion: N_("What's the occasion?"),
  roles: N_("What part did the others play?"),
  done: N_("That's this document done."),
};
/** How each place the file can go is said in the guide. */
const ATTACH_LABELS: Record<AttachTarget, string> = {
  source: N_("The source"),
  citation: N_("This citation"),
  event: N_("The occasion"),
  people: N_("The people in it"),
};

/** Where the guide is, and what it has made so far. */
export interface LeadState {
  step: LeadStep;
  media: string | null;
  title: string;
  /** What the document is (DOC_KINDS), when one was picked. */
  kind: string | null;
  source: string | null;
  citation: string | null;
  /** Everyone in the document, in the order added. */
  people: string[];
  /** Those created by the guide (they get "How are they related?"). */
  newPeople: string[];
  /** person -> how they were tied in ("Not sure yet" too). */
  rels: Record<string, string>;
  event: string | null;
  eventPeople: string[];
  /** person -> PART_ROLES label. */
  roles: Record<string, string>;
  /** What the file is attached to (#100); the kind of document chooses
   * it to start with. */
  attach: AttachTarget[];
  /** The repository "Where did you get it?" chose, if any. */
  repo: string | null;
  /** The loose ends each answer made, by what they were for: "what",
   * "where", "occasion", "person:<h>", "rel:<h>", "role:<h>". Taking one
   * back (here, or from Case notes, or Ctrl+Z) takes its answer back too
   * (pruneLead). */
  made: Record<string, string[]>;
  /** The steps visited, in order: Back and the progress bar go to these. */
  trail: LeadStep[];
}

export const NEW_LEAD: LeadState = {
  step: "file", media: null, title: "", kind: null, source: null, citation: null, people: [], newPeople: [], rels: {}, event: null, eventPeople: [], roles: {},
  attach: attachDefaults(null), repo: null, made: {}, trail: ["file"],
};

/** A lead read back from a draft, with any field it was kept without. */
export function readLead(raw: unknown): LeadState | null {
  if (!raw || typeof raw !== "object") return null;
  const l = { ...NEW_LEAD, ...(raw as Partial<LeadState>) };
  if (!STEPS.includes(l.step) && l.step !== "done") return null;
  if (!l.trail.includes(l.step)) l.trail = [...l.trail, l.step];
  return l;
}

/** `lead` moved on to `step`. */
export function goTo(lead: LeadState, step: LeadStep): LeadState {
  return { ...lead, step, trail: lead.trail.includes(step) ? lead.trail : [...lead.trail, step] };
}

/** `lead` with `ids` recorded as made for `key` (nothing, for no change). */
export function madeFor(lead: LeadState, key: string, id: string | null | undefined): LeadState {
  return id ? { ...lead, made: { ...lead.made, [key]: [...(lead.made[key] ?? []), id] } } : lead;
}

/** `lead` without the answers whose loose ends are gone (`alive`: the ids
 * of every loose end still on the board, ticked or not). The same object
 * when nothing went. */
export function pruneLead(lead: LeadState, alive: Set<string>): LeadState {
  const made: Record<string, string[]> = {};
  const gone = new Set<string>();
  let changed = false;
  for (const [key, ids] of Object.entries(lead.made)) {
    const kept = ids.filter((id) => alive.has(id));
    if (kept.length !== ids.length) changed = true;
    if (kept.length) made[key] = kept;
    else gone.add(key);
  }
  if (!changed) return lead;
  const lost = (h: string) => gone.has(`person:${h}`);
  return {
    ...lead,
    made,
    ...(gone.has("what") ? { source: null, citation: null } : {}),
    ...(gone.has("where") ? { repo: null } : {}),
    ...(gone.has("occasion") ? { event: null, eventPeople: [], roles: {} } : {}),
    people: lead.people.filter((h) => !lost(h)),
    newPeople: lead.newPeople.filter((h) => !lost(h)),
    rels: Object.fromEntries(Object.entries(lead.rels).filter(([h]) => !lost(h) && !gone.has(`rel:${h}`))),
    ...(gone.has("occasion") ? {} : { roles: Object.fromEntries(Object.entries(lead.roles).filter(([h]) => !lost(h) && !gone.has(`role:${h}`))) }),
  };
}

/** Steps whose answer is shown as "Your answer" when gone back to, with
 * "Answer again" (the others -- who's in it, their parts -- just add more). */
export function answered(lead: LeadState, step: LeadStep): boolean {
  if (step === "file") return !!lead.media;
  if (step === "what") return !!lead.citation;
  if (step === "where") return !!lead.repo;
  if (step === "occasion") return !!lead.event;
  return false;
}

/** The loose ends "Answer again" on `step` takes back (with whatever
 * depends on them): what the step made, the occasion's parts with the
 * occasion, and everything the file was attached to with the file.
 * `changes`: the board's loose ends, for the file's. */
export function againIds(lead: LeadState, step: LeadStep, changes: { id: string; touches: string[] }[]): string[] {
  if (step === "file") return lead.media ? changes.filter((c) => c.touches.includes(lead.media!)).map((c) => c.id) : [];
  if (step === "occasion") return [...(lead.made.occasion ?? []), ...Object.entries(lead.made).filter(([k]) => k.startsWith("role:")).flatMap(([, ids]) => ids)];
  return lead.made[step] ?? [];
}

/** Where "Continue" goes from a step gone back to: the step that came
 * after it last time, else the next one. */
function nextAfter(lead: LeadState, step: LeadStep): LeadStep {
  const i = lead.trail.indexOf(step);
  if (i >= 0 && i + 1 < lead.trail.length) return lead.trail[i + 1];
  return STEPS[STEPS.indexOf(step) + 1] ?? "done";
}

export interface LeadActions {
  /** Uploads the file (into the tree at once, in Media folder `folder`,
   * "" for the top) and pins it. */
  onFile: (file: File, folder: string) => Promise<void>;
  /** A Media object already in the tree. */
  onMedia: (handle: string) => Promise<void>;
  /** `details`: "More details for the citation" filled in; `format`: the
   * citation format chosen for the new source, when not the tree's own. */
  onWhat: (title: string, kind: string | null, details: DetailValue[], format: string | null) => void;
  /** "Or part of a source already in the tree": a new citation of `source`
   * (`page`: where in it), skipping "Where did you get it?". */
  onSource: (source: string, page: string, kind: string | null, details: DetailValue[]) => void;
  onWhere: (repo: { handle: string } | { name: string }) => void;
  onPerson: (who: { handle: string } | { first: string; surname: string; gender: "F" | "M" | "U" }) => void;
  /** `choice` null: "Not sure yet". `records`: the family it was worked out from. */
  onRelate: (person: string, choice: RelationChoice | null, label: string, records: Records) => void;
  onEvent: (args: {
    occasion: (typeof OCCASIONS)[number];
    who1: string | null;
    who2: string | null;
    existing: { event: string; family?: string } | null;
    date: Record<string, unknown> | null;
    place: { handle: string } | { name: string } | null;
    otherName: string;
    records: Records;
  }) => void;
  onRole: (person: string, role: (typeof PART_ROLES)[number]) => void;
  onHome: (person: string) => void;
  onSave: () => void;
  onStep: (step: LeadStep) => void;
  /** "Answer again" on a step gone back to: takes back what it made. */
  onAgain: (step: LeadStep) => void;
  /** What the file is attached to, from here on. */
  onAttach: (targets: AttachTarget[]) => void;
  onAnother: () => void;
  onClose: () => void;
}

/** Loads `first`, then whatever `next` asks for, round by round (at most 4). */
async function loadRounds(start: Records, next: (r: Records) => string[]): Promise<Records> {
  let records = { ...start };
  for (let round = 0; round < 4; round++) {
    const want = next(records);
    if (!want.length) break;
    const found: Records = {};
    // A handle's class isn't known up front: ask each class (people and
    // families are all this needs, events for "is it the same one?").
    for (const cls of ["Person", "Family", "Event"] as GrampsClass[]) {
      const missing = want.filter((h) => !found[h]);
      if (missing.length) Object.assign(found, await loadRecords(cls, missing).catch(() => ({})));
    }
    if (!Object.keys(found).length) break;
    records = { ...records, ...found };
  }
  return records;
}

/** Search the tree for one kind of record, offering "New: <typed>" too. */
function RecordSearch({ type, placeholder, exclude, onPick, newLabel }: {
  type: "person" | "repository" | "source";
  placeholder: string;
  exclude?: Set<string>;
  onPick: (pick: { handle: string; label: string } | { name: string }) => void;
  newLabel?: string;
}) {
  const [query, setQuery] = useState("");
  // The record's own list search, as in every other picker.
  const { items, loading } = useListSearch(type === "person" ? PERSON_VIEW : type === "source" ? SOURCE_VIEW : REPOSITORY_VIEW, query);
  const found = items.map((item) => ({ value: item.handle, label: pickerResultLabel(type, item) }));
  const q = query.trim();
  const data = found.filter((o) => !exclude?.has(o.value));
  if (newLabel && q.length >= 2) data.push({ value: "\u0000new", label: `${newLabel}: ${q}` });
  return (
    <Select
      size="xs"
      placeholder={placeholder}
      searchable
      value={null}
      data={data}
      searchValue={query}
      onSearchChange={setQuery}
      filter={({ options }) => options}
      nothingFoundMessage={q.length < 2 ? t("Type at least two letters") : loading ? t("Searching…") : t("Nothing found")}
      rightSection={loading ? <Loader size="xs" /> : undefined}
      onChange={(v) => {
        if (!v) return;
        setQuery("");
        if (v === "\u0000new") onPick({ name: q });
        else onPick({ handle: v, label: data.find((o) => o.value === v)?.label ?? "" });
      }}
    />
  );
}

const HOW_OF: [RelationChoice["how"], string][] = [["child", N_("A child of")], ["parent", N_("A parent of")], ["sibling", N_("A sibling of")], ["partner", N_("A partner of")]];

/** A new person's title from how they're related to someone already there:
 * "{name}'s child" for "A child of {name}". */
const HOW_TITLE: Record<RelationChoice["how"], string> = {
  child: N_("{name}'s child"), parent: N_("{name}'s parent"), sibling: N_("{name}'s sibling"), partner: N_("{name}'s partner"),
};

/** closeFamilyOf()'s words as a family's title: "{name}'s father". */
const FAMILY_TITLE: Record<string, string> = {
  father: N_("{name}'s father"), mother: N_("{name}'s mother"), parent: N_("{name}'s parent"),
  brother: N_("{name}'s brother"), sister: N_("{name}'s sister"), sibling: N_("{name}'s sibling"),
  partner: N_("{name}'s partner"), son: N_("{name}'s son"), daughter: N_("{name}'s daughter"), child: N_("{name}'s child"),
};

/** "How are they related?" for someone new: "[A child of] [John Brady]"
 * and Tie, or Not sure yet. */
function RelateRow({ choices, all, onRelate, onNotSure }: {
  choices: RelationChoice[];
  all: Records;
  onRelate: (choice: RelationChoice, label: string) => void;
  onNotSure: () => void;
}) {
  const people = [...new Set(choices.map((c) => c.to))];
  const [to, setTo] = useState<string | null>(people[0] ?? null);
  const [how, setHow] = useState<string | null>(null);
  const choice = choices.find((c) => c.to === to && c.how === how) ?? null;
  return (
    <Stack gap={4} mt={4}>
      <Note>{t("How are they related?")}</Note>
      {people.length > 0 && (
        <Group gap={4} align="flex-end" wrap="nowrap">
          <Select size="xs" w={120} aria-label={t("What they are")} placeholder={t("A child of…")} value={how} onChange={setHow}
            data={HOW_OF.map(([value, label]) => ({ value, label: t(label) }))} />
          <Select size="xs" style={{ flex: 1, minWidth: 0 }} aria-label={t("Whose")} allowDeselect={false} value={to} onChange={setTo}
            data={people.map((h) => ({ value: h, label: titleOf(h, all) }))} />
          <Button size="xs" variant="light" disabled={!choice} rightSection={<TreeMark />}
            onClick={() => choice && onRelate(choice, t(HOW_TITLE[choice.how]).replace("{name}", titleOf(choice.to, all)))}>
            {t("Tie")}
          </Button>
        </Group>
      )}
      <Group gap={4}>
        <Button size="compact-xs" variant="subtle" color="gray" onClick={onNotSure}>{t("Not sure yet")}</Button>
      </Group>
    </Stack>
  );
}

function NewPersonForm({ onAdd }: { onAdd: (f: { first: string; surname: string; gender: "F" | "M" | "U" }) => void }) {
  const [f, setF] = useState({ first: "", surname: "", gender: "U" as "F" | "M" | "U" });
  const ok = !!(f.first.trim() || f.surname.trim());
  const genderGuess = useGenderGuess({
    given: f.first,
    gender: f.gender === "M" ? MALE : f.gender === "F" ? FEMALE : UNKNOWN,
    enabled: true,
    onGuess: (guess) => setF((now) => ({ ...now, gender: guess === MALE ? "M" : guess === FEMALE ? "F" : "U" })),
  });
  return (
    <Stack gap={4}>
      <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("Someone not in your tree yet")}</Text>
      <Group grow gap="xs">
        <TextInput size="xs" label={t("First name")} value={f.first} onChange={(e) => setF({ ...f, first: e.currentTarget.value })} />
        <TextInput size="xs" label={t("Surname")} placeholder={t("if known")} value={f.surname} onChange={(e) => setF({ ...f, surname: e.currentTarget.value })} />
      </Group>
      <Group gap="xs" align="flex-end">
        <Select size="xs" label={t("Sex")} w={110} allowDeselect={false} value={f.gender} onChange={(v) => { if (v) { genderGuess.chosen(); setF({ ...f, gender: v as "F" | "M" | "U" }); } }}
          data={[{ value: "F", label: t("Female") }, { value: "M", label: t("Male") }, { value: "U", label: t("Unknown") }]} />
        <Button size="xs" variant="light" disabled={!ok} rightSection={<TreeMark />} onClick={() => {
          onAdd({ first: f.first.trim(), surname: f.surname.trim(), gender: f.gender });
          setF({ first: "", surname: "", gender: "U" });
          genderGuess.restart();
        }}>{t("Add")}</Button>
      </Group>
      {genderGuess.guessedFrom && <Text size="xs" c="dimmed">{t("Guessed from other people named {name}").replace("{name}", genderGuess.guessedFrom)}</Text>}
    </Stack>
  );
}

const ACCEPTS = (f: File) => f.type.startsWith("image/") || f.type === "application/pdf";

/** "Choose a scan or photo…" that also takes a dropped file. Its drag
 * events stop here, so the app-wide drop handler (hooks/useMediaDrop.ts)
 * neither shows its overlay over this box nor adds the file to the Media
 * list a second time: the window's dragenter/dragleave count stays
 * balanced because both are stopped for this box and everything inside. */
function FileDropZone({ busy, onFile }: { busy: boolean; onFile: (file: File) => void }) {
  const [over, setOver] = useState(false);
  const isFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  return (
    <Paper
      withBorder
      p="md"
      style={{
        borderStyle: "dashed",
        textAlign: "center",
        borderColor: over ? "var(--mantine-primary-color-filled)" : undefined,
        background: over ? "var(--mantine-primary-color-light)" : undefined,
      }}
      onDragEnter={(e) => {
        if (!isFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragOver={(e) => {
        if (!isFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = busy ? "none" : "copy";
      }}
      onDragLeave={(e) => {
        if (!isFiles(e)) return;
        e.stopPropagation();
        // Leaving for one of this box's own children isn't leaving the box.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!isFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        if (busy) return;
        const files = Array.from(e.dataTransfer.files);
        const file = files.find(ACCEPTS);
        if (file) onFile(file);
        else if (files.length > 0) notifications.show({ color: "yellow", message: t("Drop a picture or a PDF here.") });
      }}
    >
      <Stack gap={6} align="center">
        <FileButton accept="image/*,application/pdf" onChange={(file) => file && onFile(file)}>
          {(props) => <Button {...props} size="xs" loading={busy}>{t("Choose a scan or photo…")}</Button>}
        </FileButton>
        <Text size="xs" c="dimmed">{t("or drop it here")}</Text>
      </Stack>
    </Paper>
  );
}

/** The folder this tree's lead uploads went into last ("" for the top). */
function readLeadFolder(): string {
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEYS.leadUploadFolder) ?? "{}") as Record<string, string>;
    return typeof all[getTreeId() ?? ""] === "string" ? all[getTreeId() ?? ""] : "";
  } catch {
    return "";
  }
}

function writeLeadFolder(folder: string): void {
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEYS.leadUploadFolder) ?? "{}") as Record<string, string>;
    localStorage.setItem(STORAGE_KEYS.leadUploadFolder, JSON.stringify({ ...all, [getTreeId() ?? ""]: folder }));
  } catch {
    // blocked storage: it just won't be remembered
  }
}

/** "Put it in folder": a Media Explorer folder for the upload (#94), from
 * the tree's folders or a new one typed in ("Census/1900"). Folders are
 * the Media list's own, kept in the tree, not on disk. */
function LeadFolderInput({ value, onChange }: { value: string; onChange: (folder: string) => void }) {
  const [folders, setFolders] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    // The Media list may not have been opened this session: load it for its folders.
    void getViewStore("media").whenFullyLoaded().catch(() => {}).then(() => {
      if (!cancelled) setFolders(knownMediaFolders().filter(Boolean));
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <Autocomplete
      size="xs"
      label={t("Put it in folder")}
      placeholder={t("Media (the top)")}
      description={t("A folder in the tree's Media, or type a new one, such as Census/1900.")}
      data={folders}
      value={value}
      onChange={onChange}
      limit={12}
    />
  );
}

function readDetailsOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEYS.leadDetailsOpen) === "1";
  } catch {
    return false;
  }
}

/** "More details for the citation" (#101): the fields the citation format
 * writes out, closed until opened (and then kept open for next time), so
 * it's no extra step for anyone who doesn't want it. For a new source the
 * format can be chosen from the tree's own templates, each shown as it
 * would write this citation (`preview`), as it's typed. */
function CitationDetails({ fields, values, onValue, formatName, choices, format, onFormat, preview }: {
  fields: DetailField[];
  values: Record<string, string>;
  onValue: (id: string, value: string) => void;
  /** The format in use, or null for Gramps' standard ones. */
  formatName: string | null;
  /** Formats to choose from (a new source only); empty: no choice. */
  choices: string[];
  format: string | null;
  onFormat: (name: string | null) => void;
  /** This citation written in format `name` (null: the tree's own, or the
   * existing source's); `standIn` when it's Gramps' standard format
   * standing in for a template only the server can write. */
  preview: (name: string | null) => { lines: TemplateRun[][]; standIn: boolean };
}) {
  const [open, setOpen] = useState(readDetailsOpen);
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(STORAGE_KEYS.leadDetailsOpen, open ? "0" : "1");
    } catch {
      // blocked storage: it just won't be remembered
    }
  };
  if (!fields.length && !choices.length) return null;
  const group = (on: "source" | "citation") => fields.filter((f) => f.on === on);
  const both = group("source").length > 0 && group("citation").length > 0;
  const input = (f: DetailField) => {
    const id = `${f.on}:${f.key}`;
    const value = values[id] ?? "";
    const date = f.key === "field:date" && value.trim() ? parseDisplayDate(value.trim()) : null;
    // Plain fields are Gramps' own, translated; attributes are named by the tree's template.
    const label = f.key.startsWith("field:") ? t(f.label) : f.label;
    return (
      <TextInput key={id} size="xs" label={label} value={value} onChange={(e) => onValue(id, e.currentTarget.value)}
        description={date ? `${t("Read as")}: ${formatDisplayDate(date)}` : undefined} />
    );
  };
  return (
    <Stack gap={4}>
      <Group>
        <Button size="compact-xs" variant="subtle" color="gray" onClick={toggle}>{open ? "▾" : "▸"} {t("More details for the citation")}</Button>
      </Group>
      {open && (
        <Stack gap={6} pl="xs">
          {(["source", "citation"] as const).map((on) => group(on).length > 0 && (
            <Stack key={on} gap={4}>
              {both && <Text size="xs" fw={600} c="dimmed">{on === "source" ? t("About the source") : t("About this citation")}</Text>}
              {group(on).map(input)}
            </Stack>
          ))}
          {choices.length > 0 ? (
            <Stack gap={4}>
              <Text size="xs" fw={600} c="dimmed">{t("Citation template")}</Text>
              {[null, ...choices].map((name) => {
                const { lines, standIn } = preview(name);
                const selected = (format ?? null) === name;
                return (
                  <UnstyledButton key={name ?? ""} onClick={() => onFormat(name)} aria-pressed={selected}>
                    <Paper withBorder p={6} style={selected ? { borderColor: "var(--mantine-primary-color-filled)", background: "var(--mantine-primary-color-light)" } : undefined}>
                      <Text size="xs" fw={600}>{name ?? `${t("The tree's own")}${formatName && !format ? `: ${formatName}` : ""}`}</Text>
                      {lines.length ? <CitationLinesView lines={lines} /> : <Note>{t("Nothing to show yet.")}</Note>}
                      {standIn && <Note>{t("Shown with the standard template: this one is written by the server once saved.")}</Note>}
                    </Paper>
                  </UnstyledButton>
                );
              })}
            </Stack>
          ) : (
            <Stack gap={2}>
              <Text size="xs" fw={600} c="dimmed">{t("It will be written")}</Text>
              {(() => {
                const { lines, standIn } = preview(null);
                return (
                  <>
                    {lines.length ? <CitationLinesView lines={lines} /> : <Note>{t("Nothing to show yet.")}</Note>}
                    {standIn && <Note>{t("Shown with the standard template: this one is written by the server once saved.")}</Note>}
                  </>
                );
              })()}
            </Stack>
          )}
          <Note>{(formatName ? t("What the citation template “{name}” writes out.").replace("{name}", formatName) : t("What Gramps' standard citation template writes out.")) + " " + t("Fill in what you know; the rest can be added later.")}</Note>
        </Stack>
      )}
    </Stack>
  );
}

const Question = ({ children }: { children: string }) => <Text fz="lg" fw={500}>{children}</Text>;
const Footer = ({ children }: { children: React.ReactNode }) => <Group gap="xs" mt="xs">{children}</Group>;
const Note = ({ children }: { children: React.ReactNode }) => <Text size="xs" c="dimmed">{children}</Text>;

export function LeadGuide({ lead, records, home, actions, againCount = {} }: {
  lead: LeadState;
  /** How many loose ends "Answer again" would take back, by step. */
  againCount?: Partial<Record<LeadStep, number>>;
  /** The board's working records (with peeked ones), for names. */
  records: Records;
  home: string | null;
  actions: LeadActions;
}) {
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState(readLeadFolder);
  const [title, setTitle] = useState(lead.title);
  const [kind, setKind] = useState<string | null>(lead.kind);
  // "Or part of a source already in the tree": the chosen source, and where in it.
  const [partOf, setPartOf] = useState<string | null>(null);
  const [page, setPage] = useState("");
  // "More details for the citation": typed values by "<on>:<key>", and the
  // format chosen for a new source (null: the tree's own).
  const settings = useDisplaySettings();
  const [detailValues, setDetailValues] = useState<Record<string, string>>({});
  const [format, setFormat] = useState<string | null>(null);
  // Sources for "recently used": those on the board (a lead before this
  // one), then ones recently visited, loaded for their titles.
  const [recentSources, setRecentSources] = useState<Records>({});
  const onBoardSources = Object.values(records).filter((r) => r._class === "Source").map((r) => r.handle);
  const recent = [...new Set([...onBoardSources, ...Object.keys(recentSources)])].filter((h) => records[h] || recentSources[h]).slice(0, 6);
  useEffect(() => {
    if (lead.step !== "what") return;
    const visited = getVisits().filter((v) => v.type === "source" && !records[v.handle]).map((v) => v.handle).slice(0, 6);
    if (!visited.length) return;
    let cancelled = false;
    loadRecords("Source", visited).then((r) => !cancelled && setRecentSources(r)).catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.step]);
  /** A found source's title, kept for showing it once chosen. */
  function choosePartOf(handle: string, label?: string) {
    if (label && !records[handle] && !recentSources[handle]) {
      setRecentSources((r) => ({ ...r, [handle]: { _class: "Source", handle, gramps_id: "", title: label } }));
      // The whole record, for the citation format it asks for.
      loadRecords("Source", [handle]).then((r) => setRecentSources((prev) => ({ ...prev, ...r }))).catch(() => {});
    }
    setPartOf(handle);
    setPage("");
  }
  const idx = STEPS.indexOf(lead.step);
  // Back: the step visited before this one.
  const back: LeadStep | null = lead.trail[lead.trail.indexOf(lead.step) - 1] ?? null;
  const docTitle = lead.title || t("the document");

  // The Home person's close family, for "Who is in it?" and "How are they related?".
  const [family, setFamily] = useState<Records>({});
  useEffect(() => {
    if (lead.step !== "who" || !home) return;
    let cancelled = false;
    void loadRounds(records, (r) => familyToLoad(home, r)).then((r) => !cancelled && setFamily(r));
    return () => {
      cancelled = true;
    };
    // Loaded once per Home person; later board edits don't change the family.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.step, home]);

  // The close family of everyone already in the tree who's named in the
  // document, for "Their families" and to tie new people to.
  const named = lead.people.filter((h) => !lead.newPeople.includes(h) && h !== home);
  const [kin, setKin] = useState<Records>({});
  useEffect(() => {
    if (lead.step !== "who" || !named.length) return;
    let cancelled = false;
    void loadRounds({ ...records, ...kin }, (r) => [...new Set(named.flatMap((h) => closeFamilyToLoad(h, r)))])
      .then((r) => !cancelled && setKin(r));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.step, named.join(",")]);

  let body: React.ReactNode;
  if (answered(lead, lead.step)) {
    const step = lead.step;
    const summary = step === "file" ? (lead.media && titleOf(lead.media, records)) || t("The file")
      : step === "what" ? docTitle
      : step === "where" ? (lead.repo && titleOf(lead.repo, records)) || t("Somewhere new")
      : (lead.event && titleOf(lead.event, records)) || t("The occasion");
    const n = againCount[step] ?? 0;
    // Nothing to take back: a file with nothing attached to it yet can just
    // be swapped; an answer already saved is changed in the tree instead.
    const canAgain = n > 0 || (step === "file" && !lead.citation && !lead.people.length && !lead.event);
    body = (
      <>
        <Question>{t(STEP_QUESTIONS[step])}</Question>
        <Paper withBorder p={6}>
          <Text size="sm"><Text span size="xs" c="dimmed">{t("Your answer")}: </Text>{summary}</Text>
        </Paper>
        <Footer>
          <Button size="xs" onClick={() => actions.onStep(nextAfter(lead, step))}>{t("Continue")}</Button>
          {canAgain && <Button size="xs" variant="default" onClick={() => actions.onAgain(step)}>{t("Answer again")}</Button>}
        </Footer>
        <Note>
          {!canAgain ? t("This answer is saved in the tree now. Change it there.")
            : n === 0 ? t("Answering again lets you choose a different file.")
            : n === 1 ? t("Answering again takes back the loose end this answer added.")
            : t("Answering again takes back {n} loose ends: what this answer added, and what was added to it since.").replace("{n}", String(n))}
        </Note>
      </>
    );
  } else switch (lead.step) {
    case "file":
      body = (
        <>
          <Question>{t("Start with the evidence itself.")}</Question>
          <LeadFolderInput value={folder} onChange={setFolder} />
          <FileDropZone busy={busy} onFile={async (file) => {
            setBusy(true);
            try {
              const chosen = normalizeFolder(folder);
              writeLeadFolder(chosen);
              await actions.onFile(file, chosen);
            } finally {
              setBusy(false);
            }
          }} />
          {/* The Media list's own search, like a media list's "Select existing…". */}
          <RecordPicker
            view={MEDIA_VIEW}
            searchField="gramps_id"
            buildExpr={MEDIA_VIEW.simpleSearch?.buildExpr}
            renderLabel={(item) => pickerResultLabel("media", item)}
            placeholder={t("Or find one already in the tree's Media…")}
            onPick={async (item) => {
              setBusy(true);
              try {
                await actions.onMedia(item.handle);
              } finally {
                setBusy(false);
              }
            }}
          />
          <Note>{t("The file goes into the tree's Media as soon as you choose it. Everything else waits for Save.")}</Note>
          <Note>{t("No digital copy yet? That's fine: you can still record what it says and add the scan later.")}</Note>
          <Footer><Button size="xs" variant="default" onClick={() => actions.onStep("what")}>{t("I don't have a copy")}</Button></Footer>
        </>
      );
      break;
    case "what": {
      const pickedTitle = partOf ? titleOf(partOf, { ...recentSources, ...records }) : "";
      // An existing source keeps its own format and isn't changed from
      // here: only the citation's details, and "Where in it?" is its page.
      const existing = partOf ? (records[partOf] ?? recentSources[partOf] ?? null) : null;
      const fmt = partOf ? leadFormat(settings, existing) : leadFormat(settings, null, format ?? "");
      const fields = partOf ? fmt.fields.filter((f) => f.on === "citation" && f.key !== "field:page") : fmt.fields;
      const details = (): DetailValue[] =>
        fields.map((f) => {
          const value = detailValues[`${f.on}:${f.key}`] ?? "";
          const date = f.key === "field:date" && value.trim() ? (parseDisplayDate(value.trim()) as unknown as Record<string, unknown>) : null;
          return { on: f.on, key: f.key, value, ...(f.key === "field:date" ? { date } : {}) };
        }).filter((d) => d.value.trim());
      const treeName = treeFormatName(settings);
      const choices = partOf ? [] : formatChoices(settings).filter((c) => c !== treeName);
      // Only a choice that differs from the tree's own is written on the source.
      const chosenFormat = format && format !== treeName ? format : null;
      // The citation as it would be written: the guide's own changes made on
      // a scratch copy of the records and written out like a board card.
      const all = { ...recentSources, ...records };
      const preview = (name: string | null) => {
        const b = new ChangeBuilder(all);
        const made = partOf
          ? { citation: addLeadCitation(b, partOf, page.trim(), null, [], details()) }
          : addLeadSource(b, title.trim() || t("Untitled"), null, [], details(), name);
        const text = boardCitationText(made.citation, applyChanges(all, [b.change("preview")]), {}, settings);
        return { lines: text?.lines ?? [], standIn: text?.kind === "template" };
      };
      body = (
        <>
          <Question>{t("What is it?")}</Question>
          <Chip.Group value={kind ?? ""} onChange={(v) => {
            const k = String(v);
            setKind(k);
            if (!partOf) setTitle(k === "Other" ? "" : t(k));
            actions.onAttach(attachDefaults(k));
          }}>
            <Group gap={6}>{DOC_KINDS.map((k) => <Chip key={k} value={k} size="xs">{t(k)}</Chip>)}</Group>
          </Chip.Group>
          {partOf ? (
            <>
              <Paper withBorder p={6}>
                <Group gap="xs" justify="space-between" wrap="nowrap">
                  <Text size="sm" truncate><Text span size="xs" c="dimmed">{t("Part of")}: </Text>{pickedTitle}</Text>
                  <Button size="compact-xs" variant="subtle" color="gray" onClick={() => setPartOf(null)}>{t("Change")}</Button>
                </Group>
              </Paper>
              <TextInput size="xs" label={t("Where in it?")} placeholder={t("e.g. page 12, or the entry for the Brady household")} value={page} onChange={(e) => setPage(e.currentTarget.value)} />
              <Note>{t("This becomes a new citation of that source, which every fact from this document will cite.")}</Note>
            </>
          ) : (
            <>
              <TextInput size="xs" label={t("A short title")} placeholder={t("e.g. Photo of Mom and Dad's wedding")} value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
              <Note>{t("This becomes the source that every fact from this document will cite.")}</Note>
            </>
          )}
          <CitationDetails
            fields={fields}
            values={detailValues}
            onValue={(id, value) => setDetailValues((v) => ({ ...v, [id]: value }))}
            formatName={fmt.name}
            choices={choices}
            format={format}
            onFormat={setFormat}
            preview={preview}
          />
          {lead.media && (
            <Stack gap={4}>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("Attach the file to")}</Text>
              <Chip.Group multiple value={lead.attach} onChange={(v) => actions.onAttach(ATTACH_TARGETS.filter((x) => v.includes(x)))}>
                <Group gap={6}>
                  {ATTACH_TARGETS.filter((x) => !(partOf && x === "source")).map((x) => <Chip key={x} value={x} size="xs">{t(ATTACH_LABELS[x])}</Chip>)}
                </Group>
              </Chip.Group>
            </Stack>
          )}
          <Footer>
            {partOf ? (
              <Button size="xs" rightSection={<TreeMark />} onClick={() => actions.onSource(partOf, page.trim(), kind, details())}>{t("Next")}</Button>
            ) : (
              <Button size="xs" disabled={!title.trim()} rightSection={<TreeMark />} onClick={() => actions.onWhat(title.trim(), kind, details(), chosenFormat)}>{t("Next")}</Button>
            )}
            <Button size="xs" variant="subtle" color="gray" onClick={() => actions.onStep("who")}>{t("Skip")}</Button>
          </Footer>
          {!partOf && (
            <Stack gap={4}>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("Or part of a source already in the tree")}</Text>
              {recent.length > 0 && (
                <Group gap={6}>
                  {recent.map((h) => (
                    <Button key={h} size="compact-xs" variant="light" onClick={() => choosePartOf(h)}>{titleOf(h, { ...recentSources, ...records })}</Button>
                  ))}
                </Group>
              )}
              <RecordSearch type="source" placeholder={t("Search sources…")} onPick={(p) => "handle" in p && choosePartOf(p.handle, p.label)} />
              <Note>{t("Another page of the same census or register, say: it cites that source again instead of making a new one.")}</Note>
            </Stack>
          )}
        </>
      );
      break;
    }
    case "where":
      body = (
        <>
          <Question>{t("Where did you get it?")}</Question>
          <RecordSearch
            type="repository"
            placeholder={t("An archive, a library, someone's collection…")}
            newLabel={t("Somewhere new")}
            onPick={(p) => actions.onWhere("handle" in p ? { handle: p.handle } : { name: p.name })}
          />
          <Note>{t("For example “Aunt Martha's collection” or “County courthouse”.")}</Note>
          <Footer><Button size="xs" variant="subtle" color="gray" onClick={() => actions.onStep("who")}>{t("Skip")}</Button></Footer>
        </>
      );
      break;
    case "who": {
      const all = { ...kin, ...family, ...records };
      const rel = home ? relativesOf(home, all) : { list: [], parents: [] };
      const suggestions = rel.list.filter((x) => !lead.people.includes(x.handle)).slice(0, 12);
      // The close family of the people named so far (not you: that's "Your family").
      const offered = new Set([...lead.people, ...suggestions.map((x) => x.handle)]);
      const theirFamilies: { handle: string; label: string }[] = [];
      for (const p of named) {
        for (const x of closeFamilyOf(p, all)) {
          if (offered.has(x.handle)) continue;
          offered.add(x.handle);
          theirFamilies.push({ handle: x.handle, label: t(FAMILY_TITLE[x.word]).replace("{name}", titleOf(p, all)) });
        }
      }
      theirFamilies.splice(12);
      body = (
        <>
          <Question>{t("Who is in it, or named in it?")}</Question>
          {!home ? (
            <Stack gap={4}>
              <Note>{t("Who are you? Your family is suggested from there.")}</Note>
              <RecordSearch type="person" placeholder={t("Find yourself in the tree")} onPick={(p) => "handle" in p && actions.onHome(p.handle)} />
            </Stack>
          ) : suggestions.length > 0 && (
            <Stack gap={4}>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("Your family")}</Text>
              <Group gap={6}>
                {suggestions.map((x) => (
                  <Button key={x.handle} size="compact-xs" variant="light" rightSection={<TreeMark />} onClick={() => actions.onPerson({ handle: x.handle })}>
                    <Text span size="xs" c="dimmed" mr={4}>{t(x.rel)} ·</Text>{titleOf(x.handle, all)}
                  </Button>
                ))}
              </Group>
            </Stack>
          )}
          {theirFamilies.length > 0 && (
            <Stack gap={4}>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("Their families")}</Text>
              <Group gap={6}>
                {theirFamilies.map((x) => (
                  <Button key={x.handle} size="compact-xs" variant="light" rightSection={<TreeMark />} onClick={() => actions.onPerson({ handle: x.handle })}>
                    <Text span size="xs" c="dimmed" mr={4}>{x.label} ·</Text>{titleOf(x.handle, all)}
                  </Button>
                ))}
              </Group>
            </Stack>
          )}
          <Stack gap={4}>
            <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("Anyone else in your tree")}</Text>
            <RecordSearch type="person" placeholder={t("Search people…")} exclude={new Set(lead.people)} onPick={(p) => "handle" in p && actions.onPerson({ handle: p.handle })} />
          </Stack>
          <NewPersonForm onAdd={(f) => actions.onPerson(f)} />
          {lead.people.length > 0 && (
            <Stack gap={6}>
              <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("In this document")}</Text>
              {lead.people.map((h) => {
                const isNew = lead.newPeople.includes(h);
                const chosen = lead.rels[h];
                const choices = isNew ? relationChoices(home, h, lead.people, all) : [];
                return (
                  <Paper key={h} withBorder p={6}>
                    <Group gap="xs" justify="space-between" wrap="nowrap">
                      <Text size="sm" fw={600} truncate>{titleOf(h, all)}</Text>
                      <Badge size="xs" variant="light" color={isNew ? "red" : "gray"}>{isNew ? t("new") : t("in your tree")}</Badge>
                    </Group>
                    {isNew && (chosen ? <Note>✓ {chosen}</Note> : (
                      <RelateRow
                        choices={choices}
                        all={all}
                        onRelate={(c, label) => actions.onRelate(h, c, label, all)}
                        onNotSure={() => actions.onRelate(h, null, t("Not sure yet"), all)}
                      />
                    ))}
                  </Paper>
                );
              })}
            </Stack>
          )}
          <Footer><Button size="xs" onClick={() => actions.onStep("occasion")}>{t("Next")}</Button></Footer>
        </>
      );
      break;
    }
    case "occasion":
      body = <OccasionStep lead={lead} records={records} actions={actions} />;
      break;
    case "roles": {
      const others = lead.people.filter((h) => !lead.eventPeople.includes(h));
      body = (
        <>
          <Question>{t("What part did the others play?")}</Question>
          {lead.event && <Note>{titleOf(lead.event, records)}</Note>}
          {others.map((h) => (
            <Paper key={h} withBorder p={6}>
              <Text size="sm" fw={600}>{titleOf(h, records)}</Text>
              <Group gap={4} mt={4}>
                {PART_ROLES.filter((r) => !r.weddingOnly || lead.eventPeople.length === 2).map((r) => (
                  <Button key={r.label} size="compact-xs" variant={lead.roles[h] === r.label ? "filled" : "light"} rightSection={<TreeMark />} onClick={() => actions.onRole(h, r)}>{t(r.label)}</Button>
                ))}
              </Group>
            </Paper>
          ))}
          <Footer><Button size="xs" onClick={() => actions.onStep("done")}>{t("Done")}</Button></Footer>
        </>
      );
      break;
    }
    case "done":
      body = (
        <>
          <Question>{t("That's this document done.")}</Question>
          <Note>{t("Everything you added cites “{title}”. It's all on the board, and nothing is in the tree until you save.").replace("{title}", docTitle)}</Note>
          <Paper withBorder p="xs">
            <Text size="sm" fw={600}>{t("Do you have another document about the same people?")}</Text>
            <Note>{t("A marriage certificate or a newspaper notice would back up the same facts.")}</Note>
          </Paper>
          <Footer>
            <Button size="xs" onClick={actions.onSave}>{t("Save…")}</Button>
            <Button size="xs" variant="default" onClick={actions.onAnother}>{t("Another document")}</Button>
            <Button size="xs" variant="subtle" color="gray" onClick={actions.onClose}>{t("Close")}</Button>
          </Footer>
        </>
      );
      break;
  }

  return (
    <Stack gap="sm">
      <Group gap="xs" wrap="nowrap">
        {back && <Button size="compact-xs" variant="subtle" color="gray" onClick={() => actions.onStep(back)}>← {t("Back")}</Button>}
        {lead.step !== "done" && (
          <Group gap={4} wrap="nowrap" style={{ flex: 1 }}>
            {STEPS.map((s, i) => {
              const bar = <Box style={{ height: 4, borderRadius: 2, background: i <= idx ? "var(--mantine-color-red-7)" : "var(--mantine-color-default-border)" }} />;
              // A step already visited is a way back to it (or forward again).
              return lead.trail.includes(s) && s !== lead.step ? (
                <UnstyledButton key={s} style={{ flex: 1, padding: "6px 0" }} title={t(STEP_QUESTIONS[s])} aria-label={t(STEP_QUESTIONS[s])} onClick={() => actions.onStep(s)}>{bar}</UnstyledButton>
              ) : (
                <Box key={s} style={{ flex: 1, padding: "6px 0" }} title={s === lead.step ? t(STEP_QUESTIONS[s]) : undefined}>{bar}</Box>
              );
            })}
          </Group>
        )}
      </Group>
      {body}
      {lead.step !== "done" && <Note>{t("Everything you add here goes on the board as you go. You can stop at any point and finish on the board by hand.")}</Note>}
    </Stack>
  );
}

/** "What's the occasion?": the kind, whose it is, and either "Is this the
 * same one?" (when the tree has it already) or when and where. */
function OccasionStep({ lead, records, actions }: { lead: LeadState; records: Records; actions: LeadActions }) {
  const pool = lead.people.length ? lead.people : [];
  const [occ, setOcc] = useState<string | null>(lead.kind ? KIND_OCCASION[lead.kind] ?? null : null);
  const [who1, setWho1] = useState<string | null>(pool[0] ?? null);
  const [who2, setWho2] = useState<string | null>(pool[1] ?? null);
  const [same, setSame] = useState<boolean | null>(null);
  const [dateText, setDateText] = useState("");
  const [place, setPlace] = useState<{ handle: string; name: string } | { name: string } | null>(null);
  const [otherName, setOtherName] = useState("");
  const [loaded, setLoaded] = useState<Records>({});
  const occasion = OCCASIONS.find((o) => o.label === occ) ?? null;
  const wedding = occasion?.type === "MARRIAGE";

  // Load what "Is this the same one?" needs: the people, their families, their events.
  useEffect(() => {
    if (!occasion || !who1) return;
    let cancelled = false;
    void loadRounds({ ...records, ...loaded }, (r) => {
      const want = [who1, ...(wedding && who2 ? [who2] : [])].filter((h) => !r[h]);
      const fams = [...(Array.isArray(r[who1]?.family_list) ? (r[who1].family_list as string[]) : [])].filter((h) => !r[h]);
      return [...want, ...fams, ...eventsToLoad(who1, r)];
    }).then((r) => !cancelled && setLoaded(r));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [occ, who1, who2]);
  const all = { ...loaded, ...records };
  const match = occasion ? existingEvent(occasion, who1, wedding ? who2 : null, all) : null;
  const undecided = !!match && same === null;
  const usingExisting = !!match && same === true;
  const date = dateText.trim() ? parseDisplayDate(dateText.trim()) : null;

  const personSelect = (label: string, value: string | null, set: (v: string | null) => void) => (
    <Select size="xs" label={label} value={value} onChange={(v) => { set(v); setSame(null); }} clearable placeholder={t("No one in particular")}
      data={pool.map((h) => ({ value: h, label: titleOf(h, all) }))} />
  );

  return (
    <>
      <Question>{t("What's the occasion?")}</Question>
      <Chip.Group value={occ ?? ""} onChange={(v) => { setOcc(String(v)); setSame(null); }}>
        <Group gap={6}>{OCCASIONS.map((o) => <Chip key={o.label} value={o.label} size="xs">{t(o.label)}</Chip>)}</Group>
      </Chip.Group>
      {occasion && (
        <>
          {occasion.label === "Other" && <TextInput size="xs" label={t("What was it?")} description={t("If you know")} placeholder={t("e.g. First communion")} value={otherName} onChange={(e) => setOtherName(e.currentTarget.value)} />}
          {pool.length === 0 ? <Note>{t("Nobody was added in the last step, so it won't be tied to anyone yet.")}</Note>
            : wedding ? <Group grow gap="xs">{personSelect(t("Whose wedding?"), who1, setWho1)}{personSelect(t("and"), who2, setWho2)}</Group>
            : personSelect(t("Whose is it?"), who1, setWho1)}
          {match && (
            <Paper withBorder p="xs">
              <Text size="sm" fw={600}>{t("Already in your tree")}: {titleOf(match.event, all)}</Text>
              <Note>{formatDisplayDate((all[match.event]?.date as never) ?? null)}</Note>
              <Text size="sm" mt={4}>{t("Is this the same one?")}</Text>
              <Group gap={4} mt={4}>
                <Button size="compact-xs" variant={same === true ? "filled" : "light"} onClick={() => setSame(true)}>{t("Yes, the same one")}</Button>
                <Button size="compact-xs" variant={same === false ? "filled" : "light"} onClick={() => setSame(false)}>{t("No, a different one")}</Button>
              </Group>
              {usingExisting && <Note>{t("The document will be added as evidence for it. Nothing else about it changes.")}</Note>}
            </Paper>
          )}
          {!usingExisting && !undecided && (
            <>
              <TextInput size="xs" label={t("When? (a year is fine)")} placeholder={t("e.g. June 1972")} value={dateText} onChange={(e) => setDateText(e.currentTarget.value)}
                description={date ? `${t("Read as")}: ${formatDisplayDate(date)}` : undefined} />
              <EventPlacePicker
                value={place && "handle" in place ? place.handle : null}
                all={all}
                onPick={(h, name) => setPlace(h ? { handle: h, name } : null)}
                onNew={(name) => setPlace({ name })}
              />
              {place && !("handle" in place) && <Note>{t("New Place")}: {place.name}</Note>}
            </>
          )}
        </>
      )}
      <Footer>
        <Button size="xs" disabled={!occasion || undecided} rightSection={<TreeMark />}
          onClick={() => occasion && actions.onEvent({
            occasion, who1, who2: wedding ? who2 : null, existing: usingExisting ? match : null,
            date: date as unknown as Record<string, unknown> | null,
            place: place ? ("handle" in place ? { handle: place.handle } : { name: place.name }) : null,
            otherName: otherName.trim(), records: all,
          })}>
          {usingExisting ? t("Add it as evidence") : occasion ? t("Add the {occasion}").replace("{occasion}", lowerFirst(t(occasion.label))) : t("Add")}
        </Button>
        <Button size="xs" variant="subtle" color="gray" onClick={() => actions.onStep("done")}>{t("Skip")}</Button>
      </Footer>
    </>
  );
}

