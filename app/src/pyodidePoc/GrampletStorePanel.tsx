// Browse the Gramplet Store's catalog (gramplet-store/catalog.json, see
// grampletStore.ts's own top comment) and install/update/remove Gramplets
// from it. Opened from MenuBar.tsx's Gramplets menu ("Gramplet Store…"),
// gated on the same GRAMPLET_AUTHOR_PERMISSION as its "New Gramplet…" --
// see grampletMedia.ts's own doc comment for why authoring needs a higher
// bar than ordinary Media edit rights. A single flat list rather than
// Mantine's Accordion (not used anywhere else in this codebase) -- Card +
// an inline Collapse-on-click detail, the same "> Options" disclosure
// pattern ExportDialog.tsx already uses, kept consistent rather than
// introducing a new component family for one dialog. Two tabs, one per
// kind (types.ts's GrampletKind): Gramplets (run from the Gramplets menu)
// first, View Gramplets (the panel under each list) second -- the search
// box and the Install/Update/Remove all buttons apply to the open tab.
import { useEffect, useState } from "react";
import {
  Alert, Anchor, Badge, Button, Card, Group, Loader, Modal, SimpleGrid, Stack, Tabs, Text, TextInput,
} from "@mantine/core";
import { canAuthorGramplets, fetchGramplets } from "./grampletMedia";
import { grampletKind } from "./grampletManifest";
import { confirmDialog } from "../store/confirmDialog";
import {
  DEFAULT_CATALOG_URL,
  fetchCatalog,
  findInstalledEntry,
  hasCatalogUpdate,
  needsNewerApp,
  installFromCatalog,
  removeGramplet,
  resolveCatalogAssetUrl,
  updateFromCatalog,
  wasEditedSinceInstall,
} from "./grampletStore";
import { acknowledgeGrampletStoreNews } from "./grampletStoreNews";
import { OBJECT_TYPES, OBJECT_TYPE_LABELS } from "./objectEndpoints";
import { N_, t } from "../i18n/i18n";
import type { CatalogEntry, Gramplet, GrampletKind } from "./types";
import { entryDescription, entryName, grampletName } from "./grampletText";
import { displayCategory } from "./grampletMenu";

type LoadStatus = "loading" | "ready" | "error";

/** Matches CatalogEntry.category/author/name against `query`, case-
 * insensitive -- a plain substring filter is plenty for a few dozen
 * entries; nothing here needs FilterBar's own GOQL machinery. */
function matches(entry: CatalogEntry, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    entry.name.toLowerCase().includes(q) ||
    entry.description.toLowerCase().includes(q) ||
    entryName(entry).toLowerCase().includes(q) ||
    entryDescription(entry).toLowerCase().includes(q) ||
    entry.category.toLowerCase().includes(q) ||
    displayCategory(entry.category).toLowerCase().includes(q) ||
    entry.author.toLowerCase().includes(q)
  );
}

/** The views an entry can be added to, by name ("Person, Family"), or
 * All when it names every type or none. */
export function viewsLabel(views: string[] | undefined): string {
  if (!views || views.length === 0 || OBJECT_TYPES.every((type) => views.includes(type))) return t("All");
  return views.map((view) => t(OBJECT_TYPE_LABELS[view] ?? view)).join(", ");
}

export function GrampletStorePanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [installed, setInstalled] = useState<Gramplet[]>([]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<GrampletKind>("window");
  // Which entry's Install/Update/Remove button is mid-request -- disables
  // just that one row's buttons rather than the whole dialog, so browsing
  // (or acting on a different entry) isn't blocked by one in-flight call.
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  // "Install all" runs across the currently-filtered list rather than the
  // whole catalog, so narrowing with the search box first scopes it -- a
  // separate busy/error pair from the per-row ones above since it isn't
  // tied to any single entry.
  const [installingAll, setInstallingAll] = useState(false);
  const [installAllError, setInstallAllError] = useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [updateAllError, setUpdateAllError] = useState<string | null>(null);
  const [removingAll, setRemovingAll] = useState(false);
  const [removeAllError, setRemoveAllError] = useState<string | null>(null);

  function load() {
    setStatus("loading");
    setError("");
    Promise.all([fetchCatalog(), fetchGramplets()])
      .then(([entries, gramplets]) => {
        setCatalog(entries);
        setInstalled(gramplets);
        setStatus("ready");
        // Everything shown here now counts as seen by the daily check.
        acknowledgeGrampletStoreNews(entries, gramplets);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
      });
  }

  useEffect(load, []);

  async function handleInstall(entry: CatalogEntry) {
    if (!canAuthorGramplets()) return;
    setBusyId(entry.id);
    setActionError(null);
    try {
      const built = await installFromCatalog(entry);
      setInstalled((prev) => [...prev, built]);
    } catch (err) {
      setActionError({ id: entry.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdate(entry: CatalogEntry, gramplet: Gramplet) {
    if (!canAuthorGramplets()) return;
    if (
      wasEditedSinceInstall(gramplet) &&
      !(await confirmDialog(
        t('Update "{name}"? You\'ve customized this Gramplet\'s code since installing it, so updating will overwrite your changes with the Store\'s current version. You can undo it from History.').replace("{name}", grampletName(gramplet)),
        N_("Update")
      ))
    ) {
      return;
    }
    setBusyId(entry.id);
    setActionError(null);
    try {
      const updated = await updateFromCatalog(gramplet, entry);
      setInstalled((prev) => prev.map((g) => (g.handle === updated.handle ? updated : g)));
    } catch (err) {
      setActionError({ id: entry.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRemove(entry: CatalogEntry, gramplet: Gramplet) {
    if (!canAuthorGramplets() || !gramplet.handle) return;
    if (!(await confirmDialog(t('Delete "{name}"? This removes it from the tree. You can undo it from History.').replace("{name}", grampletName(gramplet)), N_("Delete")))) return;
    setBusyId(entry.id);
    setActionError(null);
    try {
      await removeGramplet(gramplet.handle);
      setInstalled((prev) => prev.filter((g) => g.handle !== gramplet.handle));
    } catch (err) {
      setActionError({ id: entry.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  }

  const matching = catalog.filter((entry) => matches(entry, query.trim()));
  const countOf = (kind: GrampletKind) => matching.filter((entry) => grampletKind(entry) === kind).length;
  const visible = matching.filter((entry) => grampletKind(entry) === tab);
  const canAuthor = canAuthorGramplets();
  const pending = visible.filter((entry) => !findInstalledEntry(installed, entry.id) && !needsNewerApp(entry));
  // Same "scoped to the filtered list" behavior as Install all above --
  // narrowing with the search box first scopes Update all/Remove all too.
  const installedVisible = visible
    .map((entry) => ({ entry, gramplet: findInstalledEntry(installed, entry.id) }))
    .filter((x): x is { entry: CatalogEntry; gramplet: Gramplet } => !!x.gramplet);
  const updatableVisible = installedVisible.filter(({ entry, gramplet }) => hasCatalogUpdate(gramplet, entry) && !needsNewerApp(entry));

  async function handleInstallAll() {
    if (!canAuthorGramplets() || pending.length === 0) return;
    setInstallingAll(true);
    setInstallAllError(null);
    const failures: string[] = [];
    for (const entry of pending) {
      try {
        const built = await installFromCatalog(entry);
        setInstalled((prev) => [...prev, built]);
      } catch (err) {
        failures.push(`${entryName(entry)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failures.length > 0) setInstallAllError(failures.join("; "));
    setInstallingAll(false);
  }

  async function handleUpdateAll() {
    if (!canAuthorGramplets() || updatableVisible.length === 0) return;
    const editedCount = updatableVisible.filter(({ gramplet }) => wasEditedSinceInstall(gramplet)).length;
    if (
      editedCount > 0 &&
      !(await confirmDialog(
        `Update all ${updatableVisible.length} Gramplet(s)? ${editedCount} of them ${
          editedCount === 1 ? "has" : "have"
        } been customized since installing -- updating will overwrite ${
          editedCount === 1 ? "its" : "their"
        } changes with the Store's current version. Each update can be undone from History, one at a time.`,
        "Update"
      ))
    ) {
      return;
    }
    setUpdatingAll(true);
    setUpdateAllError(null);
    const failures: string[] = [];
    for (const { entry, gramplet } of updatableVisible) {
      try {
        const updated = await updateFromCatalog(gramplet, entry);
        setInstalled((prev) => prev.map((g) => (g.handle === updated.handle ? updated : g)));
      } catch (err) {
        failures.push(`${entryName(entry)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failures.length > 0) setUpdateAllError(failures.join("; "));
    setUpdatingAll(false);
  }

  async function handleRemoveAll() {
    if (!canAuthorGramplets() || installedVisible.length === 0) return;
    if (
      !(await confirmDialog(
        `Remove all ${installedVisible.length} installed Gramplet(s)? This removes them from the tree entirely, including any you've customized since installing. Each one can be undone from History, one at a time.`
      ))
    ) {
      return;
    }
    setRemovingAll(true);
    setRemoveAllError(null);
    const failures: string[] = [];
    for (const { entry, gramplet } of installedVisible) {
      if (!gramplet.handle) continue;
      try {
        await removeGramplet(gramplet.handle);
        setInstalled((prev) => prev.filter((g) => g.handle !== gramplet.handle));
      } catch (err) {
        failures.push(`${entryName(entry)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failures.length > 0) setRemoveAllError(failures.join("; "));
    setRemovingAll(false);
  }

  return (
    <Modal opened onClose={onClose} title={t("Gramplet Store")} size="90%">
      {status === "loading" && <Loader size="sm" />}
      {status === "error" && (
        <Alert color="red" title={t("Couldn't load the Gramplet Store")}>
          <Stack gap="sm">
            <Text size="sm">{error}</Text>
            <Group>
              <Button size="xs" onClick={load}>
                {t("Retry")}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {status === "ready" && (
        <Stack gap="sm">
          <Group gap="sm" wrap="nowrap">
            <TextInput
              placeholder={t("Search by name, description, category or author")}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              autoFocus
              style={{ flex: 1 }}
            />
            <Button
              size="sm"
              variant="default"
              onClick={handleInstallAll}
              loading={installingAll}
              disabled={!canAuthor || pending.length === 0}
            >
              {t("Install all")}
            </Button>
            <Button
              size="sm"
              variant="default"
              onClick={handleUpdateAll}
              loading={updatingAll}
              disabled={!canAuthor || updatableVisible.length === 0}
            >
              {t("Update all")}
            </Button>
            <Button
              size="sm"
              variant="default"
              color="red"
              onClick={handleRemoveAll}
              loading={removingAll}
              disabled={!canAuthor || installedVisible.length === 0}
            >
              {t("Remove all")}
            </Button>
          </Group>
          {installAllError && (
            <Alert color="red" title={t("Some Gramplets failed to install")}>
              {installAllError}
            </Alert>
          )}
          {updateAllError && (
            <Alert color="red" title={t("Some Gramplets failed to update")}>
              {updateAllError}
            </Alert>
          )}
          {removeAllError && (
            <Alert color="red" title={t("Some Gramplets failed to remove")}>
              {removeAllError}
            </Alert>
          )}
          <Tabs value={tab} onChange={(value) => value && setTab(value as GrampletKind)}>
            <Tabs.List>
              <Tabs.Tab value="window">
                {t("Gramplets")} ({countOf("window")})
              </Tabs.Tab>
              <Tabs.Tab value="view">
                {t("View Gramplets")} ({countOf("view")})
              </Tabs.Tab>
            </Tabs.List>
          </Tabs>
          <Text size="sm" c="dimmed">
            {tab === "window"
              ? t("Gramplets open in their own window from the Gramplets menu, when you run them.")
              : t("View Gramplets show below a list and follow what you select there -- add one to a list with the + in its View Gramplets panel.")}
          </Text>
          {visible.length === 0 && (
            <Text size="sm" c="dimmed">
              {query.trim()
                ? t("No matches")
                : tab === "window"
                  ? t("No Gramplets in the Store yet.")
                  : t("No View Gramplets in the Store yet.")}
            </Text>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {visible.map((entry) => {
              const gramplet = findInstalledEntry(installed, entry.id);
              const updateAvailable = gramplet ? hasCatalogUpdate(gramplet, entry) : false;
              const busy = busyId === entry.id;
              return (
                <Card key={entry.id} withBorder padding="sm">
                  <Group justify="space-between" wrap="nowrap" align="flex-start">
                    <Group
                      gap="sm"
                      wrap="nowrap"
                      align="flex-start"
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {entry.iconUrl && (
                        <img
                          src={resolveCatalogAssetUrl(DEFAULT_CATALOG_URL, entry.iconUrl)}
                          alt=""
                          width={32}
                          height={32}
                          style={{ borderRadius: 4, flexShrink: 0 }}
                        />
                      )}
                      <Stack gap={2} style={{ minWidth: 0 }}>
                        <Group gap="xs" wrap="wrap">
                          <Text fw={600}>{entryName(entry)}</Text>
                          <Badge size="xs" variant="light">
                            {displayCategory(entry.category)}
                          </Badge>
                          {tab === "view" && (
                            <Badge size="xs" variant="outline" color="gray">
                              {viewsLabel(entry.views)}
                            </Badge>
                          )}
                          {entry.allowChanges && (
                            <Badge size="xs" color="red" variant="light">
                              {t("Changes your data")}
                            </Badge>
                          )}
                          {gramplet && !updateAvailable && (
                            <Badge size="xs" color="green" variant="light">
                              {t("Installed")}
                            </Badge>
                          )}
                          {updateAvailable && (
                            <Badge size="xs" color="orange" variant="light">
                              {t("Update available")}
                            </Badge>
                          )}
                        </Group>
                        <Text size="sm" c="dimmed">
                          {entryDescription(entry)}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {entry.author} · v{entry.version}
                          {entry.license && <> · {entry.license}</>}
                          {entry.help && (
                            <>
                              {" · "}
                              <Anchor href={entry.help} target="_blank" rel="noopener noreferrer" size="xs">
                                {t("Help")}
                              </Anchor>
                            </>
                          )}
                          {entry.homepage && (
                            <>
                              {" · "}
                              <Anchor href={entry.homepage} target="_blank" rel="noopener noreferrer" size="xs">
                                {t("Homepage")}
                              </Anchor>
                            </>
                          )}
                        </Text>
                        {entry.source && (
                          <Text size="xs" c="dimmed">
                            {t("Includes code from {0}, at commit {1}")
                              .replace("{0}", entry.source.from.replace(/^https:\/\/github\.com\//, ""))
                              .replace("{1}", entry.source.commit.slice(0, 7))}
                          </Text>
                        )}
                        {needsNewerApp(entry) && (
                          <Text size="xs" c="orange">
                            {t("Needs Gramps Connect {0} or newer.").replace("{0}", entry.requires ?? "")}
                          </Text>
                        )}
                        {gramplet && tab === "window" && (
                          <Text size="xs" c="green">
                            {t("Open it from the Gramplets menu.")}
                          </Text>
                        )}
                      </Stack>
                    </Group>
                    <Group gap="xs" wrap="nowrap">
                      {!gramplet && (
                        <Button size="xs" onClick={() => handleInstall(entry)} loading={busy} disabled={!canAuthor || needsNewerApp(entry)}>
                          {t("Install")}
                        </Button>
                      )}
                      {gramplet && updateAvailable && (
                        <Button size="xs" onClick={() => handleUpdate(entry, gramplet)} loading={busy} disabled={!canAuthor || needsNewerApp(entry)}>
                          {t("Update")}
                        </Button>
                      )}
                      {gramplet && (
                        <Button
                          size="xs"
                          variant="default"
                          color="red"
                          onClick={() => handleRemove(entry, gramplet)}
                          loading={busy}
                          disabled={!canAuthor}
                        >
                          {t("Remove")}
                        </Button>
                      )}
                    </Group>
                  </Group>
                  {actionError?.id === entry.id && (
                    <Alert color="red" mt="xs">
                      {actionError.message}
                    </Alert>
                  )}
                </Card>
              );
            })}
          </SimpleGrid>
        </Stack>
      )}
    </Modal>
  );
}
