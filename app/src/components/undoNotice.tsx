// The short notice after a change that can be taken back: what happened,
// and an Undo link right there (the design system's UndoNotice). Shown
// long enough to reach Undo; Undo reverses the change as one transaction.
import { Anchor, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { postTransaction, TransactionConflictError, type TransactionItem } from "../store/transactionsApi";
import { t } from "../i18n/i18n";

/** Long enough to reach Undo (Mantine's default 4 s isn't). */
const UNDO_NOTICE_MS = 12000;

/** The notice with an Undo link that runs `onUndo`: for a change that
 * never reached the server (e.g. unpinning cards on the Evidence Board). */
export function showUndoAction({ message, onUndo }: { message: string; onUndo: () => void | Promise<void> }): void {
  const id = notifications.show({
    color: "green",
    autoClose: UNDO_NOTICE_MS,
    message: (
      <Group gap="xs">
        <Text size="sm">{message}</Text>
        <Anchor
          component="button"
          size="sm"
          onClick={() => {
            notifications.hide(id);
            void onUndo();
          }}
        >
          {t("Undo")}
        </Anchor>
      </Group>
    ),
  });
}

export function showUndoNotice({
  message,
  transaction,
  undoMessage,
  undoneMessage,
  conflictMessage,
  onUndone,
}: {
  /** What was done, e.g. "Deleted Lincoln, Edward Baker." */
  message: string;
  /** The change to reverse, as the server recorded it. */
  transaction: TransactionItem[];
  /** The History entry for the undo. */
  undoMessage: string;
  /** Shown once the undo has gone through. */
  undoneMessage: string;
  /** Shown when someone changed one of the records in the meantime. */
  conflictMessage: string;
  onUndone?: () => void;
}): void {
  showUndoAction({
    message,
    onUndo: async () => {
      try {
        await postTransaction(transaction, { undo: true, message: undoMessage });
        onUndone?.();
        notifications.show({ color: "blue", message: undoneMessage });
      } catch (err) {
        notifications.show({
          color: "red",
          message: err instanceof TransactionConflictError
            ? conflictMessage
            : err instanceof Error ? err.message : String(err),
        });
      }
    },
  });
}
