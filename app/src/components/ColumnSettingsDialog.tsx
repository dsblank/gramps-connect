// A list's Columns dialog, opened from the gear in ListHeader: one row per
// column, built-in and custom alike, in the list's order. Drag to reorder,
// untick to hide, click a row to open its details: title, value (a GOQL
// expression such as `birth.place.title` or `len(citations)`) and "Then
// sort by". A built-in column's title and value are fixed (duplicate it to
// change them); its "Then sort by" is kept in this browser. A new column is
// shared with the whole tree (store/treeColumnMedia.ts) when the user can
// add to the tree, else kept in this browser; which columns show and their
// order are per browser (store/columnSettings.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Button, Checkbox, Combobox, Group, Menu, Modal, Select, Stack, Text, TextInput, Tooltip, UnstyledButton,
} from "@mantine/core";
import { getToken, hasPermissions } from "../auth/auth";
import { testGoqlSelect } from "../store/api";
import {
  brokenMessage, builtinColumns, builtinThenByOverrides, clearBroken, columnExpression, expressionDependencies,
  getColumnLayout, customSortKeys, getTreeColumns, isHiddenInLayout, layoutChangesCache, listCustomColumns,
  newCustomColumnId, setColumnLayout, setTreeColumns, structuredValueError, useColumnSettingsVersion,
  type ColumnLayout, type CustomColumn, type TreeColumn,
} from "../store/columnSettings";
import { primarySortKeys, sortColumnFor } from "../store/columnSort";
import { refreshTreeColumns, saveTreeColumn, uploadTreeColumn } from "../store/treeColumnMedia";
import { goqlNamespaceForEndpoint } from "../store/goqlCompletion";
import { getViewStore } from "../store/registry";
import { defaultOrderBy, type ColumnConfig, type ViewConfig } from "../store/views";
import { t } from "../i18n/i18n";
import { DeleteTreeColumnDialog } from "./DeleteTreeColumnDialog";
import { SortableList } from "./SortableList";
import { GoqlCompletionDropdown, useGoqlCompletion, COMPLETION_Z_INDEX } from "./goqlCompletion/useGoqlCompletion";
import { LIST_ENV_NAMES } from "../store/goqlEnvNames";

interface Row {
  key: string;
  /** A built-in column's config; null for a custom column. */
  builtin: ColumnConfig | null;
  /** A custom column shared with the tree (else only in this browser, or
   * new). */
  tree: boolean;
  expr: string;
  title: string;
  /** The column's second sort: CustomColumn.thenBy, or for a built-in
   * column what this browser set (ColumnLayout.thenBy), else views.ts's. */
  thenBy: string;
  /** "Custom expression…" picked in the "Then sort by" menu, so the GOQL
   * box shows even while `thenBy` is another column's value. */
  thenByCustom: boolean;
  visible: boolean;
  error: string | null;
  /** Why `thenBy` can't be used, from Save's check. */
  thenByError: string | null;
}

const NONE = "__none";
const CUSTOM = "__custom";

/** Built-in columns the dialog lists: those the table can show at all
 * (views.ts `hidden` ones are cached for other features, never shown). */
function shownBuiltins(view: ViewConfig) {
  return builtinColumns(view).filter((c) => !c.hidden);
}

function builtinRow(c: ColumnConfig, thenBy: string): Row {
  return {
    key: c.key, builtin: c, tree: false, expr: columnExpression(c), title: "", thenBy, thenByCustom: false,
    visible: !c.defaultHidden, error: null, thenByError: null,
  };
}

function defaultRows(view: ViewConfig): Row[] {
  return shownBuiltins(view).map((c) => builtinRow(c, c.thenBy ?? ""));
}

function customRow(namespace: string, viewKey: string, c: CustomColumn, tree: boolean): Row {
  return {
    key: c.id, builtin: null, tree, expr: c.expr, title: c.title ?? "", thenBy: c.thenBy ?? "", thenByCustom: false, visible: true,
    error: structuredValueError(namespace, c.expr) ?? brokenMessage(viewKey, c.id) ?? null, thenByError: null,
  };
}

function rowColumn(r: Row): CustomColumn {
  return {
    id: r.key,
    expr: r.expr.trim(),
    ...(r.title.trim() ? { title: r.title.trim() } : {}),
    ...(r.thenBy.trim() ? { thenBy: r.thenBy.trim() } : {}),
  };
}

function sameDefinition(a: CustomColumn, b: CustomColumn): boolean {
  return a.expr.trim() === b.expr.trim() && (a.title ?? "").trim() === (b.title ?? "").trim() &&
    (a.thenBy ?? "").trim() === (b.thenBy ?? "").trim();
}

/** The built-in columns' "Then sort by" where it differs from views.ts's
 * own: what ColumnLayout.thenBy keeps. */
function builtinThenBy(rows: Row[]): Record<string, string> {
  return Object.fromEntries(
    rows.flatMap((r) => (r.builtin && r.thenBy.trim() !== (r.builtin.thenBy ?? "") ? [[r.key, r.thenBy.trim()]] : [])),
  );
}

function rowsFromLayout(view: ViewConfig, layout: ColumnLayout): Row[] {
  const namespace = goqlNamespaceForEndpoint(view.endpoint) ?? "";
  const treeIds = new Set(getTreeColumns(view.key).map((c) => c.id));
  const rows: Row[] = [
    ...shownBuiltins(view).map((c) => {
      const row = builtinRow(c, layout.thenBy?.[c.key] ?? c.thenBy ?? "");
      const broken = brokenMessage(view.key, c.key);
      return broken ? { ...row, thenByError: broken } : row;
    }),
    ...listCustomColumns(view.key, layout).map((c) => customRow(namespace, view.key, c, treeIds.has(c.id))),
  ].map((row) => ({ ...row, visible: !isHiddenInLayout(layout, { key: row.key, defaultHidden: !!row.builtin?.defaultHidden }) }));
  const position = new Map(layout.order.map((key, i) => [key, i]));
  return rows
    .map((row, i) => ({ row, rank: position.get(row.key) ?? layout.order.length + i }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ row }) => row);
}

function layoutFromRows(view: ViewConfig, rows: Row[]): ColumnLayout | null {
  const shared = rows.filter((r) => !r.builtin && r.tree).map((r) => r.key);
  const custom = rows.filter((r) => !r.builtin && !r.tree).map(rowColumn);
  const order = rows.map((r) => r.key);
  const hidden = rows.filter((r) => !r.visible && !r.builtin?.defaultHidden).map((r) => r.key);
  const shown = rows.filter((r) => r.visible && r.builtin?.defaultHidden).map((r) => r.key);
  const thenBy = builtinThenBy(rows);
  const defaultOrder = shownBuiltins(view).map((c) => c.key);
  const isDefault = shared.length === 0 && custom.length === 0 && hidden.length === 0 && shown.length === 0 &&
    Object.keys(thenBy).length === 0 && order.join("\n") === defaultOrder.join("\n");
  return isDefault
    ? null
    : {
      ...(shared.length > 0 ? { shared } : {}), custom, order, hidden, ...(shown.length > 0 ? { shown } : {}),
      ...(Object.keys(thenBy).length > 0 ? { thenBy } : {}),
    };
}

/** Why the custom columns' names can't be used in filters (`Father`):
 * a backtick in a title or expression, or two columns with the same name
 * (title, else expression), counting built-in columns and the tree's
 * columns this list doesn't show. Null when fine. */
function namingProblem(view: ViewConfig, rows: Row[], treeColumns: TreeColumn[]): string | null {
  const custom = rows.filter((r) => !r.builtin && r.expr.trim() !== "");
  const ticked = custom.find((r) => r.title.includes("`") || r.expr.includes("`"));
  if (ticked) return t("A column's title and expression can't contain a backtick (`).");
  const taken = new Map<string, string>();
  for (const c of shownBuiltins(view)) {
    taken.set(c.label.toLowerCase(), c.key);
    taken.set(t(c.label).toLowerCase(), c.key);
  }
  for (const c of treeColumns) {
    if (!rows.some((r) => r.key === c.id)) taken.set((c.title?.trim() || c.expr).toLowerCase(), c.id);
  }
  for (const r of custom) {
    const name = (r.title.trim() || r.expr.trim()).toLowerCase();
    const other = taken.get(name);
    if (other !== undefined && other !== r.key) {
      return t("Two columns are called \"{name}\". Give one of them another title, so a filter can tell them apart.")
        .replace("{name}", r.title.trim() || r.expr.trim());
    }
    taken.set(name, r.key);
  }
  return null;
}

function rowsCustom(rows: Row[]): CustomColumn[] {
  return rows.filter((r) => !r.builtin).map(rowColumn);
}

/** A row's name as the list's header shows it. */
function rowName(r: Row): string {
  if (r.builtin) return t(r.builtin.label);
  return r.title.trim() || r.expr.trim() || t("New column");
}

/** Whether clicking the row's header would sort the list. */
function rowSortable(view: ViewConfig, namespace: string, r: Row): boolean {
  if (r.builtin) return primarySortKeys(view, r.builtin) !== null;
  return r.expr.trim() === "" || customSortKeys(namespace, r.expr) !== null;
}

/** The other row whose value `r`'s "Then sort by" is. */
function thenByRow(rows: Row[], r: Row): Row | undefined {
  const thenBy = r.thenBy.trim();
  return thenBy ? rows.find((o) => o.key !== r.key && o.expr.trim() === thenBy) : undefined;
}

export function ColumnSettingsDialog({ view, opened, onClose }: { view: ViewConfig; opened: boolean; onClose: () => void }) {
  // The delete confirmation is over this dialog: Escape closes only it.
  const [confirming, setConfirming] = useState(false);
  return (
    <Modal opened={opened} onClose={onClose} title={`${t("Columns")}: ${t(view.label)}`} size="xl" closeOnEscape={!confirming}>
      {/* Remounted per opening, so it starts from what's saved. */}
      {opened && <ColumnSettingsBody view={view} onClose={onClose} onConfirmingChange={setConfirming} />}
    </Modal>
  );
}

function ColumnSettingsBody({
  view,
  onClose,
  onConfirmingChange,
}: {
  view: ViewConfig;
  onClose: () => void;
  onConfirmingChange: (confirming: boolean) => void;
}) {
  const saved = useMemo(() => getColumnLayout(view.key), [view.key]);
  const [rows, setRows] = useState<Row[]>(() => rowsFromLayout(view, saved));
  // Rows whose details are showing: at first, any that need fixing.
  const [open, setOpen] = useState<Set<string>>(() => new Set(rows.filter((r) => r.error || r.thenByError).map((r) => r.key)));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const namespace = goqlNamespaceForEndpoint(view.endpoint) ?? "";
  // Adding to the tree is an upload plus a tag; changing one is a PUT.
  const canShare = hasPermissions("AddObject", "EditObject");
  const canDelete = hasPermissions("DeleteObject");
  // The tree column being confirmed for deletion, with its row and place.
  const [deleting, setDeleting] = useState<{ column: TreeColumn & { handle: string }; row: Row; index: number } | null>(null);
  useEffect(() => {
    onConfirmingChange(deleting !== null);
    return () => onConfirmingChange(false);
  }, [deleting, onConfirmingChange]);

  // The tree's columns, fetched fresh for the Add menu.
  const version = useColumnSettingsVersion();
  useEffect(() => {
    refreshTreeColumns().catch((err) => console.warn("[columns] refreshing tree columns failed", err));
  }, []);
  const treeColumns = getTreeColumns(view.key);
  const notShown = treeColumns.filter((c) => !rows.some((r) => r.key === c.id));

  // `version`: a column deleted from the tree is no longer one of them.
  const savedCustom = useMemo(() => listCustomColumns(view.key, saved), [view.key, saved, version]);
  const savedThenByBuiltin = useMemo(() => builtinThenByOverrides(view, saved), [view, saved]);
  const savedExprs = new Map(savedCustom.map((c) => [c.id, c.expr.trim()]));
  const savedThenBy = new Map([
    ...savedCustom.map((c): [string, string] => [c.id, c.thenBy?.trim() ?? ""]),
    ...shownBuiltins(view).map((c): [string, string] => [c.key, saved.thenBy?.[c.key]?.trim() ?? c.thenBy ?? ""]),
  ]);
  // Anything that changes what's fetched (not order/visibility/titles).
  const refetches = layoutChangesCache(view, savedCustom, rowsCustom(rows), savedThenByBuiltin, builtinThenBy(rows));
  // Columns kept in this browser that Save will share with the tree.
  const toShare = canShare ? rows.filter((r) => !r.builtin && !r.tree && r.expr.trim() !== "") : [];
  const sharesOld = toShare.some((r) => savedExprs.has(r.key));

  // What the list falls back to after a column's own value and its "Then
  // sort by": the view's default order, by column name. A key is named by
  // the shown column that sorts by it (People's surname and given name are
  // both Name's), else by the column it starts.
  const defaultOrderNames = [
    ...new Set(
      defaultOrderBy(view).flatMap((o) => {
        const c =
          view.columns.find((col) => !col.hidden && (primarySortKeys(view, col) ?? []).includes(o.column)) ??
          sortColumnFor(view, o.column);
        return c ? [c.literalLabel ? c.label : t(c.label)] : [];
      }),
    ),
  ];

  function update(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setFormError(null);
  }

  function toggle(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function move(from: number, to: number) {
    setRows((prev) => {
      const next = [...prev];
      const [row] = next.splice(from, 1);
      next.splice(to, 0, row);
      return next;
    });
  }

  function emptyRow(): Row {
    return {
      key: newCustomColumnId(), builtin: null, tree: false, expr: "", title: "", thenBy: "", thenByCustom: false, visible: true,
      error: null, thenByError: null,
    };
  }

  function addColumn() {
    const row = emptyRow();
    setRows((prev) => [...prev, row]);
    setOpen((prev) => new Set(prev).add(row.key));
  }

  function addTreeColumn(column: TreeColumn) {
    setRows((prev) => [...prev, customRow(namespace, view.key, column, true)]);
  }

  /** A new column with `row`'s value, title and "Then sort by", for the
   * user to change, just after it; `row` itself is hidden. */
  function duplicate(row: Row) {
    const copy: Row = {
      ...emptyRow(),
      expr: row.expr,
      title: t("{name} (copy)").replace("{name}", rowName(row)),
      thenBy: row.thenBy,
      thenByCustom: row.thenByCustom,
    };
    setRows((prev) => {
      const next = prev.map((r) => (r.key === row.key ? { ...r, visible: false } : r));
      next.splice(next.findIndex((r) => r.key === row.key) + 1, 0, copy);
      return next;
    });
    setOpen((prev) => {
      const next = new Set(prev);
      next.delete(row.key);
      next.add(copy.key);
      return next;
    });
    setFormError(null);
  }

  /** Writes new and changed columns to the tree, one at a time; the rows
   * as they then stand (columns just shared marked so). A failed write
   * stops there: what was written stays, and the rest are left as they
   * were, so saving again doesn't add a column twice. */
  async function writeTreeColumns(checked: Row[]): Promise<{ rows: Row[]; error: string | null }> {
    if (!canShare) return { rows: checked, error: null };
    const columns = [...getTreeColumns()];
    const result: Row[] = [];
    let error: string | null = null;
    for (const r of checked) {
      if (r.builtin || error !== null) {
        result.push(r);
        continue;
      }
      const def = rowColumn(r);
      try {
        if (r.tree) {
          const index = columns.findIndex((c) => c.id === r.key);
          const before = columns[index];
          if (before?.handle && !sameDefinition(before, def)) {
            const next: TreeColumn = { ...def, view: view.key, handle: before.handle };
            await saveTreeColumn(before.handle, next);
            columns[index] = next;
          }
          result.push(r);
        } else {
          const next: TreeColumn = { ...def, view: view.key };
          next.handle = await uploadTreeColumn(next);
          columns.push(next);
          result.push({ ...r, tree: true });
        }
      } catch (err) {
        error = `${def.title || def.expr}: ${err instanceof Error ? err.message : String(err)}`;
        result.push(r);
      }
    }
    setTreeColumns(columns);
    return { rows: result, error };
  }

  async function save() {
    // Blank new rows are just dropped.
    const kept = rows.filter((r) => r.builtin || r.expr.trim() !== "");
    if (!kept.some((r) => r.visible)) {
      setFormError(t("At least one column has to stay visible."));
      return;
    }
    const naming = namingProblem(view, kept, treeColumns);
    if (naming) {
      setFormError(naming);
      return;
    }
    setSaving(true);
    try {
      // Only expressions that are new, edited, or failed before are checked.
      const token = await getToken();
      // A "then by" has to be one sortable value: not a record, a list or
      // a type. Checked against the server only when new or changed.
      const checkThenBy = async (thenBy: string, before: string, broken: boolean): Promise<string | null> => {
        if (!thenBy) return null;
        const structured = structuredValueError(namespace, thenBy);
        if (structured) return structured;
        if (customSortKeys(namespace, thenBy) === null) return t("Types such as an event's type can't be sorted.");
        if (thenBy === before && !broken) return null;
        return testGoqlSelect(view, token, thenBy);
      };
      const checked = await Promise.all(
        kept.map(async (r) => {
          const broken = !!brokenMessage(view.key, r.key);
          const thenByError = await checkThenBy(r.thenBy.trim(), savedThenBy.get(r.key) ?? "", broken);
          if (r.builtin) return { ...r, thenByError };
          const expr = r.expr.trim();
          const structured = structuredValueError(namespace, expr);
          if (structured) return { ...r, error: structured, thenByError };
          if (savedExprs.get(r.key) === expr && !broken) return { ...r, error: null, thenByError };
          return { ...r, error: await testGoqlSelect(view, token, expr), thenByError };
        }),
      );
      setRows(checked);
      const failed = checked.filter((r) => r.error || r.thenByError);
      if (failed.length > 0) {
        setOpen((prev) => new Set([...prev, ...failed.map((r) => r.key)]));
        return;
      }
      const written = await writeTreeColumns(checked);
      clearBroken(view.key);
      setColumnLayout(view.key, layoutFromRows(view, written.rows));
      if (written.error) {
        // What was written is saved; the dialog stays open on the rest.
        setRows(written.rows);
        setFormError(`${t("Couldn't save a column to the tree")}: ${written.error}`);
        getViewStore(view.key).applyColumnChange().catch(() => {});
        return;
      }
      onClose();
      getViewStore(view.key).applyColumnChange().catch((err) => {
        console.error(`[${view.label}] applying column settings failed`, err);
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        {t("Drag to reorder, untick to hide. Click a column to change its title, its value or how it sorts.")}{" "}
        {t("Which columns this list shows, and their order, are saved in this browser.")}
        {!canShare && <> {t("Columns you add are kept in this browser.")}</>}
      </Text>
      <div style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: "var(--mantine-radius-sm)" }}>
        <SortableList
          keys={rows.map((r) => r.key)}
          onMove={move}
          gap={0}
          renderItem={(index, grip) => {
            const row = rows[index];
            const isOpen = open.has(row.key);
            const sortable = rowSortable(view, namespace, row);
            const thenRow = thenByRow(rows, row);
            const thenName = row.thenBy.trim() ? (thenRow ? rowName(thenRow) : row.thenBy.trim()) : null;
            const order = [...new Set([rowName(row), ...(thenName ? [thenName] : []), ...defaultOrderNames])];
            const orderText = order.join(`, ${t("then")} `);
            const treeBefore = row.tree ? treeColumns.find((c) => c.id === row.key) : undefined;
            return (
              <div style={{ borderTop: index === 0 ? undefined : "1px solid var(--mantine-color-default-border)" }}>
                <Group gap="xs" wrap="nowrap" px={6}>
                  {grip}
                  <Tooltip label={row.visible ? t("Hide this column") : t("Show this column")} openDelay={400}>
                    <Checkbox
                      checked={row.visible}
                      onChange={(e) => update(row.key, { visible: e.currentTarget.checked })}
                      aria-label={row.visible ? t("Hide this column") : t("Show this column")}
                    />
                  </Tooltip>
                  <UnstyledButton
                    onClick={() => toggle(row.key)}
                    aria-expanded={isOpen}
                    style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10, padding: "7px 4px" }}
                  >
                    <Text size="sm" fw={500} c={row.visible ? undefined : "dimmed"} style={{ flexShrink: 0 }}>
                      {rowName(row)}
                    </Text>
                    {row.error || row.thenByError ? (
                      <Text size="xs" c="red" style={{ flex: 1 }}>{t("Needs fixing")}</Text>
                    ) : (
                      <Text size="xs" c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
                        {sortable ? t("Sorts by {order}").replace("{order}", orderText) : t("Can't be sorted")}
                      </Text>
                    )}
                    <svg
                      width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"
                      style={{ flexShrink: 0, opacity: 0.6, transform: isOpen ? "rotate(180deg)" : undefined }}
                    >
                      <path d="M4 5.5l3 3 3-3" />
                    </svg>
                  </UnstyledButton>
                </Group>
                {isOpen && (
                  <ColumnDetails
                    view={view}
                    row={row}
                    rows={rows}
                    namespace={namespace}
                    sortable={sortable}
                    orderText={orderText}
                    readOnly={row.tree && !canShare}
                    editsTree={!!treeBefore && !sameDefinition(treeBefore, rowColumn(row))}
                    onChange={(patch) => update(row.key, patch)}
                    onDuplicate={() => duplicate(row)}
                    onRemove={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                    onDelete={
                      canDelete && treeBefore?.handle
                        ? () => setDeleting({ column: { ...treeBefore, handle: treeBefore.handle! }, row, index })
                        : undefined
                    }
                  />
                )}
              </div>
            );
          }}
        />
      </div>
      <Group justify="space-between">
        {notShown.length === 0 ? (
          <Button variant="light" size="xs" onClick={addColumn}>{t("Add column")}</Button>
        ) : (
          <Menu position="bottom-start" withinPortal>
            <Menu.Target>
              <Button variant="light" size="xs">{t("Add column")}</Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={addColumn}>{t("New column…")}</Menu.Item>
              <Menu.Divider />
              <Menu.Label>{t("This tree's columns")}</Menu.Label>
              {notShown.map((c) => (
                <Menu.Item key={c.id} onClick={() => addTreeColumn(c)}>
                  <Text size="sm">{c.title?.trim() || c.expr}</Text>
                  {c.title?.trim() && <Text size="xs" c="dimmed" ff="monospace">{c.expr}</Text>}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        )}
        <Tooltip
          label={t("Shows only the built-in columns, sorted as they first were. The tree's columns stay in the tree: add them back with Add column.")}
          openDelay={400}
          multiline
          w={300}
        >
          <Button
            variant="subtle"
            color="gray"
            size="xs"
            onClick={() => {
              setRows(defaultRows(view));
              setOpen(new Set());
              setFormError(null);
            }}
          >
            {t("Reset to defaults")}
          </Button>
        </Tooltip>
      </Group>
      {sharesOld && (
        <Text size="xs" c="dimmed">
          {t("Columns made in this browser before columns were shared will be added to the tree, for everyone, when you save.")}
        </Text>
      )}
      {refetches && (
        <Text size="xs" c="dimmed">
          {t("Saving reloads this list from the server to fetch the changed columns; on a large tree that takes a while.")}
        </Text>
      )}
      {formError && <Alert color="red" variant="light">{formError}</Alert>}
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>{t("Cancel")}</Button>
        <Button onClick={save} loading={saving}>{t("Save")}</Button>
      </Group>
      {deleting && (
        <DeleteTreeColumnDialog
          column={deleting.column}
          onClose={() => setDeleting(null)}
          onDeleted={() => setRows((prev) => prev.filter((r) => r.key !== deleting.row.key))}
          onRestored={() =>
            setRows((prev) =>
              prev.some((r) => r.key === deleting.row.key)
                ? prev
                : [...prev.slice(0, deleting.index), deleting.row, ...prev.slice(deleting.index)],
            )
          }
        />
      )}
    </Stack>
  );
}

/** An opened row: the column's title, value and "Then sort by", and what
 * can be done with it. */
function ColumnDetails({
  view,
  row,
  rows,
  namespace,
  sortable,
  orderText,
  readOnly,
  editsTree,
  onChange,
  onDuplicate,
  onRemove,
  onDelete,
}: {
  view: ViewConfig;
  row: Row;
  rows: Row[];
  namespace: string;
  sortable: boolean;
  /** The whole order a header click gives, in words. */
  orderText: string;
  /** A tree column this user can't change: shown, not editable. */
  readOnly: boolean;
  /** A tree column whose definition this Save changes for everyone. */
  editsTree: boolean;
  onChange: (patch: Partial<Row>) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  /** Deletes a tree column for everyone; absent when this user can't. */
  onDelete?: () => void;
}) {
  const exprRef = useRef<HTMLInputElement>(null);
  const completion = useGoqlCompletion({
    env: LIST_ENV_NAMES,
    value: row.expr,
    setValue: (expr) => onChange({ expr, error: null }),
    fieldRef: exprRef,
    locate: (value) => ({ namespace, source: value, offset: 0 }),
  });
  const untracked = useMemo(
    () => !row.builtin && row.expr.trim() !== "" && expressionDependencies(namespace, row.expr).untracked,
    [namespace, row.builtin, row.expr],
  );
  const builtin = row.builtin !== null;
  const titleLabel = t("Title");
  const valueLabel = t("Value (GOQL)");

  // "Then sort by" choices: nothing more, another column's value (one
  // that can be sorted, once per value), or a GOQL expression.
  const seen = new Set<string>();
  const choices = [
    { value: NONE, label: t("Nothing more") },
    ...rows.flatMap((o) => {
      const expr = o.expr.trim();
      if (o.key === row.key || expr === "" || seen.has(expr) || !rowSortable(view, namespace, o)) return [];
      seen.add(expr);
      return [{ value: o.key, label: rowName(o) }];
    }),
    { value: CUSTOM, label: t("Custom expression…") },
  ];
  const thenRow = thenByRow(rows, row);
  const choice = row.thenByCustom || (row.thenBy.trim() && !choices.some((c) => c.value === thenRow?.key))
    ? CUSTOM
    : row.thenBy.trim() ? thenRow!.key : NONE;

  return (
    <Stack gap="sm" pl={56} pr="sm" pb="md" pt={4}>
      <Group gap="sm" align="flex-start" grow wrap="nowrap">
        {builtin ? (
          <Stack gap={4}>
            <Text size="sm" fw={500}>{titleLabel}</Text>
            <Text size="sm">{rowName(row)}</Text>
          </Stack>
        ) : (
          <TextInput
            size="sm"
            label={titleLabel}
            placeholder={row.expr.trim() || t("Optional")}
            readOnly={readOnly}
            value={row.title}
            onChange={(e) => onChange({ title: e.currentTarget.value })}
          />
        )}
        {builtin ? (
          <Stack gap={4} style={{ minWidth: 0 }}>
            <Text size="sm" fw={500}>{valueLabel}</Text>
            <Text size="sm" c="dimmed" ff="monospace" truncate>{row.expr}</Text>
          </Stack>
        ) : (
          <Combobox store={completion.combobox} onOptionSubmit={completion.accept} position="bottom-start" width={320} withinPortal zIndex={COMPLETION_Z_INDEX}>
            <Combobox.Target withKeyboardNavigation={false}>
              <TextInput
                ref={exprRef}
                size="sm"
                ff="monospace"
                label={valueLabel}
                placeholder={`${t("e.g. birth.place.title")} · ${t("<Tab> completes")}`}
                spellCheck={false}
                value={row.expr}
                readOnly={readOnly}
                error={row.error ?? undefined}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  onChange({ expr: value, error: null });
                  completion.handleChange(value, e.currentTarget.selectionStart ?? value.length);
                }}
                onKeyDown={(e) => {
                  completion.handleKeyDown(e);
                }}
                onBlur={completion.close}
                data-mantine-stop-propagation
              />
            </Combobox.Target>
            <GoqlCompletionDropdown completions={completion.completions} />
          </Combobox>
        )}
      </Group>
      {builtin && (
        <Text size="xs" c="dimmed">
          {t("A built-in column's title and value stay as they are. To change them, duplicate it: the copy is yours to edit, and this one is hidden.")}
        </Text>
      )}
      {readOnly && (
        <Text size="xs" c="dimmed">
          {t("Only editors can change this column. Duplicate it to make a copy of your own.")}
        </Text>
      )}
      {editsTree && (
        <Text size="xs" c="dimmed">
          {t("This column is shared with the tree: your change applies to everyone who shows it.")}
        </Text>
      )}
      {untracked && (
        <Text size="xs" c="dimmed">
          {t("Reads records this list can't watch (references from other records, or a link inside the condition). After those are edited, this column can stay out of date, even after reloading the page, until the list is next fetched from the server: when you search, sort or save columns, or when this record changes.")}
        </Text>
      )}
      <Stack gap={6} p="sm" style={{ background: "var(--mantine-color-default-hover)", borderRadius: "var(--mantine-radius-sm)" }}>
        {sortable ? (
          <>
            <Group gap="sm" align="flex-start" wrap="nowrap">
              <Select
                size="sm"
                label={t("Then sort by")}
                data={choices}
                value={choice}
                allowDeselect={false}
                disabled={readOnly}
                error={choice !== CUSTOM ? row.thenByError ?? undefined : undefined}
                onChange={(value) => {
                  if (value === NONE) onChange({ thenBy: "", thenByCustom: false, thenByError: null });
                  else if (value === CUSTOM) onChange({ thenByCustom: true, thenByError: null });
                  else {
                    const other = rows.find((o) => o.key === value);
                    if (other) onChange({ thenBy: other.expr.trim(), thenByCustom: false, thenByError: null });
                  }
                }}
                style={{ width: 240, flexShrink: 0 }}
              />
              {choice === CUSTOM && (
                <ThenByField row={row} namespace={namespace} readOnly={readOnly} onChange={onChange} />
              )}
            </Group>
            <Text size="xs" c="dimmed">
              {t("Clicking this column's header sorts the list by the column, then rows with the same value by this.")}
              {builtin && <> {t("For a built-in column, this is kept in this browser.")}</>}
            </Text>
            <Text size="sm">
              <Text span c="dimmed" size="sm">{t("Full order")}:</Text> {orderText}
            </Text>
          </>
        ) : (
          <Text size="sm" c="dimmed">{t("Types such as an event's type can't be sorted.")}</Text>
        )}
      </Stack>
      <Group gap="xs">
        <Button variant="subtle" size="xs" onClick={onDuplicate} disabled={row.expr.trim() === ""}>
          {t("Duplicate as a new column")}
        </Button>
        {!builtin && (
          <Button variant="subtle" color="red" size="xs" onClick={onRemove}>
            {row.tree ? t("Remove from this list (it stays in the tree)") : t("Remove this column")}
          </Button>
        )}
        {onDelete && (
          <Button variant="subtle" color="red" size="xs" onClick={onDelete}>{t("Delete from the tree…")}</Button>
        )}
      </Group>
    </Stack>
  );
}

/** The "Then sort by" GOQL box, for "Custom expression…": with Tab
 * completion like the value box. */
function ThenByField({
  row,
  namespace,
  readOnly,
  onChange,
}: {
  row: Row;
  namespace: string;
  readOnly: boolean;
  onChange: (patch: Partial<Row>) => void;
}) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const completion = useGoqlCompletion({
    env: LIST_ENV_NAMES,
    value: row.thenBy,
    setValue: (thenBy) => onChange({ thenBy, thenByError: null }),
    fieldRef,
    locate: (value) => ({ namespace, source: value, offset: 0 }),
  });
  return (
    <Combobox store={completion.combobox} onOptionSubmit={completion.accept} position="bottom-start" width={320} withinPortal zIndex={COMPLETION_Z_INDEX}>
      <Combobox.Target withKeyboardNavigation={false}>
        <TextInput
          ref={fieldRef}
          size="sm"
          ff="monospace"
          label={t("GOQL expression")}
          placeholder={`${t("e.g. birth.date")} · ${t("<Tab> completes")}`}
          spellCheck={false}
          value={row.thenBy}
          readOnly={readOnly}
          error={row.thenByError ?? undefined}
          onChange={(e) => {
            const value = e.currentTarget.value;
            onChange({ thenBy: value, thenByError: null });
            completion.handleChange(value, e.currentTarget.selectionStart ?? value.length);
          }}
          onKeyDown={(e) => {
            completion.handleKeyDown(e);
          }}
          onBlur={completion.close}
          data-mantine-stop-propagation
          style={{ flex: 1, minWidth: 0 }}
        />
      </Combobox.Target>
      <GoqlCompletionDropdown completions={completion.completions} />
    </Combobox>
  );
}
