// Tools > Check Media Files... (issue #86): what Gramps' Media Verify tool
// checks, each problem with its fix (store/mediaCheck.ts). The checks run
// when the dialog opens, not before: finding missing files has the server
// look for every file. Fixes that need another dialog (Merge, Import Media)
// open on top of this one, and the checks run again when they're done.
import { useEffect, useMemo, useState } from "react";
import { Alert, Anchor, Badge, Button, Group, Loader, Modal, ScrollArea, Stack, Text, TextInput, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { getToken, hasPermissions } from "../auth/auth";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { openFilePicker } from "../store/addMedia";
import {
  changePaths, commonFolderPrefix, duplicateGroups, fetchMediaForCheck, isFullPath, planPathChange,
  undoPathChange, uploadMissingFile, WrongFileError, type MediaCheckRow, type PathChange,
} from "../store/mediaCheck";
import { listMissingMedia, type MissingMediaPage } from "../store/mediaImportApi";
import { getViewStore } from "../store/registry";
import { TransactionConflictError } from "../store/transactionsApi";
import { MEDIA_VIEW } from "../store/views";
import { formatHash } from "../hash";
import { t } from "../i18n/i18n";
import { ImportMediaDialog } from "./ImportMediaDialog";
import { MergeDialog } from "./related/MergeDialog";

/** Rows shown per list before "and N more". */
const SHOWN = 50;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function RecordLine({ row, onOpen }: { row: { handle: string; desc: string; path: string; grampsId?: string }; onOpen: (handle: string) => void }) {
  return (
    <div style={{ minWidth: 0, flex: 1 }}>
      <Anchor component="button" size="sm" fw={600} onClick={() => onOpen(row.handle)} style={{ textAlign: "left" }}>
        {row.desc || row.grampsId || row.path || t("(no title)")}
      </Anchor>
      <Text size="xs" c="dimmed" ff="monospace" style={{ wordBreak: "break-all" }}>{row.path || t("(no location)")}</Text>
    </div>
  );
}

export function MediaCheckDialog({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const [stage, setStage] = useState<"checking" | "ready" | "error">("checking");
  const [error, setError] = useState("");
  const [rows, setRows] = useState<MediaCheckRow[]>([]);
  const [missing, setMissing] = useState<MissingMediaPage>({ items: [], total: 0 });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [changing, setChanging] = useState(false);
  const [lastChange, setLastChange] = useState<{ change: PathChange; before: number; after: number } | null>(null);
  const [merging, setMerging] = useState<[string, string] | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const canEdit = hasPermissions("EditObject");
  const canChange = canChangeData();
  const canMerge = hasPermissions("EditObject", "DeleteObject");

  /** Runs every check; resolves to how many files can't be found. */
  const check = async (): Promise<number> => {
    setStage("checking");
    try {
      const [all, lost] = await Promise.all([fetchMediaForCheck(), getToken().then(listMissingMedia)]);
      setRows(all);
      setMissing(lost);
      setStage("ready");
      return lost.total;
    } catch (err) {
      setError(errorText(err));
      setStage("error");
      return 0;
    }
  };

  useEffect(() => {
    if (!opened) return;
    setLastChange(null);
    void check();
  }, [opened]);

  const fullPaths = useMemo(() => rows.filter((r) => isFullPath(r.path)), [rows]);
  const duplicates = useMemo(() => duplicateGroups(rows), [rows]);
  // Suggest the folder the full locations share, once per check.
  useEffect(() => {
    setFrom(commonFolderPrefix(fullPaths.map((r) => r.path)));
    setTo("");
  }, [fullPaths]);
  const plan = useMemo(() => planPathChange(rows, from, to), [rows, from, to]);

  const openRecord = (handle: string) => {
    onClose();
    window.location.hash = formatHash({ viewKey: "media", handle });
  };

  const uploadOne = (handle: string) => {
    openFilePicker(async ([file]) => {
      try {
        await uploadMissingFile(handle, file);
        notifications.show({ color: "green", message: t("The file is back.") });
        getViewStore("media").touchSelected(handle);
        await check();
      } catch (err) {
        notifications.show({
          color: "red",
          title: t("Not uploaded"),
          message: err instanceof WrongFileError
            ? t("That isn't the same file as the one this record expects. Choose the original file, or restore several at once from a ZIP.")
            : errorText(err),
        });
      }
    }, undefined, false);
  };

  const applyChange = async () => {
    setChanging(true);
    const before = missing.total;
    try {
      const change = await changePaths(rows, from, to);
      if (change) {
        const after = await check();
        setLastChange({ change, before, after });
      }
    } catch (err) {
      notifications.show({
        color: "red",
        title: t("Nothing changed"),
        message: err instanceof TransactionConflictError
          ? t("Someone changed one of these records just now. Nothing was changed; check again and retry.")
          : errorText(err),
      });
    } finally {
      setChanging(false);
    }
  };

  const undoChange = async () => {
    if (!lastChange) return;
    try {
      await undoPathChange(lastChange.change);
      setLastChange(null);
      notifications.show({ color: "blue", message: t("Undone. The locations are back to how they were.") });
      await check();
    } catch (err) {
      notifications.show({
        color: "red",
        message: err instanceof TransactionConflictError
          ? t("One of these records was changed again since, so this wasn't undone.")
          : errorText(err),
      });
    }
  };

  const more = (shown: number, total: number) =>
    total > shown ? <Text size="xs" c="dimmed">{t("…and {count} more.").replace("{count}", String(total - shown))}</Text> : null;

  return (
    <Modal opened={opened} onClose={onClose} title={t("Check Media Files")} size="xl">
      {stage === "checking" && (
        <Group gap="xs" py="md">
          <Loader size="xs" />
          <Text size="sm">{t("Checking every media file… this can take a while on a large tree.")}</Text>
        </Group>
      )}
      {stage === "error" && (
        <Stack>
          <Alert color="red" title={t("The check didn't finish")}>{error}</Alert>
          <Group justify="flex-end"><Button onClick={() => void check()}>{t("Try again")}</Button></Group>
        </Stack>
      )}
      {stage === "ready" && (
        <Stack gap="lg">
          <Text size="sm">
            {t("Looked at {count} media records.").replace("{count}", String(rows.length))}{" "}
            {missing.total === 0 && fullPaths.length === 0 && duplicates.length === 0 && t("Nothing needs fixing.")}
          </Text>

          {/* ---- missing files ---- */}
          <Stack gap="xs">
            <Group gap="xs">
              <Title order={5}>{t("Files that can't be found")}</Title>
              <Badge color={missing.total ? "orange" : "green"} variant="light">{missing.total}</Badge>
            </Group>
            {missing.total > 0 && (
              <>
                <Text size="sm" c="dimmed">
                  {t("The record is in the tree, but the server doesn't have its file. Upload the same file and it goes back where the record expects it. Files saved with a full computer location below are counted here too.")}
                </Text>
                <ScrollArea.Autosize mah={260} type="auto">
                  <Stack gap={6}>
                    {missing.items.slice(0, SHOWN).map((m) => (
                      <Group key={m.handle} gap="sm" wrap="nowrap" align="flex-start">
                        <RecordLine row={{ ...m, grampsId: m.gramps_id }} onOpen={openRecord} />
                        {canEdit && <Button size="xs" variant="default" onClick={() => uploadOne(m.handle)}>{t("Upload the file")}</Button>}
                      </Group>
                    ))}
                  </Stack>
                </ScrollArea.Autosize>
                {more(Math.min(SHOWN, missing.items.length), missing.total)}
                {canEdit && (
                  <Group>
                    <Button size="xs" variant="light" onClick={() => setImportOpen(true)}>{t("Restore several from a ZIP…")}</Button>
                  </Group>
                )}
              </>
            )}
          </Stack>

          {/* ---- full computer locations ---- */}
          <Stack gap="xs">
            <Group gap="xs">
              <Title order={5}>{t("Files saved with a full computer location")}</Title>
              <Badge color={fullPaths.length ? "orange" : "green"} variant="light">{fullPaths.length}</Badge>
            </Group>
            {(fullPaths.length > 0 || lastChange) && (
              <>
                <Text size="sm" c="dimmed">
                  {t("These records point at a drive or folder on someone's computer, which the server can't reach. If the files were copied into the tree's media folder, or a folder of files has moved, change the start of their locations to match.")}
                </Text>
                {fullPaths.length > 0 && (
                  <ScrollArea.Autosize mah={160} type="auto">
                    <Stack gap={6}>
                      {fullPaths.slice(0, SHOWN).map((r) => <RecordLine key={r.handle} row={r} onOpen={openRecord} />)}
                    </Stack>
                  </ScrollArea.Autosize>
                )}
                {more(Math.min(SHOWN, fullPaths.length), fullPaths.length)}
              </>
            )}
            {/* Also for a folder of files that moved: those show as missing. */}
            {canChange && (fullPaths.length > 0 || missing.total > 0 || lastChange) && (
              <Stack gap="xs">
                <Group align="flex-end" gap="sm" wrap="wrap">
                  <TextInput
                    label={t("Locations starting with")}
                    value={from}
                    onChange={(e) => setFrom(e.currentTarget.value)}
                    style={{ flex: "1 1 240px" }}
                    styles={{ input: { fontFamily: "monospace" } }}
                  />
                  <TextInput
                    label={t("Change the start to")}
                    placeholder={t("(the top of the media folder)")}
                    value={to}
                    onChange={(e) => setTo(e.currentTarget.value)}
                    style={{ flex: "1 1 240px" }}
                    styles={{ input: { fontFamily: "monospace" } }}
                  />
                  <Button disabled={!plan.length} loading={changing} onClick={() => void applyChange()}>
                    {plan.length === 1 ? t("Change 1 record") : t("Change {count} records").replace("{count}", String(plan.length))}
                  </Button>
                </Group>
                {plan.length > 0 && (
                  <Text size="xs" c="dimmed" ff="monospace" style={{ wordBreak: "break-all" }}>
                    {plan[0].from} → {plan[0].to}{plan.length > 1 ? ` ${t("(and {count} more)").replace("{count}", String(plan.length - 1))}` : ""}
                  </Text>
                )}
                <Text size="xs" c="dimmed">
                  {t("Saved as one change you can undo. Files that aren't in a folder of their own move to the folder their new location names.")}
                </Text>
                {lastChange && (
                  <Alert color="green">
                    <Group justify="space-between" gap="sm">
                      <Text size="sm">
                        {t("Changed {count} records. Files that can't be found: {before} before, {after} now.")
                          .replace("{count}", String(lastChange.change.changed))
                          .replace("{before}", String(lastChange.before))
                          .replace("{after}", String(lastChange.after))}
                      </Text>
                      <Button size="xs" variant="default" onClick={() => void undoChange()}>{t("Undo")}</Button>
                    </Group>
                  </Alert>
                )}
              </Stack>
            )}
          </Stack>

          {/* ---- duplicates ---- */}
          <Stack gap="xs">
            <Group gap="xs">
              <Title order={5}>{t("The same file added twice")}</Title>
              <Badge color={duplicates.length ? "orange" : "green"} variant="light">{duplicates.length}</Badge>
            </Group>
            {duplicates.length > 0 && (
              <>
                <Text size="sm" c="dimmed">
                  {t("These records hold exactly the same file. Merging two keeps one record and moves everything attached to the other onto it.")}
                </Text>
                <ScrollArea.Autosize mah={260} type="auto">
                  <Stack gap="sm">
                    {duplicates.slice(0, SHOWN).map((group) => (
                      <Group key={group[0].checksum} gap="sm" wrap="nowrap" align="flex-start">
                        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                          {group.map((r) => <RecordLine key={r.handle} row={r} onOpen={openRecord} />)}
                        </Stack>
                        {canMerge && (
                          <Button size="xs" variant="default" onClick={() => setMerging([group[0].handle, group[1].handle])}>
                            {t("Compare and merge")}
                          </Button>
                        )}
                      </Group>
                    ))}
                  </Stack>
                </ScrollArea.Autosize>
                {more(Math.min(SHOWN, duplicates.length), duplicates.length)}
              </>
            )}
          </Stack>

          <Group justify="flex-end">
            <Button variant="default" onClick={() => void check()}>{t("Check again")}</Button>
            <Button onClick={onClose}>{t("Close")}</Button>
          </Group>
        </Stack>
      )}

      {merging && (
        <MergeDialog
          opened
          onClose={() => setMerging(null)}
          view={MEDIA_VIEW}
          handles={merging}
          onMerged={() => {
            setMerging(null);
            void check();
          }}
        />
      )}
      <ImportMediaDialog opened={importOpen} onClose={() => setImportOpen(false)} />
    </Modal>
  );
}
