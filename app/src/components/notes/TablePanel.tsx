// "Table from a saved filter": which filter, which columns, how many rows.
import { useEffect, useMemo, useState } from "react";
import { Button, Group, MultiSelect, NumberInput, Select, Stack, Text } from "@mantine/core";
import { getToken } from "../../auth/auth";
import { namespaceForViewKey } from "../../data/gqlFilterPresets";
import { t } from "../../i18n/i18n";
import { TABLE_VIEWS, cellsForColumns, columnLabel, defaultTableColumns, filterCodeName, tableColumns } from "../../store/articleTables";
import { loadChartFilters, type ChartFilter } from "../../store/chartFilters";
import type { PmNode } from "../../store/styledText";
import { TABLE_LANGUAGE, TABLE_MAX_ROWS, TABLE_ROWS, writeTableCode } from "../../store/tableCode";

export function TablePanel({ onInsert }: { onInsert: (block: PmNode) => void }) {
  const [viewKey, setViewKey] = useState("person");
  const [filters, setFilters] = useState<ChartFilter[] | null>(null);
  const [filterId, setFilterId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<number | string>(TABLE_ROWS);
  const view = TABLE_VIEWS.find((v) => v.key === viewKey) ?? TABLE_VIEWS[0];
  const [columns, setColumns] = useState(() => defaultTableColumns(view));
  const available = useMemo(() => tableColumns(view).map((c) => ({ value: c.key, label: columnLabel(c) })), [view]);

  useEffect(() => {
    let cancelled = false;
    setFilters(null);
    setFilterId(null);
    setError(null);
    setColumns(defaultTableColumns(view));
    getToken()
      .then((token) => loadChartFilters(token, namespaceForViewKey(view.key)!))
      .then((found) => {
        if (!cancelled) setFilters(found);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message ?? String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [view]);

  const filter = filters?.find((f) => f.id === filterId);

  function insert() {
    if (!filter) return;
    const limit = Math.min(TABLE_MAX_ROWS, Math.max(1, Number(rows) || TABLE_ROWS));
    const code = writeTableCode(view.key, filterCodeName(filter), cellsForColumns(view, columns), limit);
    onInsert({ type: "codeBlock", attrs: { language: TABLE_LANGUAGE }, content: [{ type: "text", text: code }] });
  }

  return (
    <Stack gap="xs">
      <Group gap="xs" grow>
        <Select
          size="xs" label={t("Kind")} allowDeselect={false} comboboxProps={{ withinPortal: false }}
          data={TABLE_VIEWS.map((v) => ({ value: v.key, label: t(v.label) }))}
          value={view.key} onChange={(v) => v && setViewKey(v)}
        />
        <Select
          size="xs" label={t("Saved Filter")} searchable comboboxProps={{ withinPortal: false }}
          placeholder={filters ? undefined : t("Loading…")}
          nothingFoundMessage={t("Nothing matches.")}
          data={(filters ?? []).map((f) => ({ value: f.id, label: f.name }))}
          value={filterId} onChange={setFilterId}
          error={filter?.error ?? undefined}
        />
        <NumberInput size="xs" label={t("Most rows to show")} min={1} max={TABLE_MAX_ROWS} value={rows} onChange={setRows} />
      </Group>
      <MultiSelect
        size="xs" label={t("Columns")} comboboxProps={{ withinPortal: false }}
        data={available} value={columns} onChange={setColumns}
      />
      {error && <Text size="xs" c="red">{error}</Text>}
      <Group justify="flex-end">
        <Button size="xs" disabled={!filter?.whereExpr || !columns.length} onClick={insert}>{t("Add the table")}</Button>
      </Group>
    </Stack>
  );
}
