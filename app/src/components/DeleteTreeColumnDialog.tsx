// Confirms deleting a shared column from the tree, for everyone (the Columns
// dialog's "Delete from the tree…"), naming the custom rules that use it:
// those stop working without it. Afterwards an Undo notice puts it back.
import { useEffect, useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text } from "@mantine/core";
import type { TreeColumn } from "../store/columnSettings";
import { refreshCustomRules } from "../store/customRuleMedia";
import { usesColumn } from "../store/goqlColumnRefs";
import { deleteTreeColumn, refreshTreeColumns } from "../store/treeColumnMedia";
import { viewForNamespace } from "../store/views";
import { t } from "../i18n/i18n";
import { tNodes } from "../i18n/tNodes";
import { showUndoNotice } from "./undoNotice";

export function DeleteTreeColumnDialog({
  column,
  onClose,
  onDeleted,
  onRestored,
}: {
  column: TreeColumn & { handle: string };
  onClose: () => void;
  onDeleted: () => void;
  onRestored: () => void;
}) {
  const name = column.title?.trim() || column.expr;
  // The rules that use it; null while looking, "unknown" if that failed.
  const [rules, setRules] = useState<string[] | "unknown" | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    refreshCustomRules().then(
      (all) => {
        if (!current) return;
        setRules(
          all
            .filter((r) => viewForNamespace(r.namespace).key === column.view && usesColumn(r.whereExpr, column.view, column.id))
            .map((r) => r.name),
        );
      },
      (err) => {
        console.warn("[columns] looking for rules that use a column failed", err);
        if (current) setRules("unknown");
      },
    );
    return () => {
      current = false;
    };
  }, [column.view, column.id]);

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      const transaction = await deleteTreeColumn(column.handle);
      onDeleted();
      onClose();
      if (transaction.length > 0) {
        showUndoNotice({
          message: t("Deleted {name}.").replace("{name}", name),
          transaction,
          undoMessage: `Undo: delete column ${name}`,
          undoneMessage: t("Restored {name}.").replace("{name}", name),
          conflictMessage: t("Something linked to it was changed since the delete, so it wasn't restored."),
          onUndone: () => {
            refreshTreeColumns().then(onRestored, (err) => console.warn("[columns] refreshing tree columns failed", err));
          },
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDeleting(false);
    }
  }

  return (
    <Modal opened onClose={onClose} title={t("Delete this column from the tree?")}>
      <Stack gap="md">
        <Text size="sm">
          {tNodes("This deletes the column {name} for everyone on this tree, and takes it out of their lists. The records it shows aren't changed.", {
            name: <b>{name}</b>,
          })}{" "}
          {t("You can undo this right after, or later from View > Trash.")}
        </Text>
        {Array.isArray(rules) && rules.length > 0 && (
          <Alert color="yellow" variant="light">
            {t("These custom rules use it and will stop working: {rules}").replace("{rules}", () => rules.join(", "))}
          </Alert>
        )}
        {rules === "unknown" && (
          <Alert color="yellow" variant="light">
            {t("Couldn't check whether any custom rules use it. Any that do will stop working.")}
          </Alert>
        )}
        {error && <Alert color="red" title={t("Could not delete")}>{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={deleting}>{t("Cancel")}</Button>
          <Button color="red" onClick={handleDelete} loading={deleting} disabled={rules === null}>{t("Delete")}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
