// The right-hand pane's details of a folder (issue #86), shown in place of
// the selected file while a folder is open in the Media list's folders
// view and no file has been picked since (mediaListMode.ts's folder
// focus). Counts come from the same files the grid shows
// (mediaFolderFiles.ts), so they follow the list's search and filters.
import { useMemo, useState } from "react";
import { Button, Group, Modal, Stack, Text, TextInput, Title } from "@mantine/core";
import { hasPermissions } from "../auth/auth";
import { useViewStore } from "../hooks/useViewStore";
import { pickAndAddMedia } from "../store/addMedia";
import { folderName, folderParent, isInFolder, normalizeFolder, withAncestorFolders } from "../store/mediaFolderPath";
import { folderChangeTargets } from "../store/mediaFolders";
import { requestOpenMediaFolder } from "../store/mediaListMode";
import { canChangeData } from "../pyodidePoc/grampletCommit";
import { getViewStore } from "../store/registry";
import { t, N_ } from "../i18n/i18n";
import { useMediaFolderFiles } from "./mediaFolderFiles";
import { folderLabel, folderTitle, isSystemFolder, moveFilesWithUndo, SYSTEM_FOLDER, type SystemKind } from "./MoveToFolder";

/** What a System folder's records are, and where they're used. */
const SYSTEM_TEXT: Record<SystemKind, string> = {
  gramplet: N_("Gramplets: small programs that add views and tools. They're opened from the Gramplets menu."),
  rule: N_("Custom rules for the Filters dialog, made in the Filters dialog."),
  filter: N_("Saved filters, chosen and changed in the Filters dialog."),
  column: N_("Columns added to lists for everyone, chosen in a list's Columns dialog."),
  overlay: N_("Map overlays: shapes drawn on the Map, made from uploaded map files."),
  output: N_("Reports and exports made from the tree. They're listed under Output."),
};

/** A file's kind for the counts: photo, video, sound, PDF or other. */
function fileKind(mime: string): string {
  if (mime.startsWith("image/")) return N_("Photos and pictures");
  if (mime.startsWith("video/")) return N_("Videos");
  if (mime.startsWith("audio/")) return N_("Sound");
  if (mime === "application/pdf") return N_("PDF documents");
  return N_("Other files");
}

function count(n: number, one: string, many: string): string {
  return n === 1 ? t(one) : t(many).replace("{count}", n.toLocaleString());
}

export function MediaFolderInfo({ folder, flow }: { folder: string; flow?: boolean }) {
  const snapshot = useViewStore("media");
  const files = useMediaFolderFiles("media");
  const filtered = snapshot.whereExpr !== null || snapshot.pickerExpr !== null;
  const loading = snapshot.loadedCount < snapshot.totalCount;

  const info = useMemo(() => {
    const here = files.filter((f) => f.folder === folder);
    const inside = files.filter((f) => isInFolder(f.folder, folder));
    const subfolders = new Set<string>();
    for (const f of inside) {
      // The child of `folder` each deeper file sits under.
      let child = f.folder;
      while (child && folderParent(child) !== folder) child = folderParent(child);
      if (child && child !== folder) subfolders.add(child);
    }
    const kinds = new Map<string, number>();
    for (const f of here) kinds.set(fileKind(f.mime), (kinds.get(fileKind(f.mime)) ?? 0) + 1);
    const systemKinds = new Set(here.flatMap((f) => (f.system ? [f.system] : [])));
    return { here, inside, subfolders: subfolders.size, kinds: [...kinds].sort((a, b) => b[1] - a[1]), systemKinds };
  }, [files, folder]);

  const system = isSystemFolder(folder);
  const canAdd = hasPermissions("AddObject") && !system;
  // Renaming or removing a folder moves the files inside it, so it needs
  // what moving does; a new folder no file is in yet has nothing to change.
  const canChange = canChangeData() && !system && folder !== "" && info.inside.length > 0;
  const parent = folderParent(folder);
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [newName, setNewName] = useState("");

  const allFolders = useMemo(() => new Set(withAncestorFolders(files.map((f) => f.folder))), [files]);
  const nameProblem = (() => {
    const name = newName.trim();
    if (!name) return t("Type a name.");
    if (/[\\/]/.test(name)) return t("A folder name can't contain / or \\.");
    return null;
  })();
  const renameTo = normalizeFolder(`${parent}/${newName}`);
  const mergesInto = !nameProblem && renameTo !== folder && allFolders.has(renameTo);

  /** Moves everything inside this folder to below `to`, as one change. */
  const changeFolder = async (to: string, history: string, notice: (moved: number) => string) => {
    const targets = folderChangeTargets(files, folder, to);
    const from = new Map(files.filter((f) => targets.has(f.handle)).map((f) => [f.handle, f.folder]));
    if (await moveFilesWithUndo(targets, from, history, notice)) requestOpenMediaFolder(to);
  };

  return (
    <Stack p="md" gap="sm" h={flow ? undefined : "100%"}>
      <Group gap="xs" wrap="nowrap">
        <svg aria-hidden="true" width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        </svg>
        <Title order={4} style={{ minWidth: 0, overflowWrap: "anywhere" }}>{folderTitle(folder)}</Title>
      </Group>
      {folder.includes("/") && <Text size="sm" c="dimmed">{folderLabel(folder)}</Text>}

      {system && (
        <Text size="sm">
          {folder === SYSTEM_FOLDER
            ? t("Things the app keeps for you as media records, each kind in its own folder. They're used from their own places in the app, so they can't be moved here.")
            : [...info.systemKinds].map((kind) => t(SYSTEM_TEXT[kind])).join(" ")}
        </Text>
      )}

      <Stack gap={4}>
        <Text size="sm">{count(info.here.length, N_("1 file in this folder"), N_("{count} files in this folder"))}</Text>
        {info.subfolders > 0 && (
          <Text size="sm">
            {count(info.subfolders, N_("1 folder inside it"), N_("{count} folders inside it"))}
            {", "}
            {count(info.inside.length, N_("1 file in all"), N_("{count} files in all"))}
          </Text>
        )}
        {info.kinds.length > 1 && (
          <Text size="sm" c="dimmed">
            {info.kinds.map(([kind, n]) => `${t(kind)}: ${n.toLocaleString()}`).join(" · ")}
          </Text>
        )}
        {(filtered || loading) && (
          <Text size="xs" c="dimmed">
            {filtered ? t("Counting only the files that match the search or filters.") : t("Still loading, so these counts may grow.")}
          </Text>
        )}
      </Stack>

      <Group gap="xs">
        {canAdd && <Button size="xs" variant="default" onClick={pickAndAddMedia}>{t("Add media here")}</Button>}
        {info.here.length > 0 && (
          <Button size="xs" variant="default" onClick={() => getViewStore("media").selectRows(info.here)}>
            {count(info.here.length, N_("Select the file"), N_("Select the {count} files"))}
          </Button>
        )}
      </Group>
      {canChange && (
        <Group gap="xs">
          <Button size="xs" variant="default" onClick={() => { setNewName(folderName(folder)); setRenaming(true); }}>{t("Rename folder…")}</Button>
          <Button size="xs" variant="default" color="red" onClick={() => setRemoving(true)}>{t("Remove folder…")}</Button>
        </Group>
      )}
      {!system && info.here.length > 0 && (
        <Text size="xs" c="dimmed">{t("Click a file to see who and what it's attached to.")}</Text>
      )}

      <Modal opened={renaming} onClose={() => setRenaming(false)} title={t("Rename folder")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (nameProblem || renameTo === folder) return;
            setRenaming(false);
            void changeFolder(
              renameTo,
              `Rename folder ${folder} to ${renameTo} ({count} media)`,
              (moved) => (moved === 1 ? t("Renamed the folder; 1 file moved.") : t("Renamed the folder; {count} files moved.")).replace("{count}", String(moved)),
            );
          }}
        >
          <Stack>
            <TextInput label={t("New Name")} value={newName} onChange={(e) => setNewName(e.currentTarget.value)} error={newName && nameProblem} data-autofocus />
            {mergesInto && (
              <Text size="sm">{t("There's already a folder called {folder}: the files will be put together with its files.").replace("{folder}", folderLabel(renameTo))}</Text>
            )}
            <Text size="xs" c="dimmed">{t("Everything inside the folder keeps its place in it. Saved as one change you can undo.")}</Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setRenaming(false)}>{t("Cancel")}</Button>
              <Button type="submit" disabled={!!nameProblem || renameTo === folder}>{t("Rename")}</Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <Modal opened={removing} onClose={() => setRemoving(false)} title={t("Remove folder")}>
        <Stack>
          <Text size="sm">
            {(info.subfolders > 0
              ? t("Remove the folder {folder}? Its {files} files and {folders} folders move up into {parent}.")
              : t("Remove the folder {folder}? Its {files} files move up into {parent}."))
              .replace("{folder}", folderTitle(folder))
              .replace("{files}", info.inside.length.toLocaleString())
              .replace("{folders}", info.subfolders.toLocaleString())
              .replace("{parent}", folderLabel(parent))}
          </Text>
          <Text size="xs" c="dimmed">{t("No files are deleted, and they stay attached to the same people, places and events. Saved as one change you can undo.")}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRemoving(false)}>{t("Cancel")}</Button>
            <Button
              color="red"
              onClick={() => {
                setRemoving(false);
                void changeFolder(
                  parent,
                  `Remove folder ${folder} ({count} media)`,
                  (moved) => (moved === 1 ? t("Removed the folder; 1 file moved to {parent}.") : t("Removed the folder; {count} files moved to {parent}."))
                    .replace("{count}", String(moved)).replace("{parent}", folderLabel(parent)),
                );
              }}
            >
              {t("Remove folder")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
