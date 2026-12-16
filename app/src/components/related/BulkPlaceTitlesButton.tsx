import { useState, useSyncExternalStore } from "react";
import { Alert, Button, Group, Loader, Modal, ScrollArea, Stack, Table, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { useDisplayFormatVersion } from "../../store/placeIndex";
import { findPlaceTitleRebuilds, rebuildPlaceTitles, type PlaceTitleRebuild } from "../../store/placeTitleRebuild";
import { getViewStore } from "../../store/registry";
import { TransactionConflictError } from "../../store/transactionsApi";
import type { ViewConfig } from "../../store/views";
import { showUndoNotice } from "../undoNotice";
import { t } from "../../i18n/i18n";

/** How many changes the preview lists; the rest are counted. */
const PREVIEW_LIMIT = 500;

/** Beside BulkTagButton for selected places: give each one the stored
 * title the place format builds (store/placeTitleRebuild.ts), after a
 * preview, as one transaction with an Undo notice. */
export function BulkPlaceTitlesButton({ view, handles }: { view: ViewConfig; handles: string[] }) {
  const [opened, setOpened] = useState(false);
  if (view.key !== "place" || !canChangeData()) return null;
  return (
    <>
      <Button variant="default" size="xs" onClick={() => setOpened(true)}>
        {t("Titles")}
      </Button>
      {opened && <PlaceTitlesModal handles={handles} onClose={() => setOpened(false)} />}
    </>
  );
}

function PlaceTitlesModal({ handles, onClose }: { handles: string[]; onClose: () => void }) {
  // Recompute as the Places cache loads, and when the place format changes.
  const store = getViewStore("place");
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  useDisplayFormatVersion();
  const [saving, setSaving] = useState<PlaceTitleRebuild[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Frozen while saving, so the list doesn't shift as the cache refreshes.
  const rebuilds = saving ?? findPlaceTitleRebuilds(handles);
  const busy = saving !== null;

  async function apply(list: PlaceTitleRebuild[]) {
    setSaving(list);
    setError(null);
    const message = `Rebuild ${list.length} place titles`;
    try {
      const done = await rebuildPlaceTitles(list, message);
      store.requeryDebounced();
      onClose();
      if (done.changed === 0) return;
      showUndoNotice({
        message: done.changed === 1 ? t("Updated 1 place title.") : t("Updated {count} place titles.").replace("{count}", done.changed.toLocaleString()),
        transaction: done.transaction,
        undoMessage: `Undo: ${message}`,
        undoneMessage: t("Place titles put back."),
        conflictMessage: t("One of these places was changed since, so the titles weren't put back."),
        onUndone: () => store.requeryDebounced(),
      });
    } catch (err) {
      // One transaction: on an error nothing was changed.
      setError(err instanceof TransactionConflictError
        ? t("One of these places was changed by someone else just now, so nothing was saved. Try again.")
        : err instanceof Error ? err.message : String(err));
      setSaving(null);
    }
  }

  return (
    <Modal
      opened
      onClose={() => { if (!busy) onClose(); }}
      closeOnEscape={!busy}
      withCloseButton={!busy}
      title={t("Place titles")}
      size="xl"
    >
      <Stack gap="md">
        <Text size="sm">
          {t("Gives each selected place the title built from its name and the places it's inside, in the place format chosen in Preferences. Titles typed by hand are replaced too.")}
        </Text>
        {rebuilds === null ? (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm">{t("Loading places…")}</Text>
          </Group>
        ) : rebuilds.length === 0 ? (
          <Alert color="green">{t("Every selected place already has the built title.")}</Alert>
        ) : (
          <>
            <Text size="sm">
              {(rebuilds.length === 1 ? t("1 of {selected} selected places gets a new title:") : t("{count} of {selected} selected places get a new title:"))
                .replace("{count}", rebuilds.length.toLocaleString())
                .replace("{selected}", handles.length.toLocaleString())}
            </Text>
            <ScrollArea.Autosize mah={400}>
              <Table striped fz="xs" verticalSpacing={4}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t("ID")}</Table.Th>
                    <Table.Th>{t("Title now")}</Table.Th>
                    <Table.Th>{t("New title")}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rebuilds.slice(0, PREVIEW_LIMIT).map((r) => (
                    <Table.Tr key={r.handle}>
                      <Table.Td style={{ whiteSpace: "nowrap" }}>{r.grampsId}</Table.Td>
                      <Table.Td>
                        {r.from.trim() ? <Text size="xs" c="dimmed" td="line-through">{r.from}</Text>
                          : <Text size="xs" c="dimmed" fs="italic">{t("(none)")}</Text>}
                      </Table.Td>
                      <Table.Td>{r.to}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              {rebuilds.length > PREVIEW_LIMIT && (
                <Text size="xs" c="dimmed" mt={4}>
                  {t("…and %s more").replace("%s", (rebuilds.length - PREVIEW_LIMIT).toLocaleString())}
                </Text>
              )}
            </ScrollArea.Autosize>
            <Text size="xs" c="dimmed">
              {t("All of them are saved as one change, so Undo, or the History of any of these places, puts every title back.")}
            </Text>
          </>
        )}
        {error && (
          <Alert color="red" title={t("Could not update titles")}>
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={busy}>{t("Cancel")}</Button>
          <Button disabled={!rebuilds?.length} loading={busy} onClick={() => rebuilds && void apply(rebuilds)}>
            {(rebuilds?.length === 1 ? t("Update 1 title") : t("Update {count} titles")).replace("{count}", (rebuilds?.length ?? 0).toLocaleString())}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
