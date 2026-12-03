import { useState, useSyncExternalStore } from "react";
import { Avatar, Badge, Button, Group, Loader, Modal, ScrollArea, Stack, Text, UnstyledButton } from "@mantine/core";
import { getToken } from "../../auth/auth";
import { fetchObjectHistory, objClassFor, type ObjectChange } from "../../store/historyApi";
import { diffObjects, formatDiffValue, summarizeDiffPaths, type DiffRow, type DiffValueOptions } from "../../store/historyDiff";
import { formatDisplayDate } from "../../store/placeIndex";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { formatChange, formatChangeTitle } from "../../store/views";
import { colorForUsername, initialsFor } from "../../store/userAvatar";
import { displayName, getUserDirectoryVersion, subscribeUserDirectory } from "../../store/userDirectory";
import type { ObjectDetail } from "../../store/objectDetail";
import type { ViewConfig } from "../../store/views";
import { ViewButton } from "./ViewButton";
import { UndoChangeModal } from "./UndoChangeModal";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { t } from "../../i18n/i18n";

const PAGE_SIZE = 10;

function transTypeLabel(transType: number): string {
  if (transType === 0) return t("Added");
  if (transType === 2) return t("Deleted");
  return t("Updated");
}

function transTypeColor(transType: number): string {
  if (transType === 0) return "green";
  if (transType === 2) return "red";
  return "blue";
}

/** The record's last-changed time from before its logged history begins, or
 * null when the log already reaches back to its creation (oldest entry is
 * an add) or isn't fully loaded yet. Imports are batch transactions, which
 * Gramps doesn't write to the change log at all, so an imported record has
 * no "Added" entry; its `change` field still holds the date from the
 * imported file (Gramps XML keeps each record's own `change` attribute) or,
 * failing that, the import time. With no log entries the record's current
 * `change` is that date; otherwise the current value is the latest edit's,
 * so the oldest logged update's before-copy carries the earlier one. */
export function preHistoryChange(
  changes: ObjectChange[],
  count: number,
  currentChange: unknown
): number | null {
  if (changes.length < count) return null;
  let value: unknown = currentChange;
  if (changes.length > 0) {
    const oldest = changes[changes.length - 1];
    if (oldest.trans_type !== 1) return null;
    value = oldest.old_data?.change;
  }
  return typeof value === "number" && value > 0 ? value : null;
}

const DIFF_VALUE_OPTIONS: DiffValueOptions = {
  formatDate: (date) => formatDisplayDate(date as unknown as GrampsDate),
  translate: t,
};

/** "View history" button + its two dialogs, shown on RelatedPanel beside
 * VisualButtons -- a way of *looking at* the record (who changed it, when),
 * not an action on it, so it lives in that row rather than the header's
 * action Group with DeleteButton/EditButton.
 *
 * Self-gated on objClassFor(view): renders nothing for app-level constructs
 * layered on Note/Media (Topics, Story, Generated items) that aren't plain
 * edited records -- see historyApi.ts's VIEW_KEY_TO_OBJ_CLASS doc comment.
 * No permission check beyond that: gramps-web-api's object-history endpoint
 * requires only PERM_VIEW_PRIVATE, the same base permission RelatedPanel
 * already assumes to be showing this record's data at all.
 *
 * Two-step reveal, not an inline expanded diff per row: the list shows
 * who/when/what-type for a bounded page of changes, and clicking a row
 * opens a second Modal with the actual field-level before/after -- the same
 * drill-down shape used elsewhere in this app (a click always promotes to
 * more detail, the list itself stays compact).
 *
 * For people who may change data, each row also has Undo: it takes back
 * the whole change that row was part of, any change in the list, not only
 * the latest, as long as nothing changed its records since (see
 * UndoChangeModal.tsx and store/historyUndo.ts). */
export function HistoryButton({ view, detail }: { view: ViewConfig; detail: ObjectDetail }) {
  const objClass = objClassFor(view);
  const [open, setOpen] = useState(false);
  const [changes, setChanges] = useState<ObjectChange[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ObjectChange | null>(null);
  const [undoing, setUndoing] = useState<number | null>(null);
  const mayUndo = canChangeData();

  // Re-renders once the background user-directory load resolves, same as
  // ChatBubble.tsx -- displayName() below would otherwise be stuck showing
  // the raw username for entries rendered before it finishes.
  useSyncExternalStore(subscribeUserDirectory, getUserDirectoryVersion);

  if (!objClass) return null;

  // Only meaningful once a load has finished -- before that, changes/count
  // are the reset [] / 0 and would read as "no history".
  const earlier = loading || error ? null : preHistoryChange(changes, count, detail.change);

  async function loadPage(nextPage: number) {
    setLoading(true);
    setError(null);
    try {
      const token = await getToken();
      const result = await fetchObjectHistory(token, objClass as string, detail.handle, {
        page: nextPage,
        pagesize: PAGE_SIZE,
      });
      setChanges((prev) => (nextPage === 1 ? result.changes : [...prev, ...result.changes]));
      setCount(result.count);
      setPage(nextPage);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setLoading(false);
    }
  }

  function openHistory() {
    setOpen(true);
    setChanges([]);
    setCount(0);
    setSelected(null);
    loadPage(1);
  }

  return (
    <>
      {/* A Group, not a bare ViewButton -- RelatedPanel's Stack around this
          row defaults to align="stretch", which would otherwise stretch a
          direct button child to the pane's full width (see the Topic
          "View" button's own comment for the same fix). */}
      <Group gap="xs">
        <ViewButton label={t("History")} onClick={openHistory} color="gray" />
      </Group>
      <Modal opened={open} onClose={() => setOpen(false)} title={t("History")} size="lg">
        <Stack gap="xs">
          {error && (
            <Text size="sm" c="red">
              {error}
            </Text>
          )}
          {changes.length === 0 && !loading && !error && !earlier && (
            <Text size="sm" c="dimmed">
              {t("No changes recorded yet.")}
            </Text>
          )}
          <ScrollArea.Autosize mah={420}>
            <Stack gap={4}>
              {changes.map((change) => {
                const username = change.connection?.user?.name ?? null;
                // Only for updates -- an add/delete's diff is every field
                // at once (trans_type 0/2 in diffObjects' doc comment), so
                // a path preview there would just dump the whole object's
                // field list rather than hint at anything specific; the
                // Added/Deleted badge already says what happened.
                const pathSummary =
                  change.trans_type === 1 ? summarizeDiffPaths(diffObjects(change.old_data, change.new_data)) : "";
                const transactionId = change.transaction_id;
                return (
                  <Group key={`${change.transaction_id ?? "x"}-${change.id}-${change.timestamp}`} gap={4} wrap="nowrap">
                    <UnstyledButton
                      onClick={() => setSelected(change)}
                      p="xs"
                      style={{ borderRadius: 4, flex: 1, minWidth: 0 }}
                    >
                      <Group gap="sm" wrap="nowrap">
                        <Avatar
                          radius="xl"
                          size="sm"
                          color={username ? colorForUsername(username) : undefined}
                          variant="filled"
                        >
                          {username ? initialsFor(displayName(username)) : "?"}
                        </Avatar>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <Text size="sm" truncate>
                            {username ? displayName(username) : t("Unknown user")}
                          </Text>
                          <Text size="xs" c="dimmed" title={formatChangeTitle(change.timestamp)}>
                            {formatChange(change.timestamp)}
                          </Text>
                          {pathSummary && (
                            <Text size="xs" c="dimmed" ff="monospace" truncate title={pathSummary}>
                              {pathSummary}
                            </Text>
                          )}
                        </div>
                        <Badge variant="light" color={transTypeColor(change.trans_type)}>
                          {transTypeLabel(change.trans_type)}
                        </Badge>
                      </Group>
                    </UnstyledButton>
                    {mayUndo && transactionId != null && (
                      <Button variant="subtle" size="compact-xs" onClick={() => setUndoing(transactionId)}>
                        {t("Undo")}
                      </Button>
                    )}
                  </Group>
                );
              })}
              {earlier && (
                // Not a logged change: no user, no diff to open, so a plain
                // row rather than an UnstyledButton, with a neutral avatar.
                <Group gap="sm" wrap="nowrap" p="xs">
                  <Avatar radius="xl" size="sm" color="gray" variant="light">
                    {/* An arrow up out of a tray -- the usual "upload" symbol,
                        since imported data is uploaded to the tree. */}
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 15V3" />
                      <path d="M7 8l5-5 5 5" />
                      <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
                    </svg>
                  </Avatar>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Text size="sm">{t("Last changed before Gramps Connect history began")}</Text>
                    <Text size="xs" c="dimmed" title={formatChangeTitle(earlier)}>
                      {formatChangeTitle(earlier)} ({formatChange(earlier)})
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t("From imported data, or the time it was imported if the file had no date.")}
                    </Text>
                  </div>
                </Group>
              )}
            </Stack>
          </ScrollArea.Autosize>
          <Group justify="space-between" wrap="nowrap">
            {loading ? <Loader size="xs" /> : <div />}
            {changes.length < count && (
              <Button variant="subtle" size="xs" onClick={() => loadPage(page + 1)} loading={loading}>
                {t("Load more")}
              </Button>
            )}
          </Group>
        </Stack>
      </Modal>
      <HistoryDiffModal change={selected} onClose={() => setSelected(null)} />
      <UndoChangeModal transactionId={undoing} onClose={() => setUndoing(null)} onUndone={() => void loadPage(1)} />
    </>
  );
}

function HistoryDiffModal({ change, onClose }: { change: ObjectChange | null; onClose: () => void }) {
  const rows: DiffRow[] = change ? diffObjects(change.old_data, change.new_data) : [];
  return (
    <Modal opened={!!change} onClose={onClose} title={t("What changed")} size="lg">
      {change && (
        <Stack gap="xs">
          {change.trans_type === 0 && (
            <Text size="sm" c="dimmed">
              {t("Record created.")}
            </Text>
          )}
          {change.trans_type === 2 && (
            <Text size="sm" c="dimmed">
              {t("Record deleted.")}
            </Text>
          )}
          {rows.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("No field changes recorded.")}
            </Text>
          ) : (
            <ScrollArea.Autosize mah={420}>
              <Stack gap={6}>
                {rows.map((row) => (
                  <div key={row.path}>
                    <Text size="xs" c="dimmed" ff="monospace">
                      {row.path}
                    </Text>
                    <Group gap="xs" wrap="nowrap">
                      <Text size="sm" c="red" td="line-through" style={{ wordBreak: "break-word" }}>
                        {formatDiffValue(row.before, DIFF_VALUE_OPTIONS)}
                      </Text>
                      <Text size="sm">{"→"}</Text>
                      <Text size="sm" c="teal" style={{ wordBreak: "break-word" }}>
                        {formatDiffValue(row.after, DIFF_VALUE_OPTIONS)}
                      </Text>
                    </Group>
                  </div>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          )}
        </Stack>
      )}
    </Modal>
  );
}
