// "What's the occasion?" for an image: a kind of event ("Marriage"), or one
// event. The family's own events come first; typing also searches the rest
// of the tree, so an image with nobody marked in it can start from one.
import { Loader, Select } from "@mantine/core";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { useState } from "react";
import { t } from "../../i18n/i18n";
import { useListSearch } from "../../store/listSearch";
import { formatDisplayDate } from "../../store/placeIndex";
import type { FamilyEvent } from "../../store/photoMatch/match";
import type { Occasion } from "../../store/photoMatch/useLikelyPeople";
import { EVENT_VIEW } from "../../store/views";
import { pickerResultLabel } from "../RefPickerField";

/** Of the family's events, how many are listed. */
const SHOWN = 40;
const TYPE = "type:";
const EVENT = "event:";

/** "Marriage, 26 Apr 1923: Albert, Elizabeth" */
export function eventLabel(e: FamilyEvent, names: ReadonlyMap<string, string>): string {
  const who = e.people.map((h) => names.get(h)).filter(Boolean).slice(0, 3).join(", ");
  return [[t(e.type), formatDisplayDate(e.date)].filter(Boolean).join(", "), who].filter(Boolean).join(": ");
}

function foundLabel(item: Parameters<typeof pickerResultLabel>[1]): string {
  const raw = item.date as unknown;
  let date: GrampsDate | null = null;
  try {
    date = (typeof raw === "string" ? JSON.parse(raw) : raw) as GrampsDate | null;
  } catch {
    // Shown without its date.
  }
  return [pickerResultLabel("event", item), formatDisplayDate(date)].filter(Boolean).join(", ");
}

export function OccasionSelect({ events, names, value, onChange }: {
  events: readonly FamilyEvent[];
  /** What to call the people in them, by handle. */
  names: ReadonlyMap<string, string>;
  value: Occasion | null;
  onChange: (value: Occasion | null) => void;
}) {
  const [query, setQuery] = useState("");
  const chosen = value && (value.kind === "type" ? { value: TYPE + value.type, label: t(value.type) } : { value: EVENT + value.handle, label: value.label });
  // Choosing one puts its label in the box, which isn't a search.
  const q = query === chosen?.label ? "" : query.trim();
  const { items, loading } = useListSearch(EVENT_VIEW, q);

  const lower = q.toLowerCase();
  const matches = (o: { label: string }) => !q || o.label.toLowerCase().includes(lower);
  const kinds = [...new Set(["Marriage", ...events.map((e) => e.type)])].map((type) => ({ value: TYPE + type, label: t(type) })).filter(matches).sort((a, b) => a.label.localeCompare(b.label));
  const single = events.map((e) => ({ value: EVENT + e.handle, label: eventLabel(e, names) })).filter(matches).slice(0, SHOWN);
  for (const item of items) {
    const option = { value: EVENT + item.handle, label: foundLabel(item) };
    if (!single.some((o) => o.value === option.value)) single.push(option);
  }
  if (chosen && ![...kinds, ...single].some((o) => o.value === chosen.value)) (value!.kind === "type" ? kinds : single).unshift(chosen);

  return (
    <Select
      size="xs"
      aria-label={t("What's the occasion?")}
      placeholder={t("A kind of event, or one event")}
      searchable
      clearable
      value={chosen?.value ?? null}
      data={[{ group: t("Kinds of event"), items: kinds }, { group: t("Events"), items: single }].filter((g) => g.items.length)}
      searchValue={query}
      onSearchChange={setQuery}
      filter={({ options }) => options}
      maxDropdownHeight={320}
      comboboxProps={{ withinPortal: false }}
      nothingFoundMessage={loading ? t("Searching…") : t("No matches")}
      rightSection={loading ? <Loader size="xs" /> : undefined}
      onChange={(v, option) => {
        if (!v) onChange(null);
        else if (v.startsWith(TYPE)) onChange({ kind: "type", type: v.slice(TYPE.length) });
        else onChange({ kind: "event", handle: v.slice(EVENT.length), label: option.label });
      }}
    />
  );
}
