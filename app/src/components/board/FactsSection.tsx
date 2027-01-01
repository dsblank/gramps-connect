// The Evidence Board sidebar's "What it says" on a citation: one entry per
// fact, with the kind of information and evidence to click, and "Source
// type" on a source or citation (#82). How they're stored: facts.ts.
import { ActionIcon, Autocomplete, Box, Button, Group, Menu, MultiSelect, Select, Stack, Text, Tooltip } from "@mantine/core";
import { useState } from "react";
import { t } from "../../i18n/i18n";
import { CONFIDENCE_LABELS } from "../../store/citationFormat";
import { ALIVE_FACT, DECEASED_FACT, EVIDENCE, evidenceWord, factLabel, factName, factsOf, factSuggestions, INFORMATION, isDoubtful, parseFact, peopleLabel, SOURCE_TYPES, sourceTypeOf, withFact, withSourceType, type Fact } from "../../store/board/facts";
import type { GrampsRecord, Records } from "../../store/board/records";
import { formatDisplayDate } from "../../store/placeIndex";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { titleOf } from "../../store/board/view";

/** What a word means, for someone who hasn't met it. */
function meaning(word: string): string {
  switch (word) {
    case "Primary": return t("From someone who was there or knew it first-hand");
    case "Secondary": return t("From someone who heard it from others, or long after");
    case "Undetermined": return t("There's no telling who it came from");
    case "Direct": return t("Says it outright");
    case "Indirect": return t("Only suggests it, together with other evidence");
    case "Negative": return t("Something expected is missing, which says something too");
    default: return "";
  }
}

/** One of `words`, or none: clicking the chosen one again clears it. */
function WordButtons({ label, words, value, readOnly, onPick }: { label: string; words: readonly string[]; value: string; readOnly?: boolean; onPick: (word: string) => void }) {
  return (
    <Group gap={4} role="group" aria-label={label}>
      {words.map((w) => (
        <Tooltip key={w} label={meaning(w)} openDelay={400} withArrow>
          <Button size="compact-xs" variant={value === w ? "filled" : "default"} aria-pressed={value === w} disabled={readOnly}
            onClick={() => onPick(value === w ? "" : w)}>
            {evidenceWord(w)}
          </Button>
        </Tooltip>
      ))}
    </Group>
  );
}

/** `date`: the citation's, which "Alive" and "Deceased" facts go by. */
function FactEntry({ fact, date, records, readOnly, onChange }: { fact: Fact; date: string; records: Records; readOnly?: boolean; onChange: (fact: Fact | null) => void }) {
  const alive = fact.name === ALIVE_FACT;
  const byDate = alive || fact.name === DECEASED_FACT;
  // These say nothing until they name someone.
  const [askWho, setAskWho] = useState(byDate && !fact.people.length);
  // Named by Gramps ID, which someone new only gets when the board is saved.
  const people = new Map(Object.values(records).filter((r) => r._class === "Person" && r.gramps_id).map((r) => [r.gramps_id, titleOf(r.handle, records)]));
  for (const id of fact.people) if (!people.has(id)) people.set(id, id);
  const label = factLabel(fact.name);
  return (
    <Box>
      <Group gap="xs" wrap="nowrap" align="flex-start">
        <Text size="sm" style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
          {label}
          {fact.people.length > 0 && <Text span size="xs" c="dimmed"> · {peopleLabel(fact, records)}</Text>}
          {fact.confidence && <Text span size="xs" c="dimmed"> · {t("Confidence")}: {evidenceWord(fact.confidence)}</Text>}
        </Text>
        {!readOnly && (
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <ActionIcon size="sm" variant="subtle" color="gray" aria-label={t("More about {fact}").replace("{fact}", label)}>⋯</ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => setAskWho((v) => !v)}>{t("Who is it about?")}</Menu.Item>
              <Menu.Label>{t("Confidence")}</Menu.Label>
              {CONFIDENCE_LABELS.map((c) => (
                <Menu.Item key={c} role="menuitemradio" aria-checked={fact.confidence === c} rightSection={fact.confidence === c ? "✓" : undefined}
                  onClick={() => onChange({ ...fact, confidence: fact.confidence === c ? "" : c })}>
                  {evidenceWord(c)}
                </Menu.Item>
              ))}
              <Menu.Divider />
              <Menu.Item color="red" onClick={() => onChange(null)}>{t("Remove")}</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      </Group>
      {byDate && (
        <Text size="xs" c={date ? "dimmed" : "orange"}>
          {alive
            ? date ? t("They were living on the citation's date: {date}").replace("{date}", date) : t("Give the citation a date, to say when they were living.")
            : date ? t("They had died by the citation's date: {date}").replace("{date}", date) : t("Give the citation a date, to say by when they had died.")}
        </Text>
      )}
      {byDate && isDoubtful(fact) && <Text size="xs" c="dimmed">{t("Not used for estimated dates while its confidence is low.")}</Text>}
      {askWho && !readOnly && (
        <MultiSelect
          size="xs"
          mb={4}
          label={t("Who is it about?")}
          description={byDate
            ? alive
              ? t("Everyone it shows was living then. Someone new can be picked once the board is saved.")
              : t("Everyone it shows had died by then. Someone new can be picked once the board is saved.")
            : t("Only needed when it isn't clear. Pick two people for a relationship. Someone new can be picked once the board is saved.")}
          searchable
          maxValues={byDate ? undefined : 2}
          data={[...people].map(([value, name]) => ({ value, label: name === value ? value : `${name} (${value})` }))}
          value={fact.people}
          onChange={(ids) => onChange({ ...fact, people: ids })}
        />
      )}
      <Stack gap={4} mt={2}>
        <WordButtons label={t("Information")} words={INFORMATION} value={fact.information} readOnly={readOnly} onPick={(information) => onChange({ ...fact, information })} />
        <WordButtons label={t("Evidence")} words={EVIDENCE} value={fact.evidence} readOnly={readOnly} onPick={(evidence) => onChange({ ...fact, evidence })} />
      </Stack>
    </Box>
  );
}

/** Both sections report the record's whole new `attribute_list`. */
interface SectionProps {
  record: GrampsRecord;
  records: Records;
  readOnly?: boolean;
  onAttributes: (list: unknown[]) => void;
}

export function FactsSection({ record, records, readOnly, onAttributes }: SectionProps) {
  const [adding, setAdding] = useState("");
  // Closed once a fact is added: left open, the whole list covers the facts
  // just above it, and the next click meant for one of them adds another.
  const [open, setOpen] = useState(false);
  const facts = factsOf(record);
  const { tied, other } = factSuggestions(record.handle, records);
  const have = new Set(facts.filter((f) => !f.fact.people.length).map((f) => f.fact.name));
  const labels = (names: string[]) => [...new Set(names.filter((n) => !have.has(n)).map(factLabel))];
  const groups = [
    { group: t("From its events"), items: labels(tied) },
    { group: t("Other facts"), items: labels(other) },
  ].filter((g) => g.items.length);
  const add = (typed: string) => {
    const fact = parseFact(typed);
    if (!fact.name) return;
    onAttributes(withFact(record.attribute_list, null, { ...fact, name: factName(fact.name) }));
    setOpen(false);
    // Mantine puts a picked option's text in the box after this handler.
    setTimeout(() => setAdding(""));
  };
  if (readOnly && !facts.length) return null;
  return (
    <Box>
      <Text size="xs" fw={600} c="dimmed" tt="uppercase">{t("What it says")}{facts.length ? ` (${facts.length})` : ""}</Text>
      <Stack gap="xs" mt={4}>
        {facts.map(({ index, fact }) => (
          <FactEntry key={index} fact={fact} date={formatDisplayDate(record.date as GrampsDate | null)} records={records} readOnly={readOnly} onChange={(next) => onAttributes(withFact(record.attribute_list, index, next))} />
        ))}
        {!readOnly && (
          <Group gap="xs" wrap="nowrap">
            <Autocomplete
              size="xs"
              style={{ flex: 1 }}
              aria-label={t("Add a fact")}
              placeholder={t("Add a fact, such as a birth date")}
              data={groups}
              value={adding}
              onChange={setAdding}
              onOptionSubmit={add}
              dropdownOpened={open}
              onDropdownOpen={() => setOpen(true)}
              onDropdownClose={() => setOpen(false)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                // With an option highlighted, Enter picks it (onOptionSubmit).
                // The id can outlast the highlight, so look at the option.
                const option = document.getElementById(e.currentTarget.getAttribute("aria-activedescendant") ?? "");
                if (!option?.hasAttribute("data-combobox-selected")) add(adding);
              }}
            />
            {adding.trim() && <Button size="xs" variant="light" onClick={() => add(adding)}>{t("Add")}</Button>}
          </Group>
        )}
      </Stack>
    </Box>
  );
}

export function SourceTypeField({ record, records, readOnly, onAttributes }: SectionProps) {
  const own = sourceTypeOf(record);
  const inherited = record._class === "Citation" ? sourceTypeOf(records[String(record.source_handle ?? "")]) : "";
  const choices: string[] = [...SOURCE_TYPES];
  if (own && !choices.includes(own)) choices.push(own);
  return (
    <Select
      label={t("Source type")}
      description={record._class === "Citation"
        ? t("Only when it differs from the rest of its source.")
        : t("Original: the record itself. Derivative: a copy, transcript or index. Authored: someone's own account, such as a family history.")}
      placeholder={inherited ? t("{type}, from its source").replace("{type}", evidenceWord(inherited)) : t("Not specified")}
      disabled={readOnly}
      clearable
      value={own || null}
      data={choices.map((c) => ({ value: c, label: evidenceWord(c) }))}
      onChange={(v) => onAttributes(withSourceType(record.attribute_list, v ?? ""))}
    />
  );
}
