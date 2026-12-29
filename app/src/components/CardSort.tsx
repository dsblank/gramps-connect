import { ActionIcon, Group, Select, Text } from "@mantine/core";
import { useViewStore } from "../hooks/useViewStore";
import { layoutColumns, useColumnSettingsVersion } from "../store/columnSettings";
import { columnSort, headerSortColumn, sortColumnFor } from "../store/columnSort";
import { getViewStore } from "../store/registry";
import { defaultOrderBy, SORT_ROW_LIMIT, type OrderBy, type ViewConfig } from "../store/views";
import { t } from "../i18n/i18n";

/** What the cards (CardList.tsx) are sorted by, and a button to reverse it,
 * in the row above the search box (ListHeader.tsx): the table's column
 * headers, for a list that has none. The same columns sort, under the same
 * limit on long lists. */
export function CardSort({ view }: { view: ViewConfig }) {
  const { orderBy, totalCount } = useViewStore(view.key);
  useColumnSettingsVersion();
  // The list's own order and the current one, even by a column that isn't
  // shown: the first is the way back to how the list started.
  const unshown = [defaultOrderBy(view)[0].column, orderBy.column]
    .map((key) => sortColumnFor(view, key))
    .filter((column) => column !== undefined);
  const options = new Map<string, { value: string; label: string; disabled: boolean }>();
  for (const column of [...layoutColumns(view).map((c) => c.column), ...unshown]) {
    const sort = columnSort(view, column);
    const value = headerSortColumn(view, column);
    if (!sort || value === null || options.has(value)) continue;
    options.set(value, {
      value,
      label: column.literalLabel ? column.label : t(column.label),
      disabled: sort.limited && totalCount > SORT_ROW_LIMIT,
    });
  }
  if (options.size === 0) return null;

  const sortBy = (column: string, direction: OrderBy["direction"]) => {
    getViewStore(view.key).setSort(column, direction).catch(() => {});
  };
  return (
    <Group gap="xs" wrap="nowrap">
      <Text size="sm" c="dimmed" visibleFrom="xs">{t("Sort by")}</Text>
      <Select
        size="xs"
        w={140}
        aria-label={t("Sort by")}
        data={[...options.values()]}
        value={options.has(orderBy.column) ? orderBy.column : null}
        onChange={(value) => value && value !== orderBy.column && sortBy(value, "asc")}
        allowDeselect={false}
        renderOption={({ option }) => (
          <span
            title={option.disabled
              ? t("Sorts when the list has at most {n} rows. Search or filter it to fewer first.").replace("{n}", SORT_ROW_LIMIT.toLocaleString())
              : undefined}
          >
            {option.label}
          </span>
        )}
      />
      <ActionIcon
        variant="default"
        aria-label={t("Reverse order")}
        title={t("Reverse order")}
        onClick={() => sortBy(orderBy.column, orderBy.direction === "asc" ? "desc" : "asc")}
      >
        {orderBy.direction === "asc" ? "▲" : "▼"}
      </ActionIcon>
    </Group>
  );
}
