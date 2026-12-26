import { useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Group, Modal, ScrollArea, Stack, Table, Text, TextInput, Tooltip } from "@mantine/core";
import { getCurrentUsername, getToken, getTreeId, hasPermissions, refreshTokenNow, reloadAtRoot } from "../auth/auth";
import { fetchMetadata, fetchServerMetadata } from "../store/metadataApi";
import { type Tree, createTree, fetchTrees, renameTree, setTreeEnabled, updateUser } from "../store/adminApi";
import {
  type OwnTreeInfo,
  deleteOwnTree,
  describeOwnTree,
  fetchGrampsTrees,
  unlinkGrampsTree,
} from "../store/desktopTrees";
import { formatFileSize } from "../store/imageResize";
import { clearOpfsOfTree } from "../store/opfs";
import { UseGrampsTreeDialog } from "./UseGrampsTreeDialog";
import { t, N_ } from "../i18n/i18n";

interface ManageTreesDialogProps {
  opened: boolean;
  onClose: () => void;
  /** Called after a rename that hits the *currently active* tree, so
   * App.tsx's header wordmark (fetched once on mount, see its doc comment)
   * can pick up the new name without a page reload. */
  onTreeRenamed: () => void;
}

type SortKey = "name" | "people" | "status";
interface SortState {
  key: SortKey;
  dir: "asc" | "desc";
}

/** Enabled trees sort before disabled ones ascending -- "Enabled" < 0 <
 * "Disabled" isn't alphabetical, it's most-relevant-first, matching how
 * status reads in the old TreesTab table (enabled trees are what an admin
 * usually cares about). */
function compareTrees(a: Tree, b: Tree, key: SortKey): number {
  switch (key) {
    case "name":
      return a.name.localeCompare(b.name);
    case "people":
      return (a.usage_people ?? -1) - (b.usage_people ?? -1);
    case "status":
      return Number(b.enabled) - Number(a.enabled);
  }
}

/** Desktop-Gramps-style "Family Trees" manager (~/gramps/gramps'
 * grampletdbman.py dialog: a selectable list with New/Rename/Disable actions
 * beside it), reachable from MenuBar.tsx's Family Trees menu. Lists every
 * tree the caller may see -- enabled and disabled alike, same as
 * AdministrationDialog.tsx's old Trees tab this replaces, since ViewOtherTree
 * (the permission gating this whole dialog) already returns both.
 *
 * Adds one thing that tab never had: "Select Family Tree" reassigns *this
 * admin's own account* to the highlighted tree (EditUserTree), then forces a
 * fresh token/reload so the app actually switches to it -- the same
 * self-edit path UserManagementPanel.tsx's afterUpdate takes, for the same
 * reason (the JWT's `tree` claim only gets re-derived on a fresh token). */
export function ManageTreesDialog({ opened, onClose, onTreeRenamed }: ManageTreesDialogProps) {
  const [trees, setTrees] = useState<Tree[]>([]);
  const [multiTree, setMultiTree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<"new" | "rename" | "unlink" | "delete" | null>(null);
  /** Desktop app only: trees that are desktop Gramps trees used in place,
   * by id, with their folder. null on any other server. */
  const [grampsLinked, setGrampsLinked] = useState<Record<string, { db_path: string }> | null>(null);
  /** Desktop app only: where a deleted tree goes. null where trees can't be
   * deleted, which is any hosted server: it has no Trash to undo it from. */
  const [trash, setTrash] = useState<{ recycleBin: boolean } | null>(null);
  const [deleteInfo, setDeleteInfo] = useState<OwnTreeInfo | null>(null);
  const [deletedName, setDeletedName] = useState<string | null>(null);
  const [fromGrampsOpen, setFromGrampsOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [sort, setSort] = useState<SortState>({ key: "name", dir: "asc" });

  function toggleSort(key: SortKey) {
    setSort((prev) => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));
  }

  const sortedTrees = useMemo(() => {
    const sorted = [...trees].sort((a, b) => compareTrees(a, b, sort.key));
    return sort.dir === "asc" ? sorted : sorted.reverse();
  }, [trees, sort]);

  const canRename = hasPermissions("EditOtherTree");
  const canToggle = hasPermissions("DisableTree");
  const canCreate = hasPermissions("AddTree");
  const canSelect = hasPermissions("EditUserTree");

  const selected = trees.find((tree) => tree.id === selectedId) ?? null;
  const currentTreeId = getTreeId();
  const isCurrent = !!selected && selected.id === currentTreeId;
  const disablingCurrent = !!selected && selected.enabled && selected.id === currentTreeId;

  async function reload() {
    setError(null);
    try {
      const token = await getToken();
      const [treeList, metadata, gramps] = await Promise.all([
        fetchTrees(token),
        // Can fail while the current tree itself can't be opened (a desktop
        // Gramps tree upgraded by a newer Gramps): switching away from it
        // must still work, and only a multi-tree server lists trees at all.
        fetchServerMetadata(token).catch(() => null),
        hasPermissions("AddTree") ? fetchGrampsTrees().catch(() => null) : Promise.resolve(null),
      ]);
      // The server's People count is only updated by imports and similar
      // jobs, so it's missing for a tree filled in by hand and goes stale as
      // people are added: the current tree's own count is always up to date.
      const currentPeople = await fetchMetadata(token).then((m) => m.object_counts?.people ?? null, () => null);
      setTrees(currentPeople === null ? treeList : treeList.map((tree) => (
        tree.id === currentTreeId ? { ...tree, usage_people: currentPeople } : tree
      )));
      setGrampsLinked(gramps ? gramps.linked : null);
      setTrash(gramps?.can_delete_trees ? { recycleBin: gramps.recycle_bin } : null);
      setMultiTree(metadata ? (metadata.server?.multi_tree ?? false) : true);
      setSelectedId((prev) => (treeList.some((tree) => tree.id === prev) ? prev : null));
    } catch (err: any) {
      setError(err.message ?? String(err));
    }
  }

  useEffect(() => {
    if (opened) {
      setPendingAction(null);
      setError(null);
      setDeletedName(null);
      reload();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  function startNew() {
    setDraftName("");
    setPendingAction("new");
  }

  function startRename() {
    if (!selected) return;
    setDraftName(selected.name);
    setPendingAction("rename");
  }

  async function handleCreate() {
    const name = draftName.trim();
    if (!name) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      const created = await createTree(token, name);
      await reload();
      setSelectedId(created.id);
      setPendingAction(null);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRename() {
    if (!selected) return;
    const name = draftName.trim();
    if (!name || name === selected.name) {
      setPendingAction(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      await renameTree(token, selected.id, name);
      await reload();
      if (selected.id === currentTreeId) onTreeRenamed();
      setPendingAction(null);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  // Using a Gramps tree means wanting to open it: switch to it straight
  // away, as "Select Family Tree" would, instead of back to the list.
  async function handleLinked(treeId: string) {
    setBusy(true);
    setError(null);
    try {
      await switchToTree(treeId);
    } catch (err: any) {
      setError(err.message ?? String(err));
      setBusy(false);
      await reload();
      setSelectedId(treeId);
    }
  }

  async function handleUnlink() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await unlinkGrampsTree(selected.id);
      setPendingAction(null);
      await reload();
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  async function startDelete() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    setDeletedName(null);
    try {
      setDeleteInfo(await describeOwnTree(selected.id));
      setPendingAction("delete");
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await deleteOwnTree(selected.id);
      setDeletedName(selected.name);
      await clearOpfsOfTree(selected.id);
      await reload();
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setPendingAction(null);
      setBusy(false);
    }
  }

  async function handleToggleEnabled() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      await setTreeEnabled(token, selected.id, !selected.enabled);
      await reload();
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectTree() {
    if (!selected || !getCurrentUsername()) return;
    setBusy(true);
    setError(null);
    try {
      await switchToTree(selected.id);
    } catch (err: any) {
      setError(err.message ?? String(err));
      setBusy(false);
    }
  }

  if (!hasPermissions("ViewOtherTree")) return null;

  return (
    <Modal opened={opened} onClose={onClose} title={t("Family Trees")} size="45rem">
      <Stack gap="sm">
        {error && <Alert color="red">{error}</Alert>}
        {!multiTree && (
          <Alert color="yellow">
            {t("This server is running in single-tree mode: creating, enabling, or disabling trees is not available.")}
          </Alert>
        )}
        <Group align="flex-start" gap="sm" wrap="nowrap">
          <ScrollArea.Autosize mah={320} type="auto" style={{ flex: 1 }} offsetScrollbars>
            <Table.ScrollContainer minWidth={320}>
              <Table verticalSpacing={6} highlightOnHover stickyHeader>
                <Table.Thead>
                  <Table.Tr>
                    {(
                      [
                        ["name", N_("Family Tree name")],
                        ["people", "People"],
                        ["status", N_("Status")],
                      ] as [SortKey, string][]
                    ).map(([key, label]) => (
                      <Table.Th
                        key={key}
                        onClick={() => toggleSort(key)}
                        style={{ cursor: "pointer", userSelect: "none", whiteSpace: "nowrap" }}
                      >
                        {t(label)}
                        {sort.key === key && (
                          <Text span size="xs" c="dimmed" ml={4}>
                            {sort.dir === "asc" ? "▲" : "▼"}
                          </Text>
                        )}
                      </Table.Th>
                    ))}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {sortedTrees.map((tree) => (
                    <Table.Tr
                      key={tree.id}
                      onClick={() => {
                        setSelectedId(tree.id);
                        // Asked about the tree selected until now.
                        if (tree.id !== selectedId && pendingAction === "delete") setPendingAction(null);
                      }}
                      style={{
                        cursor: "pointer",
                        backgroundColor:
                          tree.id === selectedId ? "var(--mantine-color-blue-light)" : undefined,
                      }}
                    >
                      <Table.Td>
                        {tree.name}
                        {grampsLinked?.[tree.id] && (
                          <Tooltip label={grampsLinked[tree.id].db_path} withArrow>
                            <Badge size="xs" variant="light" ml={6}>
                              {t("Gramps")}
                            </Badge>
                          </Tooltip>
                        )}
                        {tree.id === currentTreeId && (
                          <Text span size="xs" c="dimmed">
                            {" "}
                            {t("(current)")}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>{tree.usage_people ?? "—"}</Table.Td>
                      <Table.Td>
                        <Badge color={tree.enabled ? "green" : "gray"}>
                          {tree.enabled ? t("Enabled") : t("Disabled")}
                        </Badge>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </ScrollArea.Autosize>
          <Stack gap="xs">
            {canCreate && (
              <Button variant="default" size="sm" onClick={startNew} disabled={!multiTree || busy}>
                {t("New…")}
              </Button>
            )}
            {canCreate && grampsLinked !== null && (
              <Button variant="default" size="sm" onClick={() => setFromGrampsOpen(true)} disabled={!multiTree || busy}>
                {t("From Gramps…")}
              </Button>
            )}
            {canRename && (
              <Button variant="default" size="sm" onClick={startRename} disabled={!selected || busy}>
                {t("Rename…")}
              </Button>
            )}
            {canToggle && (
              // Not the tree in use: disabling it would leave this account
              // signed in to a tree the server refuses (503), with no way
              // back to this dialog to undo it (#249).
              <Tooltip
                label={t("This is the family tree you are using. Switch to another one first.")}
                disabled={!disablingCurrent}
                withArrow
              >
                <span>
                  <Button
                    variant="default"
                    size="sm"
                    onClick={handleToggleEnabled}
                    loading={busy && pendingAction === null}
                    disabled={!selected || !multiTree || busy || disablingCurrent}
                  >
                    {selected && !selected.enabled ? t("Enable") : t("Disable")}
                  </Button>
                </span>
              </Tooltip>
            )}
            {canCreate && selected && grampsLinked?.[selected.id] && (
              <Button
                variant="default"
                size="sm"
                onClick={() => setPendingAction("unlink")}
                disabled={busy || selected.id === currentTreeId}
              >
                {t("Stop using…")}
              </Button>
            )}
            {trash && !(selected && grampsLinked?.[selected.id]) && (
              <Tooltip
                label={t("This is the family tree you are using. Switch to another one first.")}
                disabled={!isCurrent}
                withArrow
              >
                <span>
                  <Button variant="default" size="sm" onClick={startDelete} disabled={!selected || busy || isCurrent}>
                    {t("Delete…")}
                  </Button>
                </span>
              </Tooltip>
            )}
          </Stack>
        </Group>
        {pendingAction === "unlink" && selected && (
          <Alert color="yellow">
            <Stack gap="xs">
              <Text size="sm">
                {t("Gramps Connect will stop using \"{name}\". Its files stay exactly as they are in Gramps, and you can use it here again later.").replace(
                  "{name}",
                  selected.name,
                )}
              </Text>
              <Group gap="xs">
                <Button size="xs" onClick={handleUnlink} loading={busy}>
                  {t("Stop using")}
                </Button>
                <Button size="xs" variant="default" onClick={() => setPendingAction(null)} disabled={busy}>
                  {t("Cancel")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
        {pendingAction === "delete" && selected && deleteInfo && trash && (
          <DeleteTreePrompt
            name={selected.name}
            info={deleteInfo}
            recycleBin={trash.recycleBin}
            busy={busy}
            onDelete={handleDelete}
            onCancel={() => setPendingAction(null)}
          />
        )}
        {deletedName !== null && trash && (
          <Alert color="green" withCloseButton onClose={() => setDeletedName(null)}>
            <Text size="sm">
              {(trash.recycleBin ? t("\"{name}\" is now in the Recycle Bin.") : t("\"{name}\" is now in the Trash.")).replace(
                "{name}",
                () => deletedName,
              )}{" "}
              {howToRestore(trash.recycleBin)}
            </Text>
          </Alert>
        )}
        {(pendingAction === "new" || pendingAction === "rename") && (
          <Group align="flex-end" gap="xs">
            <TextInput
              label={pendingAction === "new" ? t("New tree name") : t("Rename to")}
              value={draftName}
              onChange={(e) => setDraftName(e.currentTarget.value)}
              style={{ flex: 1 }}
              autoFocus
            />
            <Button
              onClick={pendingAction === "new" ? handleCreate : handleRename}
              loading={busy}
              disabled={!draftName.trim()}
            >
              {pendingAction === "new" ? t("Create") : t("Save")}
            </Button>
            <Button variant="default" onClick={() => setPendingAction(null)} disabled={busy}>
              {t("Cancel")}
            </Button>
          </Group>
        )}
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            {t("Close")}
          </Button>
          {canSelect && (
            <Button
              onClick={handleSelectTree}
              loading={busy}
              disabled={!selected || !selected.enabled || selected.id === currentTreeId}
            >
              {t("Select Family Tree")}
            </Button>
          )}
        </Group>
      </Stack>
      <UseGrampsTreeDialog opened={fromGrampsOpen} onClose={() => setFromGrampsOpen(false)} onLinked={handleLinked} />
    </Modal>
  );
}

function howToRestore(recycleBin: boolean): string {
  return recycleBin
    ? t("To get it back, restore it from the Recycle Bin and start Gramps Connect again. Once the Recycle Bin is emptied, it's gone for good.")
    : t("To get it back, restore it from the Trash and start Gramps Connect again. Once the Trash is emptied, it's gone for good.");
}

/** Says exactly what goes, and how to get it back, before a tree is moved
 * to the Trash; or why it can't be. */
function DeleteTreePrompt({ name, info, recycleBin, busy, onDelete, onCancel }: {
  name: string;
  info: OwnTreeInfo;
  recycleBin: boolean;
  busy: boolean;
  onDelete: () => void;
  onCancel: () => void;
}) {
  if (info.problem) {
    const reason =
      info.problem === "too_big"
        ? t("This family tree is too big for the Recycle Bin, so Windows would erase it for good. You can disable it instead.")
        : info.problem === "no_recycle_bin"
          ? t("The Recycle Bin can't be used for this family tree, so Windows would erase it for good. You can disable it instead.")
          : (info.message ?? info.problem);
    return (
      <Alert color="yellow" withCloseButton onClose={onCancel}>
        <Text size="sm">{reason}</Text>
      </Alert>
    );
  }
  const count = (n: number | null) => (n === null ? "—" : n.toLocaleString());
  return (
    <Alert color="red">
      <Stack gap="xs">
        <Text size="sm" fw={600}>
          {(recycleBin ? t("Move \"{name}\" to the Recycle Bin?") : t("Move \"{name}\" to the Trash?")).replace("{name}", () => name)}
        </Text>
        <Text size="sm">
          {t("People: {people}. Media files: {media}. Size: {size}.")
            .replace("{people}", count(info.people))
            .replace("{media}", count(info.media))
            .replace("{size}", formatFileSize(info.size))}
        </Text>
        {info.media_elsewhere && (
          <Text size="sm">{t("Its media files are in a folder you chose yourself, and stay there.")}</Text>
        )}
        {info.accounts > 0 && (
          <Text size="sm">
            {t("Accounts that can't sign in until it's restored: {count}.").replace("{count}", String(info.accounts))}
          </Text>
        )}
        <Text size="sm">{howToRestore(recycleBin)}</Text>
        <Group gap="xs">
          <Button size="xs" color="red" onClick={onDelete} loading={busy}>
            {recycleBin ? t("Move to Recycle Bin") : t("Move to Trash")}
          </Button>
          <Button size="xs" variant="default" onClick={onCancel} disabled={busy}>
            {t("Cancel")}
          </Button>
        </Group>
      </Stack>
    </Alert>
  );
}

/** Makes `treeId` this account's tree and reloads the app into it -- what
 * "Select Family Tree" does, also used right after a Gramps tree is put to
 * use (here and on Home's Get started card). */
export async function switchToTree(treeId: string): Promise<void> {
  const username = getCurrentUsername();
  if (!username) return;
  const token = await getToken();
  await updateUser(token, username, { tree: treeId });
  await refreshTokenNow();
  reloadAtRoot();
}
