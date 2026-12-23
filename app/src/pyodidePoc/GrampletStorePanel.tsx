// Browse the Gramplet Store's catalog (gramplet-store/catalog.json, see
// grampletStore.ts's own top comment) and install/update/remove Gramplets
// from it. Opened from MenuBar.tsx's Gramplets menu ("Gramplet Store…"),
// gated on the same GRAMPLET_AUTHOR_PERMISSION as its "New Gramplet…" --
// see grampletMedia.ts's own doc comment for why authoring needs a higher
// bar than ordinary Media edit rights. A single flat list rather than
// Mantine's Accordion (not used anywhere else in this codebase) -- Card +
// an inline Collapse-on-click detail, the same "> Options" disclosure
// pattern ExportDialog.tsx already uses, kept consistent rather than
// introducing a new component family for one dialog. Two filters that work
// together (storeFilters.ts): by status, starting with what's new or needs
// an update, and by what a Gramplet is for. The Install/Update/Remove these
// buttons apply to what the filters and the search box leave.
import { useEffect, useState } from "react";
import {
  Alert, Anchor, Badge, Button, Card, Chip, Group, Loader, Modal, SegmentedControl, SimpleGrid, Stack, Text, TextInput,
} from "@mantine/core";
import { canAuthorGramplets, fetchGramplets } from "./grampletMedia";
import { grampletKind } from "./grampletManifest";
import { confirmDialog, confirmShowing } from "../store/confirmDialog";
import {
  fetchCatalog,
  findInstalledEntry,
  hasCatalogUpdate,
  needsNewerApp,
  installFromCatalog,
  removeGramplet,
  updateFromCatalog,
  wasEditedSinceInstall,
} from "./grampletStore";
import { acknowledgeGrampletStoreNews } from "./grampletStoreNews";
import { OBJECT_TYPE_LABELS } from "./objectEndpoints";
import { VIEWS } from "../store/views";
import {
  isForEveryView, matchesScope, matchesStatus, needsUpdate, scopeTypes, type StoreScope, type StoreStatus,
} from "./storeFilters";
import { N_, t } from "../i18n/i18n";
import type { CatalogEntry, Gramplet } from "./types";
import { entryDescription, entryName, grampletName } from "./grampletText";
import { displayCategory } from "./grampletMenu";
import { StoreScreenshot, StoreScreenshotViewer } from "./StoreScreenshot";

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
  if (!views || isForEveryView(views)) return t("All");
  return views.map((view) => t(OBJECT_TYPE_LABELS[view] ?? view)).join(", ");
}

const STATUS_LABELS: Record<StoreStatus, string> = {
  todo: N_("New or needs update"),
  installed: N_("Installed"),
  all: N_("All"),
};

/** A list's own name in the sidebar ("People"). */
function scopeLabel(scope: StoreScope): string {
  if (scope === "all") return t("All");
  if (scope === "general") return t("General");
  return t(VIEWS.find((view) => view.key === scope)?.label ?? scope);
}

export function GrampletStorePanel({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [installed, setInstalled] = useState<Gramplet[]>([]);
  const [query, setQuery] = useState("");
  const [storeStatus, setStoreStatus] = useState<StoreStatus>("todo");
  const [scope, setScope] = useState<StoreScope>("all");
  // Entries installed, updated or removed since a filter was last chosen,
  // and whether each was an update. They stay where they are, showing the
  // result, instead of vanishing under the pointer once they no longer
  // match the status.
  const [acted, setActed] = useState<ReadonlyMap<string, boolean>>(new Map());
  const markActed = (entry: CatalogEntry, updated = false) =>
    setActed((prev) => new Map(prev).set(entry.id, updated || !!prev.get(entry.id)));
  /** The entry whose picture is open full size. */
  const [viewing, setViewing] = useState<CatalogEntry | null>(null);
  // Which entry's Install/Update/Remove button is mid-request -- disables
  // just that one row's buttons rather than the whole dialog, so browsing
  // (or acting on a different entry) isn't blocked by one in-flight call.
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ id: string; message: string } | null>(null);
  // "Install these" runs across the currently-filtered list rather than the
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
      markActed(entry);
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
      markActed(entry, true);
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
      markActed(entry);
      setInstalled((prev) => prev.filter((g) => g.handle !== gramplet.handle));
    } catch (err) {
      setActionError({ id: entry.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  }

  const matching = catalog.filter((entry) => matches(entry, query.trim()));
  // Each filter's counts are of what choosing it would show, given the
  // search and the other filter.
  const inScope = matching.filter((entry) => matchesScope(entry, scope));
  const statusCount = (value: StoreStatus) => inScope.filter((entry) => matchesStatus(entry, installed, value)).length;
  const scopeCount = (value: StoreScope) =>
    matching.filter((entry) => matchesScope(entry, value) && matchesStatus(entry, installed, storeStatus)).length;
  const updatesFirst = (entry: CatalogEntry) => (acted.get(entry.id) || needsUpdate(entry, installed) ? 0 : 1);
  const visible = inScope.filter((entry) => acted.has(entry.id) || matchesStatus(entry, installed, storeStatus));
  if (storeStatus === "todo") visible.sort((a, b) => updatesFirst(a) - updatesFirst(b));
  const canAuthor = canAuthorGramplets();
  const pending = visible.filter((entry) => !findInstalledEntry(installed, entry.id) && !needsNewerApp(entry));
  // Same "scoped to the filtered list" behavior as Install these above --
  // narrowing with the search box first scopes the other two too.
  const installedVisible = visible
    .map((entry) => ({ entry, gramplet: findInstalledEntry(installed, entry.id) }))
    .filter((x): x is { entry: CatalogEntry; gramplet: Gramplet } => !!x.gramplet);
  const updatableVisible = installedVisible.filter(({ entry, gramplet }) => hasCatalogUpdate(gramplet, entry) && !needsNewerApp(entry));

  async function handleInstallAll() {
    if (!canAuthorGramplets() || pending.length === 0) return;
    const question = pending.length === 1
      ? t('Install "{name}"? You can undo it from History.').replace("{name}", entryName(pending[0]))
      : t("Install these {count} Gramplets? Each one can be undone from History.").replace("{count}", String(pending.length));
    if (!(await confirmDialog(question, N_("Install"), { confirmVariant: "filled" }))) return;
    setInstallingAll(true);
    setInstallAllError(null);
    const failures: string[] = [];
    for (const entry of pending) {
      try {
        const built = await installFromCatalog(entry);
        markActed(entry);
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
    const edited = updatableVisible.filter(({ gramplet }) => wasEditedSinceInstall(gramplet)).map(({ gramplet }) => grampletName(gramplet));
    let question = updatableVisible.length === 1
      ? t('Update "{name}"? You can undo it from History.').replace("{name}", grampletName(updatableVisible[0].gramplet))
      : t("Update these {count} Gramplets? Each one can be undone from History.").replace("{count}", String(updatableVisible.length));
    if (edited.length > 0) {
      question += " " + t("Updating will overwrite the changes you've made to the code of: {names}.").replace("{names}", edited.join(", "));
    }
    // Red only when someone's own changes would be overwritten.
    if (!(await confirmDialog(question, N_("Update"), edited.length > 0 ? undefined : { confirmVariant: "filled" }))) return;
    setUpdatingAll(true);
    setUpdateAllError(null);
    const failures: string[] = [];
    for (const { entry, gramplet } of updatableVisible) {
      try {
        const updated = await updateFromCatalog(gramplet, entry);
        markActed(entry, true);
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
    const question = installedVisible.length === 1
      ? t('Delete "{name}"? This removes it from the tree. You can undo it from History.').replace("{name}", grampletName(installedVisible[0].gramplet))
      : t("Remove these {count} Gramplets? This deletes them from the tree, with any changes you've made to them. Each one can be undone from History.")
        .replace("{count}", String(installedVisible.length));
    if (!(await confirmDialog(question, N_("Remove")))) return;
    setRemovingAll(true);
    setRemoveAllError(null);
    const failures: string[] = [];
    for (const { entry, gramplet } of installedVisible) {
      if (!gramplet.handle) continue;
      try {
        await removeGramplet(gramplet.handle);
        markActed(entry);
        setInstalled((prev) => prev.filter((g) => g.handle !== gramplet.handle));
      } catch (err) {
        failures.push(`${entryName(entry)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (failures.length > 0) setRemoveAllError(failures.join("; "));
    setRemovingAll(false);
  }

  return (
    // The Escape that answers a confirmation reaches this dialog too.
    <Modal opened onClose={() => { if (!confirmShowing()) onClose(); }} title={t("Gramplet Store")} size="90%" closeOnEscape={!viewing}>
      {viewing && <StoreScreenshotViewer entry={viewing} onClose={() => setViewing(null)} />}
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
              {t("Install these")}{pending.length > 0 && ` (${pending.length})`}
            </Button>
            <Button
              size="sm"
              variant="default"
              onClick={handleUpdateAll}
              loading={updatingAll}
              disabled={!canAuthor || updatableVisible.length === 0}
            >
              {t("Update these")}{updatableVisible.length > 0 && ` (${updatableVisible.length})`}
            </Button>
            <Button
              size="sm"
              variant="default"
              color="red"
              onClick={handleRemoveAll}
              loading={removingAll}
              disabled={!canAuthor || installedVisible.length === 0}
            >
              {t("Remove these")}{installedVisible.length > 0 && ` (${installedVisible.length})`}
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
          <SegmentedControl
            size="xs"
            value={storeStatus}
            onChange={(value) => {
              setStoreStatus(value as StoreStatus);
              setActed(new Map());
            }}
            data={(Object.keys(STATUS_LABELS) as StoreStatus[]).map((value) => ({
              value,
              label: `${t(STATUS_LABELS[value])} (${statusCount(value)})`,
            }))}
            style={{ alignSelf: "flex-start" }}
          />
          <Chip.Group
            value={scope}
            onChange={(value) => {
              setScope(value as StoreScope);
              setActed(new Map());
            }}
          >
            <Group gap="xs">
              {["all", "general", ...scopeTypes(catalog)].map((value) => (
                <Chip key={value} value={value} size="xs">
                  {scopeLabel(value)} ({scopeCount(value)})
                </Chip>
              ))}
            </Group>
          </Chip.Group>
          {scope !== "all" && (
            <Text size="sm" c="dimmed">
              {scope === "general"
                ? t("Gramplets open in their own window from the Gramplets menu, when you run them.")
                : t("View Gramplets show below a list and follow what you select there -- add one to a list with the + in its View Gramplets panel.")}
            </Text>
          )}
          {visible.length === 0 && (
            <Group gap="sm">
              <Text size="sm" c="dimmed">
                {storeStatus === "todo" && inScope.length > 0
                  ? t("Nothing new here: these are all installed and up to date.")
                  : t("No matches")}
              </Text>
              {storeStatus !== "all" && inScope.length > 0 && (
                <Button size="compact-sm" variant="light" onClick={() => setStoreStatus("all")}>
                  {t("Show all")} ({inScope.length})
                </Button>
              )}
            </Group>
          )}
          <SimpleGrid type="container" cols={{ base: 1, "560px": 2, "900px": 3, "1800px": 4 }} spacing="sm">
            {visible.map((entry) => {
              const gramplet = findInstalledEntry(installed, entry.id);
              const updateAvailable = gramplet ? hasCatalogUpdate(gramplet, entry) : false;
              const busy = busyId === entry.id;
              return (
                <Card key={entry.id} withBorder padding="sm">
                  <Stack gap={4} mb="sm" style={{ minWidth: 0 }}>
                    <Text fw={600}>{entryName(entry)}</Text>
                    <Group gap="xs" wrap="wrap">
                      <Badge size="xs" variant="light">
                        {displayCategory(entry.category)}
                      </Badge>
                      <Badge size="xs" variant="outline" color="gray">
                        {grampletKind(entry) === "window" ? t("General") : viewsLabel(entry.views)}
                      </Badge>
                      {entry.allowChanges && (
                        <Badge size="xs" color="red" variant="light">
                          {t("Changes your data")}
                        </Badge>
                      )}
                    </Group>
                    <Group gap="xs" wrap="wrap">
                      {!gramplet && (
                        <Badge size="xs" color="blue" variant="filled">
                          {t("New")}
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
                      {needsNewerApp(entry) && (
                        <Text size="xs" c="orange">
                          {t("Needs Gramps Connect {0} or newer.").replace("{0}", entry.requires ?? "")}
                        </Text>
                      )}
                      {gramplet && grampletKind(entry) === "window" && (
                        <Text size="xs" c="green">
                          {t("Open it from the Gramplets menu.")}
                        </Text>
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
                  </Stack>
                  {/* At the bottom, so pictures line up across a row. */}
                  <Card.Section withBorder mt="auto">
                    <StoreScreenshot entry={entry} onOpen={() => setViewing(entry)} />
                  </Card.Section>
                  <Group gap="xs" wrap="nowrap" pt="sm">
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
