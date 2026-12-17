// Moving Media files between folders from the UI: the "Move to folder..."
// dialog, and the move itself with its Undo notice. Shared by the Media
// list's folders mode (MediaFolders.tsx: drag and drop, toolbar button)
// and the Media pane's Folder line (MediaFolderField below), so both act
// and report the same way. The write is mediaFolders.ts's: one
// transaction per move, however many files.
import { useMemo, useState } from "react";
import { Anchor, Button, Group, Modal, Select, Stack, Text, TextInput } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { folderAttribute, folderFromPath, folderName, isInFolder, normalizeFolder, withAncestorFolders } from "../store/mediaFolderPath";
import { clearPendingFolders, setPendingFolders } from "../store/mediaFolderPending";
import { moveMediaToFolders, undoFolderMove } from "../store/mediaFolders";
import type { ObjectDetail } from "../store/objectDetail";
import { getViewStore } from "../store/registry";
import { TransactionConflictError } from "../store/transactionsApi";
import { t, N_ } from "../i18n/i18n";

/** Records the app keeps as Media -- Gramplets, Saved Filters, reports and
 * so on, each told apart by a tag and each used from its own place in the
 * app -- show in folders of their own under "System", by type, instead of
 * among the family's photos. Worked out from the Media list's cached Type
 * and is_output columns, never stored, so they can't be moved, and nothing
 * else can be moved in among them. */
export const SYSTEM_FOLDER = "System";

/** The Type column's value (views.ts's mediaCategory) -> its System folder. */
const SYSTEM_SUBFOLDERS: Record<string, string> = {
  Gramplet: N_("Gramplets"),
  "Custom Rule": N_("Custom rules"),
  "Saved Filter": N_("Saved filters"),
  "List Column": N_("List columns"),
  "Map overlay": N_("Map overlays"),
};

/** A System record's kind, for its tile icon. */
export type SystemKind = "gramplet" | "rule" | "filter" | "column" | "overlay" | "output";

const SYSTEM_KINDS: Record<string, SystemKind> = {
  Gramplet: "gramplet", "Custom Rule": "rule", "Saved Filter": "filter", "List Column": "column", "Map overlay": "overlay",
};

/** The System folder and kind of a record with this Type (`category`) and
 * report/export tag count (`isOutput`), or null for ordinary media. */
export function systemPlace(category: unknown, isOutput: unknown): { folder: string; kind: SystemKind } | null {
  if (Number(isOutput ?? 0) > 0) return { folder: `${SYSTEM_FOLDER}/${t("Reports and exports")}`, kind: "output" };
  const name = String(category ?? "");
  const sub = SYSTEM_SUBFOLDERS[name];
  return sub ? { folder: `${SYSTEM_FOLDER}/${t(sub)}`, kind: SYSTEM_KINDS[name] } : null;
}

/** Whether `folder` is System or inside it. */
export function isSystemFolder(folder: string): boolean {
  return folder !== "" && isInFolder(folder, SYSTEM_FOLDER);
}

/** One folder's own name as shown: the top is "Media", System is translated. */
export function folderTitle(folder: string): string {
  if (!folder) return t("Media");
  if (folder === SYSTEM_FOLDER) return t("System");
  return folderName(folder);
}

/** A folder as people read it: "Photos / Smith family"; the top is "Media". */
export function folderLabel(folder: string): string {
  if (!folder) return t("Media");
  return folder.split("/").map((_, i, parts) => folderTitle(parts.slice(0, i + 1).join("/"))).join(" / ");
}

/** Every folder the Media list knows of, the whole tree whatever it's
 * filtered to, plus `extra` -- for the dialog's folder picker. */
export function knownMediaFolders(extra: string[] = []): string[] {
  const cached = getViewStore("media").readColumns(["folder", "category", "is_output"], { unfiltered: true })
    .filter((r) => !systemPlace(r[1], r[2]))
    .map((r) => String(r[0] ?? ""));
  return withAncestorFolders([...cached, ...extra]).filter((f) => !isSystemFolder(f));
}

/** Tells the Media pane to refetch the selected record if it's one of
 * `handles`, so its Folder line updates now rather than on the next poll. */
function refreshPane(handles: string[]): void {
  const store = getViewStore("media");
  for (const handle of handles) store.touchSelected(handle);
}

/** Moves `handles` into `folder` as one change, showing it at once and
 * offering Undo. `from` is each file's current folder (handle -> folder):
 * files already in `folder` are left alone, and Undo shows them back where
 * they were until the list catches up. */
export async function moveFilesToFolder(handles: string[], folder: string, from: Map<string, string>): Promise<void> {
  const target = normalizeFolder(folder);
  const label = folderLabel(target);
  await moveFilesWithUndo(
    new Map(handles.map((h) => [h, target])),
    from,
    `Move {count} media to ${target || "Media"}`,
    (moved) => (moved === 1 ? t("Moved 1 file to {folder}.") : t("Moved {count} files to {folder}.")).replace("{count}", String(moved)).replace("{folder}", label),
  );
}

/** The shared move: each file of `targets` (handle -> folder) to its own
 * folder as ONE transaction, shown at once, with a notice offering Undo.
 * `history` is the History entry ("{count}" is filled in); `notice` says
 * what was done. Resolves to whether anything was written. */
export async function moveFilesWithUndo(
  targets: Map<string, string>,
  from: Map<string, string>,
  history: string,
  notice: (moved: number) => string,
): Promise<boolean> {
  const moving = [...targets].filter(([h, folder]) => (from.get(h) ?? null) !== folder);
  if (!moving.length) return false;
  const handles = moving.map(([h]) => h);
  const to = new Map(moving);
  setPendingFolders(handles, (h) => to.get(h)!);
  try {
    const done = await moveMediaToFolders(to, history.replace("{count}", String(moving.length)));
    if (!done) {
      clearPendingFolders(handles);
      return false;
    }
    refreshPane(handles);
    const id = notifications.show({
      color: "green",
      // Long enough to reach its Undo (the default 4 s isn't).
      autoClose: 12000,
      message: (
        <Group gap="xs">
          <Text size="sm">{notice(done.moved)}</Text>
          <Anchor
            component="button"
            size="sm"
            onClick={async () => {
              notifications.hide(id);
              setPendingFolders(handles, (h) => from.get(h) ?? "");
              try {
                await undoFolderMove(done);
                refreshPane(handles);
                notifications.show({ color: "blue", message: t("Move undone.") });
              } catch (err) {
                setPendingFolders(handles, (h) => to.get(h)!);
                notifications.show({
                  color: "red",
                  message: err instanceof TransactionConflictError
                    ? t("One of these files was changed since the move, so it wasn't undone.")
                    : err instanceof Error ? err.message : String(err),
                });
              }
            }}
          >
            {t("Undo")}
          </Anchor>
        </Group>
      ),
    });
    return true;
  } catch (err) {
    clearPendingFolders(handles);
    notifications.show({
      color: "red",
      title: t("Not moved"),
      message: err instanceof TransactionConflictError
        ? t("Someone changed one of these files just now. Nothing was moved; try again.")
        : err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/** "Move N files to..." -- pick a folder, optionally naming a new folder
 * inside it. Calls `onMove` with the chosen folder; the caller moves. */
export function MoveToFolderDialog({ opened, onClose, count, folders, onMove }: {
  opened: boolean;
  onClose: () => void;
  count: number;
  folders: string[];
  onMove: (folder: string) => void;
}) {
  const [target, setTarget] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  // Select values must be non-empty, so the top folder "" is "/".
  const data = useMemo(() => folders.map((f) => ({ value: `/${f}`, label: folderLabel(f) })), [folders]);
  const chosen = target === null ? null : normalizeFolder(`${target.slice(1)}/${newName}`);
  const close = () => {
    setTarget(null);
    setNewName("");
    onClose();
  };
  return (
    <Modal opened={opened} onClose={close} title={count === 1 ? t("Move 1 file") : t("Move {count} files").replace("{count}", String(count))}>
      <Stack>
        <Select
          label={t("Folder")}
          placeholder={t("Choose a folder")}
          data={data}
          value={target}
          onChange={setTarget}
          searchable
          data-autofocus
        />
        <TextInput
          label={t("New folder inside it (optional)")}
          value={newName}
          onChange={(e) => setNewName(e.currentTarget.value)}
          disabled={target === null}
        />
        <Text size="xs" c="dimmed">
          {t("The files stay attached to the same people, places and events. Folders are kept in the tree, so moving a file doesn't move it on disk.")}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>{t("Cancel")}</Button>
          <Button
            disabled={chosen === null}
            onClick={() => {
              if (chosen === null) return;
              close();
              onMove(chosen);
            }}
          >
            {t("Move")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** The Media pane's Folder line: where the file is, and "Move..." for
 * anyone who can change the tree. */
export function MediaFolderField({ detail }: { detail: ObjectDetail }) {
  const [open, setOpen] = useState(false);
  const handle = String(detail.handle ?? "");
  // A System record's folder comes from its type (as cached in the Media
  // list), and it can't be moved.
  const cached = handle ? getViewStore("media").readRowByHandle(handle, ["category", "is_output"], { unfiltered: true }) : null;
  const system = cached ? systemPlace(cached[0], cached[1]) : null;
  const folder = system?.folder
    ?? folderAttribute(detail.attribute_list) ?? folderFromPath(typeof detail.path === "string" ? detail.path : "");
  return (
    <>
      <Text size="sm">{folderLabel(folder)}</Text>
      {canChangeData() && handle && !system && (
        <Anchor component="button" size="sm" onClick={() => setOpen(true)}>{t("Move…")}</Anchor>
      )}
      {open && (
        <MoveToFolderDialog
          opened
          onClose={() => setOpen(false)}
          count={1}
          folders={knownMediaFolders([folder])}
          onMove={(target) => void moveFilesToFolder([handle], target, new Map([[handle, folder]]))}
        />
      )}
    </>
  );
}
