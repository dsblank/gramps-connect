// "Location" for an image: a place in the tree, for one with no event to say
// where it was. Its enclosing places are in the title, so no Gramps ID is
// needed to tell two apart.
import { Loader, Select } from "@mantine/core";
import { useState } from "react";
import { t } from "../../i18n/i18n";
import { useListSearch } from "../../store/listSearch";
import { displayPlaceTitle, useDisplayFormatVersion } from "../../store/placeIndex";
import type { ImagePlace } from "../../store/photoMatch/useLikelyPeople";
import { PLACE_VIEW } from "../../store/views";
import { pickerResultLabel } from "../RefPickerField";

export function LocationSelect({ value, onChange }: { value: ImagePlace | null; onChange: (value: ImagePlace | null) => void }) {
  const [query, setQuery] = useState("");
  useDisplayFormatVersion();
  // Choosing one puts its label in the box, which isn't a search.
  const q = query === value?.label ? "" : query.trim();
  const { items, loading } = useListSearch(PLACE_VIEW, q);
  const data = items.map((item) => ({ value: item.handle, label: displayPlaceTitle(item.handle) || (item.title as string | undefined) || pickerResultLabel("place", item) }));
  if (value && !data.some((o) => o.value === value.handle)) data.unshift({ value: value.handle, label: value.label });

  return (
    <Select
      size="xs"
      aria-label={t("Where was it?")}
      placeholder={t("Type a place")}
      searchable
      clearable
      value={value?.handle ?? null}
      data={data}
      searchValue={query}
      onSearchChange={setQuery}
      filter={({ options }) => options}
      maxDropdownHeight={320}
      comboboxProps={{ withinPortal: false }}
      nothingFoundMessage={loading ? t("Searching…") : q.length < 2 ? t("Type at least two letters") : t("No matches")}
      rightSection={loading ? <Loader size="xs" /> : undefined}
      onChange={(v, option) => onChange(v ? { handle: v, label: option.label } : null)}
    />
  );
}
