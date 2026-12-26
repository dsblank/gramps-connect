// "Undo this change" from a record's History (HistoryButton.tsx): shows
// what the whole change covered, says plainly when it can't be undone yet
// and why, and takes it back as one transaction (store/historyUndo.ts).
// Afterwards the usual Undo notice offers to put the change back again.
// View > Trash restores a deleted record with the same dialog (`restoring`),
// where later changes to the records around it needn't stop it (restore.ts).
import { useEffect, useState } from "react";
import { Alert, Button, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { getToken } from "../../auth/auth";
import { checkHistoryUndo, fetchHistoryUndo, type HistoryUndo, type UndoBlock } from "../../store/historyUndo";
import { planRestore } from "../../store/restore";
import { postTransaction, TransactionConflictError } from "../../store/transactionsApi";
import { formatChange, formatChangeTitle } from "../../store/views";
import { displayName } from "../../store/userDirectory";
import { showUndoNotice } from "../undoNotice";
import { t } from "../../i18n/i18n";

function list(names: string[], more = 0): string {
  const shown = names.join(", ");
  return more > 0 ? t("{names} and {count} more").replace("{names}", shown).replace("{count}", String(more)) : shown;
}

/** Why it can't be undone, in plain words. */
function blockText(block: UndoBlock): string {
  if (block.kind === "changed-since") {
    return t("This can't be undone yet: {records} changed after it. Undo those later changes first, newest first, or edit the records by hand.")
      .replace("{records}", list(block.records.slice(0, 5), block.records.length - 5));
  }
  if (block.kind === "missing") {
    return t("This can't be put back yet: it has links to {records}, deleted since. Restore that from View > Trash first.")
      .replace("{records}", list(block.records.slice(0, 5), block.records.length - 5));
  }
  return t("This can't be undone: it added {records}, and {from} now point at it. Undoing it would leave those links broken.")
    .replace("{records}", list(block.records.slice(0, 5), block.records.length - 5))
    .replace("{from}", list(block.linkedFrom, block.more));
}

export function UndoChangeModal({
  transactionId,
  restoring,
  onClose,
  onUndone,
  onPutBack,
}: {
  /** The change to undo; null keeps the dialog closed. */
  transactionId: number | null;
  /** Set by View > Trash: the deleted record this brings back, by name. */
  restoring?: string;
  onClose: () => void;
  onUndone?: () => void;
  /** The undo was itself undone, from its notice. */
  onPutBack?: () => void;
}) {
  const [undo, setUndo] = useState<HistoryUndo | null>(null);
  const [block, setBlock] = useState<UndoBlock | null>(null);
  const [notes, setNotes] = useState<{ kept: string[]; newIds: string[] }>({ kept: [], newIds: [] });
  const isRestore = restoring !== undefined;
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setUndo(null);
    setBlock(null);
    setError(null);
    setNotes({ kept: [], newIds: [] });
    if (transactionId === null) return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const token = await getToken();
        const found = await fetchHistoryUndo(token, transactionId);
        if (cancelled) return;
        if (!found || !found.items.length) {
          setError(t("This change can't be found in the tree's History anymore."));
          return;
        }
        setUndo(found);
        if (isRestore) {
          const plan = await planRestore(token, found);
          if (cancelled) return;
          setUndo(plan.undo);
          setBlock(plan.block);
          setNotes(plan);
          return;
        }
        const why = await checkHistoryUndo(token, found);
        if (!cancelled) setBlock(why);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transactionId, isRestore]);

  const name = restoring || undo?.description.trim() || t("this change");

  async function runUndo() {
    if (!undo) return;
    setSaving(true);
    setError(null);
    try {
      const undone = await postTransaction(undo.items, { undo: true, message: isRestore ? `Restore ${name}` : `Undo: ${undo.description || `change ${undo.id}`}` });
      onClose();
      onUndone?.();
      showUndoNotice({
        message: (isRestore ? t("Restored {name}.") : t("Undid \"{name}\".")).replace("{name}", name),
        transaction: undone,
        undoMessage: isRestore ? `Undo: Restore ${name}` : `Redo: ${undo.description || `change ${undo.id}`}`,
        undoneMessage: (isRestore ? t("{name} is back in the Trash.") : t("\"{name}\" is back.")).replace("{name}", name),
        conflictMessage: t("One of these records was changed since, so it wasn't put back."),
        onUndone: onPutBack,
      });
    } catch (err) {
      setError(
        err instanceof TransactionConflictError
          ? isRestore
            ? t("One of these records was changed just now, so nothing was restored. Try again.")
            : t("One of these records was changed just now, so nothing was undone. Open History again to see the latest.")
          : err instanceof Error ? err.message : String(err),
      );
    } finally {
      setSaving(false);
    }
  }

  const count = undo?.items.length ?? 0;
  return (
    <Modal opened={transactionId !== null} onClose={onClose} title={isRestore ? t("Restore a deleted record") : t("Undo a change")} size="md">
      <Stack gap="sm">
        {loading && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm" c="dimmed">{t("Checking the change…")}</Text>
          </Group>
        )}
        {undo && (
          <>
            <Text size="sm" fw={600}>{name}</Text>
            <Text size="xs" c="dimmed" title={formatChangeTitle(undo.timestamp)}>
              {(undo.user ? t("By {user}, {when}.").replace("{user}", displayName(undo.user)) : t("{when}.")).replace(
                "{when}",
                formatChange(undo.timestamp),
              )}
            </Text>
            <Text size="sm">
              {isRestore
                ? count === 1
                  ? t("Restore puts this record back in the tree.")
                  : t("Restore puts this record back in the tree, along with anything deleted with it and the links other records had to it ({count} records in all).").replace(
                      "{count}",
                      String(count),
                    )
                : count === 1
                ? t("Undo puts this record back as it was before the change.")
                : t("This change covered {count} records. Undo puts all of them back as they were before it, not only this one.").replace(
                    "{count}",
                    String(count),
                  )}
            </Text>
          </>
        )}
        {!block && notes.kept.length > 0 && (
          <Text size="sm">
            {t("Changed since the delete, and keeping those changes: {records}.")
              .replace("{records}", list(notes.kept.slice(0, 5), notes.kept.length - 5))}
          </Text>
        )}
        {!block && notes.newIds.length > 0 && (
          <Text size="sm">
            {t("Another record has the same Gramps ID now, so these get a new one: {records}.")
              .replace("{records}", list(notes.newIds.slice(0, 5), notes.newIds.length - 5))}
          </Text>
        )}
        {block && <Alert color="yellow" variant="light">{blockText(block)}</Alert>}
        {error && <Alert color="red" variant="light">{error}</Alert>}
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>{t("Cancel")}</Button>
          <Button onClick={() => void runUndo()} loading={saving} disabled={!undo || !!block || loading}>
            {isRestore ? t("Restore") : t("Undo")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
