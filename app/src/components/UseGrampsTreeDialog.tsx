import { useEffect, useState } from "react";
import { Alert, Badge, Button, Group, List, Loader, Modal, ScrollArea, Stack, Table, Text, TextInput, Tooltip } from "@mantine/core";
import {
  type GrampsTreeInfo,
  type GrampsTreeListing,
  checkGrampsTree,
  fetchGrampsTrees,
  linkGrampsTree,
  pickFolder,
  unlockGrampsTree,
} from "../store/desktopTrees";
import { GrampsLockNotice, grampsProblemText } from "./GrampsTreeStatus";
import { t } from "../i18n/i18n";

interface UseGrampsTreeDialogProps {
  opened: boolean;
  onClose: () => void;
  /** Called with the new tree's id once it's in use. */
  onLinked: (treeId: string) => void;
}

function MediaSummary({ info }: { info: GrampsTreeInfo }) {
  const media = info.media;
  // Neither stops the tree being used: its photos and documents just show
  // as missing.
  if (info.media_problem === "media_not_found") {
    return (
      <Alert color="yellow">
        {t("The media folder can't be found, so the tree's photos and documents won't show here. You can still use the tree.")}
      </Alert>
    );
  }
  if (!info.chosen_media_path) {
    return (
      <Alert color="yellow">
        {t("This family tree has no media folder, so its photos and documents won't show here. You can still use the tree.")}
      </Alert>
    );
  }
  if (!media) return null;
  if (media.total === 0) return <Text size="sm">{t("This family tree has no media files.")}</Text>;
  const rows: [number, string, string[]][] = [
    [
      media.absolute,
      t("{count} are stored with a full path (such as D:\\media\\photo.jpg) and won't appear here. Gramps can make them relative with Tools → Media Manager → \"Convert paths from absolute to relative\"."),
      media.examples.absolute,
    ],
    [media.outside, t("{count} are outside the media folder and won't appear here."), media.examples.outside],
    [media.missing, t("{count} can't be found in the media folder."), media.examples.missing],
  ];
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {t("{shown} of {total} media files can be shown.")
          .replace("{shown}", String(media.shown))
          .replace("{total}", String(media.total))}
      </Text>
      {rows.some(([count]) => count > 0) && (
        <List size="sm" spacing={2}>
          {rows
            .filter(([count]) => count > 0)
            .map(([count, text, examples]) => (
              <List.Item key={text}>
                {text.replace("{count}", count.toLocaleString())}
                {examples.length > 0 && (
                  <Text size="xs" c="dimmed" style={{ wordBreak: "break-all" }}>
                    {t("For example:")} {examples.join(", ")}
                  </Text>
                )}
              </List.Item>
            ))}
        </List>
      )}
    </Stack>
  );
}

/** Family Trees → "From Gramps…" (desktop app only): use one of desktop
 * Gramps' own family trees here, in place. Lists the trees found in Gramps'
 * folders, or takes the path of a tree folder kept elsewhere, plus the
 * media folder (Gramps' own base media path to start with). A check shows
 * what would work before anything is done: whether the tree's version
 * matches, and how many media files can be shown. Using a tree only links
 * its folders here; nothing in them is copied or changed. */
export function UseGrampsTreeDialog({ opened, onClose, onLinked }: UseGrampsTreeDialogProps) {
  const [listing, setListing] = useState<GrampsTreeListing | null>(null);
  const [dbPath, setDbPath] = useState("");
  const [mediaPath, setMediaPath] = useState("");
  const [checked, setChecked] = useState<GrampsTreeInfo | null>(null);
  /** The two folders `checked` describes: a result only counts while the
   * inputs still say the same. */
  const [checkedKey, setCheckedKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    setDbPath("");
    setMediaPath("");
    setChecked(null);
    setCheckedKey("");
    setError(null);
    fetchGrampsTrees()
      .then(setListing)
      .catch((err) => setError(err.message ?? String(err)));
  }, [opened]);

  async function runCheck(path: string, media: string) {
    if (!path.trim()) return;
    setChecking(true);
    setError(null);
    try {
      const info = await checkGrampsTree(path.trim(), media.trim());
      const usedMedia = media.trim() || info.chosen_media_path || "";
      setChecked(info);
      setCheckedKey(`${path.trim()}\n${usedMedia}`);
      if (!media.trim()) setMediaPath(usedMedia);
    } catch (err: any) {
      setChecked(null);
      setError(err.message ?? String(err));
    } finally {
      setChecking(false);
    }
  }

  function pick(tree: GrampsTreeInfo) {
    setDbPath(tree.path);
    setMediaPath(tree.media_path);
    runCheck(tree.path, tree.media_path);
  }

  async function choose(kind: "tree" | "media") {
    setError(null);
    try {
      const chosen = await pickFolder(kind, kind === "tree" ? dbPath : mediaPath);
      if (!chosen) return;
      if (kind === "tree") {
        // A different tree: its own media folder is the starting point.
        setDbPath(chosen);
        setMediaPath("");
        runCheck(chosen, "");
      } else {
        setMediaPath(chosen);
        runCheck(dbPath, chosen);
      }
    } catch (err: any) {
      setError(err.message ?? String(err));
    }
  }

  async function handleUse() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const treeId = await linkGrampsTree(dbPath.trim(), mediaPath.trim());
      onLinked(treeId);
      onClose();
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  const current = checked && checkedKey === `${dbPath.trim()}\n${mediaPath.trim()}` ? checked : null;
  const ready = !!current && !current.problem;

  return (
    // Opens on top of Family Trees: above its default zIndex (200).
    <Modal opened={opened} onClose={onClose} title={t("Use a family tree from Gramps")} size="45rem" zIndex={300}>
      <Stack gap="sm">
        <Text size="sm">
          {t("Gramps Connect will use the family tree's own files, the same ones Gramps uses. Nothing is copied or changed. While Gramps has the tree open, it can only be viewed here.")}
        </Text>
        {error && <Alert color="red">{error}</Alert>}
        {listing === null && !error && <Loader size="sm" />}
        {listing && listing.trees.length > 0 && (
          <Text size="sm" fw={500}>
            {t("Family trees found in Gramps")}
            <Text span size="xs" c="dimmed" ml={6} style={{ wordBreak: "break-all" }}>
              {[...new Set(listing.trees.map((tree) => tree.path.replace(/[\\/][^\\/]+$/, "")))].join(", ")}
            </Text>
          </Text>
        )}
        {listing && listing.trees.length > 0 && (
          <ScrollArea.Autosize mah={220} type="auto" offsetScrollbars>
            <Table verticalSpacing={6} highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("Name")}</Table.Th>
                  <Table.Th>{t("People")}</Table.Th>
                  {/* Wide enough that "Locked" and "Already here" never shrink
                      to an ellipsis beside a long folder path. */}
                  <Table.Th style={{ width: 130, minWidth: 130 }} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {listing.trees.map((tree) => {
                  const unusable = !!tree.problem || !!tree.linked_as;
                  return (
                    <Table.Tr
                      key={tree.path}
                      onClick={() => !unusable && pick(tree)}
                      style={{
                        cursor: unusable ? "default" : "pointer",
                        opacity: unusable ? 0.6 : 1,
                        backgroundColor: tree.path === dbPath ? "var(--mantine-color-blue-light)" : undefined,
                      }}
                    >
                      <Table.Td>
                        <Text size="sm">{tree.name}</Text>
                        <Text size="xs" c="dimmed" style={{ wordBreak: "break-all" }}>
                          {tree.path}
                        </Text>
                        {tree.problem && (
                          <Text size="xs" c="red">
                            {grampsProblemText(tree.problem)}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>{tree.people ?? "—"}</Table.Td>
                      <Table.Td style={{ width: 130, minWidth: 130, whiteSpace: "nowrap" }}>
                        {tree.linked_as ? (
                          <Badge color="gray">{t("Already here")}</Badge>
                        ) : tree.open_in_gramps ? (
                          <Tooltip
                            label={t("Gramps has this family tree open, or Gramps stopped without unlocking it. Opening and closing the tree in Gramps unlocks it.")}
                            multiline
                            w={280}
                            withArrow
                          >
                            <Badge color="yellow">{t("Locked")}</Badge>
                          </Tooltip>
                        ) : null}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        )}
        {listing && listing.trees.length === 0 && (
          <Text size="sm" c="dimmed">
            {t("No Gramps family trees were found in the usual places. Enter the folder of one below.")}
          </Text>
        )}
        <Group align="flex-end" gap="xs" wrap="nowrap">
          <TextInput
            style={{ flex: 1 }}
            label={t("Family tree folder")}
            description={t("The folder Gramps keeps the tree in, the one holding sqlite.db.")}
            value={dbPath}
            onChange={(e) => setDbPath(e.currentTarget.value)}
            onBlur={() => !current && runCheck(dbPath, mediaPath)}
          />
          {listing?.can_pick_folder && (
            <Button variant="default" onClick={() => choose("tree")}>
              {t("Choose…")}
            </Button>
          )}
        </Group>
        <Group align="flex-end" gap="xs" wrap="nowrap">
          <TextInput
            style={{ flex: 1 }}
            label={t("Media folder")}
            description={t("Where the tree's photos and documents are. Gramps calls it the base path for relative media paths.")}
            value={mediaPath}
            onChange={(e) => setMediaPath(e.currentTarget.value)}
            onBlur={() => !current && runCheck(dbPath, mediaPath)}
          />
          {listing?.can_pick_folder && (
            <Button variant="default" onClick={() => choose("media")}>
              {t("Choose…")}
            </Button>
          )}
        </Group>
        {checking && <Loader size="sm" />}
        {current?.problem && <Alert color="red">{grampsProblemText(current.problem)}</Alert>}
        {current && !current.problem && current.open_in_gramps && (
          <Alert color="yellow" title={t("Locked")}>
            <Stack gap={6}>
              <Text size="sm">{t("You can use this tree, but nothing can be changed in it here while it's locked.")}</Text>
              <GrampsLockNotice
                lock={current.lock}
                onUnlock={async () => {
                  await unlockGrampsTree({ dbPath: dbPath.trim() });
                  await runCheck(dbPath, mediaPath);
                  setListing(await fetchGrampsTrees());
                }}
              />
            </Stack>
          </Alert>
        )}
        {current && !current.problem && <MediaSummary info={current} />}
        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose} disabled={busy}>
            {t("Cancel")}
          </Button>
          {!ready && (
            <Button variant="default" onClick={() => runCheck(dbPath, mediaPath)} disabled={!dbPath.trim() || checking}>
              {t("Check")}
            </Button>
          )}
          <Button onClick={handleUse} loading={busy} disabled={!ready}>
            {t("Use this tree")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
