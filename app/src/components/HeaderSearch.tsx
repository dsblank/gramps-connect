import { useState } from "react";
import { TextInput } from "@mantine/core";
import { t } from "../i18n/i18n";
import { formatHash } from "../hash";
import { presetSearch } from "./visuals/SearchView";

/** The header's Search all box, on every page: Enter opens the Search all
 * page (View > Search all) with what was typed, across every kind of
 * record. Hidden on that page itself, which has its own, larger box. */
export function HeaderSearch() {
  const [query, setQuery] = useState("");

  function submit() {
    const trimmed = query.trim();
    if (!trimmed) return;
    presetSearch(trimmed, null);
    setQuery("");
    window.location.hash = formatHash({ viewKey: "search", handle: null });
  }

  return (
    <TextInput
      size="xs"
      w={200}
      radius="xl"
      placeholder={t("Search all…")}
      aria-label={t("Search all")}
      value={query}
      onChange={(e) => setQuery(e.currentTarget.value)}
      onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
    />
  );
}
