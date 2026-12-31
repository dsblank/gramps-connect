import { Fragment, lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { Badge, Box, Button, Divider, Group, Indicator, Loader, Menu, Text } from "@mantine/core";
import { getToken, hasPermissions, isGuest } from "../auth/auth";
import { addDesktopTranslations, getI18nSnapshot, subscribe as subscribeI18n, t, N_ } from "../i18n/i18n";
import { ImportDialog } from "./ImportDialog";
import { ImportMediaDialog } from "./ImportMediaDialog";
import { ExportDialog } from "./ExportDialog";
import { DeleteAllDialog } from "./DeleteAllDialog";
import { ManageTreesDialog } from "./ManageTreesDialog";
import { ReportDialog } from "./ReportDialog";
import { ReindexDialog } from "./ReindexDialog";
import { PlaceLanguageRepairDialog } from "./PlaceLanguageRepairDialog";
import { EstimateDatesDialog } from "./EstimateDatesDialog";
import { MediaCheckDialog } from "./MediaCheckDialog";
import { subscribeMediaCheckRequests } from "../store/mediaCheckOpener";
import { ConfirmTaskDialog } from "./ConfirmTaskDialog";
import { RestoreBackupDialog } from "./RestoreBackupDialog";
import { MakeBackupDialog } from "./MakeBackupDialog";
import { ManagePaymentsDialog } from "./ManagePaymentsDialog";
import { MoveToHostDialog } from "./MoveToHostDialog";
import { getHostedPlan, loadHostedPlan, subscribeHostedPlan } from "../store/hostedPlan";
import { isDesktopServer } from "../store/desktopTrees";
import { checkRepairDatabase, upgradeSchema } from "../store/toolsApi";
import { SystemInfoDialog } from "./SystemInfoDialog";
import { ResearcherDialog } from "./ResearcherDialog";
import { AboutDialog } from "./AboutDialog";
import { FeedbackDialog } from "./FeedbackDialog";
import { DocumentationDialog } from "./DocumentationDialog";
import { formatHash } from "../hash";
import { getHomePersonHandle } from "../store/homePersonPreference";
import { GENERATED_VIEW, VIEWS, type ViewConfig } from "../store/views";
import { BLOG_URL, DISCUSSION_FORUM_URL } from "../config";
import { getBlogNewsCount, markBlogNewsSeen, subscribeBlogNews } from "../store/blogNews";
import { listReports, REPORT_CATEGORIES, type ReportSummary } from "../store/reportsApi";
import { EDITABLE_TYPES, type UseDraftStack } from "../store/draftStack";
import { startMediaExport } from "../store/startExport";
import { openFilePicker, pickAndAddMedia } from "../store/addMedia";
import { canAuthorGramplets, fetchGramplets, GRAMPLET_AUTHOR_PERMISSION, uploadGrampletZip } from "../pyodidePoc/grampletMedia";
import { grampletMenuGroups } from "../pyodidePoc/grampletMenu";
import {
  getGrampletStoreNews,
  onOpenGrampletStoreRequest,
  subscribeGrampletStoreNews,
} from "../pyodidePoc/grampletStoreNews";
import { MAX_GRAMPLET_WINDOWS, openGrampletWindow } from "../store/grampletWindows";
import { logActivity } from "../store/activityLog";
import type { Gramplet } from "../pyodidePoc/types";
import { grampletName } from "../pyodidePoc/grampletText";
import { useStoreText } from "../pyodidePoc/useStoreText";
import { notifications } from "@mantine/notifications";
import { clearAllOpfs } from "../store/opfs";
import { confirmDialog } from "../store/confirmDialog";

import { canChangeData } from "../pyodidePoc/grampletCommit";
import { newTitle } from "../i18n/typePhrases";
import { inViewMode, useViewMode, viewLabel } from "../store/viewMode";
// pyodidePoc/ pulls in prismjs/react-simple-code-editor -- lazy since a
// session that never opens "New Gramplet…" never fetches either.
// GRAMPLET_AUTHOR_PERMISSION below is a plain string constant from the same
// directory's grampletMedia.ts, not GrampletEditDialog.tsx itself, so
// importing it plainly doesn't pull prismjs/react-simple-code-editor in
// regardless.
const GrampletEditDialog = lazy(() =>
  import("../pyodidePoc/GrampletEditDialog").then((m) => ({ default: m.GrampletEditDialog })));

// Same lazy-load reasoning as GrampletEditDialog just above.
const GrampletStorePanel = lazy(() =>
  import("../pyodidePoc/GrampletStorePanel").then((m) => ({ default: m.GrampletStorePanel })));

// Matches gramps-web-api's PERMISSIONS map (auth/const.py) -- both granted
// at ROLE_OWNER and above.
const PERM_IMPORT_FILE = "ImportFile";
const PERM_DEL_OBJ_BATCH = "BatchDeleteObjects";
// ROLE_ADMIN-only -- same gate ManageTreesDialog.tsx itself checks before
// rendering anything, so a non-admin never even sees the menu item.
const PERM_VIEW_OTHER_TREE = "ViewOtherTree";
// Exporting itself needs no permission (any logged-in user may POST to the
// exporters endpoint), but *delivering* the result does: the finished file
// is handed over as a Media object the client creates, tags and describes
// (store/jobsPromote.ts), so a user who can't do that would watch the
// export succeed and then fail on the way out. Checking EditObject alone
// covers the whole promotion: it's granted from ROLE_EDITOR up, and every
// role holding it also holds AddObject (which arrives one role earlier, at
// ROLE_CONTRIBUTOR) -- so a contributor, who could upload the file but not
// then tag it, is correctly excluded too.
const PERM_ADD_TREE = "AddTree";
const PERM_EDIT_OBJ = "EditObject";
// Creating a Person needs only this. Creating a Family needs it *and*
// EditObject -- families.py's FamiliesResource.post() checks both, because
// adding a Family also rewrites its parents' Person records (family_list).
const PERM_ADD_OBJ = "AddObject";
// ROLE_OWNER-level per-tree maintenance permissions -- the Tools menu, kept
// distinct from AdministrationDialog.tsx's ROLE_ADMIN-only (site-wide)
// scope. See toolsApi.ts's own doc comment for why each of these needs no
// fresh JWT except restore-from-backup.
const PERM_TRIGGER_REINDEX = "TriggerReindex";
const PERM_REPAIR_TREE = "RepairTree";
const PERM_UPGRADE_SCHEMA = "UpgradeSchema";

interface MenuItemSpec {
  label: string;
  /** gramps-web-api permission name(s) required to show this item (see
   * auth/const.py's PERMISSIONS map) -- omitted means every logged-in user
   * sees it; an array requires all of them. */
  perm?: string | string[];
  onClick?: () => void;
  /** Renders a divider above this item -- used to set a destructive action
   * apart from the rest of its menu. */
  separatorBefore?: boolean;
  danger?: boolean;
  /** Turns this item into a submenu. Mutually exclusive with onClick. */
  children?: MenuItemSpec[];
  /** Shown greyed out and unclickable -- an informational row ("No
   * Gramplets installed"). */
  disabled?: boolean;
  /** A small glyph at the right end of the row (e.g. ✎ for a Gramplet that
   * changes data), with `hintLabel` as its tooltip text. */
  hint?: string;
  hintLabel?: string;
  /** A count shown at the right end of the row (e.g. new Gramplets in the
   * Store) -- omitted or 0 shows nothing. Takes the place of `hint`. */
  badge?: number;
  badgeLabel?: string;
}

interface AppMenuProps {
  label: string;
  items: MenuItemSpec[];
  /** Called each time the dropdown opens -- lets a menu whose contents
   * come from the server (Reports) hold off fetching until someone
   * actually looks at it. */
  onOpen?: () => void;
  /** A small dot on the menu's own button: something inside it is new. */
  indicator?: boolean;
  indicatorLabel?: string;
}

/** One row of a dropdown: a plain item, or a submenu when it has children.
 * Recursive, though nothing nests deeper than one level today. */
function AppMenuItem({ item }: { item: MenuItemSpec }) {
  const body = item.children ? (
    <Menu.Sub>
      <Menu.Sub.Target>
        <Menu.Sub.Item>{t(item.label)}</Menu.Sub.Item>
      </Menu.Sub.Target>
      <Menu.Sub.Dropdown>
        {item.children.map((child) => (
          <AppMenuItem key={child.label} item={child} />
        ))}
      </Menu.Sub.Dropdown>
    </Menu.Sub>
  ) : (
    <Menu.Item
      onClick={item.onClick}
      c={item.danger ? "red" : undefined}
      disabled={item.disabled}
      rightSection={
        item.badge ? (
          <Badge size="xs" circle title={item.badgeLabel} aria-label={item.badgeLabel}>
            {item.badge}
          </Badge>
        ) : item.hint ? (
          <Text span size="xs" c="dimmed" title={item.hintLabel} aria-label={item.hintLabel}>
            {item.hint}
          </Text>
        ) : undefined
      }
    >
      {t(item.label)}
    </Menu.Item>
  );
  return (
    <>
      {item.separatorBefore && <Divider />}
      {body}
    </>
  );
}

/** One top-level dropdown in the bar. Filters items down to ones the
 * current user is permitted to see; if that leaves nothing, the dropdown
 * still opens but shows a single disabled row rather than the menu
 * disappearing or being unclickable -- keeps the bar's layout stable as
 * items land menu by menu instead of the whole row reflowing each time.
 * The row's wording tells the two empty cases apart: a menu with no real
 * items yet ("Nothing here yet") vs. one whose items all got filtered out
 * by hasPermissions() ("You don't have permission..."), so a restricted
 * user doesn't read the latter as "this feature isn't built." */
function AppMenu({ label, items, onOpen, indicator, indicatorLabel }: AppMenuProps) {
  const visibleItems = items.filter(
    (item) => !item.perm || hasPermissions(...(Array.isArray(item.perm) ? item.perm : [item.perm]))
  );
  const restricted = items.length > 0 && visibleItems.length === 0;
  return (
    <Menu shadow="md" width={200} position="bottom-start" onOpen={onOpen}>
      <Menu.Target>
        <Indicator disabled={!indicator} size={7} offset={4} title={indicator ? indicatorLabel : undefined}>
          <Button variant="subtle" size="xs" aria-label={indicator && indicatorLabel ? `${label} (${indicatorLabel})` : undefined}>
            {label}
          </Button>
        </Indicator>
      </Menu.Target>
      <Menu.Dropdown>
        {visibleItems.length === 0 ? (
          <Menu.Item disabled>
            {restricted ? t("You don't have permission to use this menu.") : t("Nothing here yet")}
          </Menu.Item>
        ) : (
          visibleItems.map((item) => (
            <Fragment key={item.label}>
              <AppMenuItem item={item} />
            </Fragment>
          ))
        )}
      </Menu.Dropdown>
    </Menu>
  );
}

// Fetched once per session, on the first open of the Reports menu, and
// shared by every MenuBar instance (App.tsx renders one of two header
// layouts, and swaps between them on resize). The list is fixed for the
// life of the server process -- it's the set of installed report plugins,
// not tree data -- so there's nothing to invalidate.
let reportsPromise: Promise<ReportSummary[]> | null = null;

function loadReports(): Promise<ReportSummary[]> {
  if (!reportsPromise) {
    reportsPromise = (async () => listReports(await getToken()))().catch((err) => {
      // Don't cache the failure: the next open should try again.
      reportsPromise = null;
      throw err;
    });
  }
  return reportsPromise;
}

/** The Reports menu's items: one submenu per report category, in desktop
 * Gramps' own order (REPORT_CATEGORIES), skipping any category no
 * installed report belongs to. */
function reportMenuItems(reports: ReportSummary[], onPick: (id: string) => void): MenuItemSpec[] {
  return REPORT_CATEGORIES.flatMap(({ category, label }) => {
    const inCategory = reports.filter((report) => report.category === category);
    if (inCategory.length === 0) return [];
    return [
      {
        label: t(label),
        children: inCategory.map((report) => ({
          label: t(report.name),
          onClick: () => onPick(report.id),
        })),
      },
    ];
  });
}

/** A menu item that navigates rather than opening something -- written to
 * the same location.hash channel useHistorySync listens on, so it lands in
 * browser history like any other view switch. */
/** Tools > Update local cache: throws away this browser's copy of
 * the tree (every view's OPFS cache, see opfs.ts) and reloads the page, so
 * every list is fetched afresh. For when the server's data changed in a way
 * the cache check (cacheMeta.ts) can't see -- the tree pointed at a
 * different database, a file swapped on the server. Nothing on the server
 * is touched, so it needs no permission. */
async function reloadDataFromServer() {
  const ok = await confirmDialog(
    t("Throw away this browser's copy of the tree and download it again from the server? Nothing on the server changes. On a large tree the download takes a while."),
    t("Update"),
    { confirmVariant: "filled" },
  );
  if (!ok) return;
  await clearAllOpfs();
  window.location.reload();
}

function goTo(viewKey: string) {
  window.location.hash = formatHash({ viewKey, handle: null });
}

function goToHomePersonGraphs() {
  const handle = getHomePersonHandle();
  window.location.hash = handle
    ? formatHash({ viewKey: "tree", subject: { type: "person", handle } })
    : formatHash({ viewKey: "tree", handle: null });
}

/** The desktop-Gramps-style menu bar, following ~/gramps/gramps'
 * viewmanager.py menu layout and order. Only the menus with something in
 * them are shown: desktop Gramps' Edit and Tools are left out until they
 * have items, rather than standing empty ("Nothing here yet"). Add now has
 * its first two items -- New Person/Family, opening the stacked create
 * dialogs in EditDialogs.tsx (see draftStack.ts). */
interface MenuBarProps {
  /** Owned by App.tsx, not here -- see its doc comment on why: the header
   * swaps between two MenuBar instances on resize, and only one is ever
   * mounted at a time, so state local to this component wouldn't survive
   * that. */
  draftStack: UseDraftStack;
  /** Called after ManageTreesDialog renames the currently active tree, so
   * App.tsx's header wordmark can pick up the new name without a page
   * reload -- see App.tsx's refreshTreeName doc comment. */
  onTreeRenamed: () => void;
}

/** The rail's views split at Output: the ordinary Gramps lists (People to
 * Tags) before it, the app's own lists from Output down. */
function viewGroups(): { gramps: ViewConfig[]; appViews: ViewConfig[] } {
  const available = inViewMode(isGuest() ? VIEWS.filter((view) => view.key !== "topics") : VIEWS);
  const gramps = VIEWS.slice(0, VIEWS.indexOf(GENERATED_VIEW));
  return { gramps: available.filter((v) => gramps.includes(v)), appViews: available.filter((v) => !gramps.includes(v)) };
}

const NO_GRAMPLETS: Gramplet[] = [];

export function MenuBar({ draftStack, onTreeRenamed }: MenuBarProps) {
  const simple = useViewMode() === "simple";
  const { gramps, appViews } = viewGroups();
  const [importOpened, setImportOpened] = useState(false);
  const [importMediaOpened, setImportMediaOpened] = useState(false);
  const [exportOpened, setExportOpened] = useState(false);
  const [deleteAllOpened, setDeleteAllOpened] = useState(false);
  const [manageTreesOpened, setManageTreesOpened] = useState(false);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  // null until the first load finishes, so the menu says "Loading…" rather
  // than briefly claiming nothing is installed.
  const [treeGramplets, setTreeGramplets] = useState<Gramplet[] | null>(null);
  useStoreText(treeGramplets ?? NO_GRAMPLETS);
  const [reportId, setReportId] = useState<string | null>(null);
  const [systemInfoOpened, setSystemInfoOpened] = useState(false);
  const [researcherOpened, setResearcherOpened] = useState(false);
  const [feedbackOpened, setFeedbackOpened] = useState(false);
  const [aboutOpened, setAboutOpened] = useState(false);
  const [documentationOpened, setDocumentationOpened] = useState(false);
  const [grampletOpened, setGrampletOpened] = useState(false);
  const [grampletStoreOpened, setGrampletStoreOpened] = useState(false);
  // Daily Store check's findings (grampletStoreNews.ts): a dot on the
  // Gramplets menu, a count on "Gramplet Store…"; its toast's Open button
  // asks this component (which owns the dialog) to open the Store.
  const storeNews = useSyncExternalStore(subscribeGrampletStoreNews, getGrampletStoreNews);
  const storeNewsCount = storeNews.newCount + storeNews.updateCount;
  useEffect(() => onOpenGrampletStoreRequest(() => setGrampletStoreOpened(true)), []);
  // Daily blog check's findings (blogNews.ts): a dot on Help, a count on
  // Help > Gramps Connect Blog & Tours, cleared by opening the blog from there.
  const blogNewsCount = useSyncExternalStore(subscribeBlogNews, getBlogNewsCount);
  const [reindexOpened, setReindexOpened] = useState(false);
  const [placeLanguageRepairOpened, setPlaceLanguageRepairOpened] = useState(false);
  const [mediaCheckOpened, setMediaCheckOpened] = useState(false);
  const [estimateOpened, setEstimateOpened] = useState(false);
  // The Media pane's missing-file notice opens it too.
  useEffect(() => subscribeMediaCheckRequests(() => setMediaCheckOpened(true)), []);
  const [checkRepairOpened, setCheckRepairOpened] = useState(false);
  const [upgradeSchemaOpened, setUpgradeSchemaOpened] = useState(false);
  const [restoreOpened, setRestoreOpened] = useState(false);
  const [backupOpened, setBackupOpened] = useState(false);
  const [moveOpened, setMoveOpened] = useState(false);
  // Manage payments… exists only for the owner of a tree at a host.
  const hostedPlan = useSyncExternalStore(subscribeHostedPlan, getHostedPlan);
  const [paymentsOpened, setPaymentsOpened] = useState(false);
  useEffect(() => {
    if (!getHostedPlan() && hasPermissions("EditTree")) loadHostedPlan().catch(() => {});
  }, []);
  // Move to a Host… exists only in the desktop app.
  const [isDesktop, setIsDesktop] = useState(false);
  useEffect(() => {
    isDesktopServer().then(setIsDesktop);
  }, []);

  // App.tsx mounts a second MenuBar when the header switches layouts, so
  // the fetch is deduplicated in loadReports() and only its result is
  // per-instance state. An error leaves `reports` empty, which AppMenu
  // already renders as the standard "Nothing here yet" row.
  const [reportsRequested, setReportsRequested] = useState(false);
  useEffect(() => {
    if (!reportsRequested) return;
    let cancelled = false;
    loadReports()
      .then((list) => {
        if (!cancelled) setReports(list);
      })
      .catch((err) => console.error("failed to list reports", err));
    return () => {
      cancelled = true;
    };
  }, [reportsRequested]);

  // Refetched on every open of the Gramplets menu, so one installed or
  // edited since (here or by someone else) shows up -- cheap, since
  // fetchGramplets() only re-downloads manifests whose checksum changed.
  function loadWindowGramplets() {
    fetchGramplets({ fresh: true })
      .then(setTreeGramplets)
      .catch((err) => {
        console.error("failed to list Gramplets", err);
        setTreeGramplets((current) => current ?? []);
      });
  }

  /** The tree's Gramplets, under the Store, New and Upload items and set
   * off from them by a line. Someone who can't use those three sees only
   * the Gramplets, so an empty menu has to say why. */
  function grampletMenuItems(): MenuItemSpec[] {
    const canAuthor = canAuthorGramplets();
    const items = installedGrampletItems();
    if (items.length === 0) return canAuthor ? [] : [{ label: t("No Gramplets installed"), disabled: true }];
    return items.map((item, i) => (i === 0 && canAuthor ? { ...item, separatorBefore: true } : item));
  }

  function installedGrampletItems(): MenuItemSpec[] {
    if (treeGramplets === null) return [{ label: t("Loading…"), disabled: true }];
    const groups = grampletMenuGroups(treeGramplets, t("Other"));
    const item = (gramplet: Gramplet): MenuItemSpec => ({
      label: `${grampletName(gramplet)}…`,
      onClick: () => openWindowGramplet(gramplet),
      ...(gramplet.allowChanges ? { hint: "✎", hintLabel: t("Changes data") } : {}),
    });
    if (groups.length === 1 && groups[0].category === null) return groups[0].gramplets.map(item);
    return groups.map((group) => ({ label: t(group.category ?? ""), children: group.gramplets.map(item) }));
  }

  function openWindowGramplet(gramplet: Gramplet) {
    const opened = openGrampletWindow(gramplet);
    if (opened === "opened") logActivity({ kind: "gramplet", id: gramplet.id, name: grampletName(gramplet) });
    if (opened === "full") {
      notifications.show({
        color: "orange",
        title: t("Too many Gramplet windows"),
        message: `${t("Close a Gramplet window first -- at most this many can be open at once:")} ${MAX_GRAMPLET_WINDOWS}`,
      });
    }
  }

  // Report names come from whatever plugins the server has installed --
  // unlike i18n.ts's static desktopStrings list, there's no way to know
  // them ahead of time, so they're translated as a separate batch once
  // loaded (see addDesktopTranslations' doc comment). Depends on `lang` too:
  // the report list itself is cached for the session (loadReports()), but a
  // language change needs this batch re-translated for the new language.
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  useEffect(() => {
    if (reports.length > 0) addDesktopTranslations(reports.map((r) => r.name));
  }, [reports, lang]);

  return (
    <>
      {/* Never wraps: the header it sits in has a fixed height, so a
          second line would render straight through the bottom of it and
          end up behind the search box. Whoever places the bar decides what
          happens when it doesn't fit -- AppHeader.tsx gives it a row of its
          own that scrolls sideways. */}
      <Group gap={2} wrap="nowrap">
        {!simple && <AppMenu
          label={t("Family Trees")}
          items={[
            {
              label: N_("Manage Family Trees…"),
              perm: PERM_VIEW_OTHER_TREE,
              onClick: () => setManageTreesOpened(true),
            },
            {
              label: N_("Import…"),
              perm: PERM_IMPORT_FILE,
              separatorBefore: true,
              children: [
                { label: N_("Family Tree…"), onClick: () => setImportOpened(true) },
                { label: N_("Media…"), onClick: () => setImportMediaOpened(true) },
              ],
            },
            {
              label: N_("Export…"),
              perm: PERM_EDIT_OBJ,
              children: [
                { label: N_("Family Tree…"), onClick: () => setExportOpened(true) },
                { label: N_("Media…"), onClick: startMediaExport },
              ],
            },
            {
              label: N_("Make Backup…"),
              perm: PERM_EDIT_OBJ,
              onClick: () => setBackupOpened(true),
              separatorBefore: true,
            },
            {
              label: N_("Restore from Backup…"),
              perm: [PERM_IMPORT_FILE, PERM_DEL_OBJ_BATCH],
              onClick: () => setRestoreOpened(true),
              danger: true,
            },
            ...(isDesktop
              ? [{
                  label: N_("Move to a Host…"),
                  perm: PERM_ADD_TREE,
                  separatorBefore: true,
                  onClick: () => setMoveOpened(true),
                }]
              : []),
            ...(hostedPlan?.payments
              ? [{
                  label: N_("Manage payments…"),
                  separatorBefore: true,
                  onClick: () => setPaymentsOpened(true),
                }]
              : []),
          ]}
        />}
        {(!simple || hasPermissions(PERM_ADD_OBJ)) && <AppMenu
          label={t("Add")}
          // "story" is in EDITABLE_TYPES only so EditButton.tsx's shared
          // eligibility check offers Edit on an existing story note (see
          // draftStack.ts's own doc comment) -- filtered back out here
          // since a blank story has no person to attach to; the only way
          // to create one is the person-scoped "+ Add a story" generate
          // flow (NotesSection.tsx's AddStoryControl, via
          // storyApi.ts's generatePersonStory).
          items={[
            ...EDITABLE_TYPES.filter((type) => type !== "story" && (!simple || type === "person")).map((type) => ({
              label: `${newTitle(type)}…`,
              // Family alone needs EditObject too -- families.py's
              // FamiliesResource.post() checks both, because adding a
              // Family also rewrites its parents' Person records
              // (family_list). Every other type's resource has no such
              // post() override (confirmed against gramps-web-api's
              // events/places/sources/citations/repositories/notes/tags.py),
              // so plain AddObject is correct for the rest.
              perm: type === "family" ? [PERM_ADD_OBJ, PERM_EDIT_OBJ] : PERM_ADD_OBJ,
              onClick: () => draftStack.openDraft(type),
            })),
            // Media has no create dialog: a new one always starts from a
            // file, so this opens the file picker instead (store/addMedia.ts).
            { label: simple ? t("Add a photo…") : t("Add Media…"), perm: PERM_ADD_OBJ, onClick: pickAndAddMedia },
          ]}
        />}
        {/* None needs a permission: Map/Timeline read data the app already
            has cached locally, and Graphs' per-open fetch needs nothing
            beyond being logged in, same as opening any other table. Each is
            a route rather than a dialog (see hash.ts), so picking one is an
            ordinary navigation -- App.tsx renders it over the whole content
            area, and Back returns to the table you came from. */}
        <AppMenu
          label={t("_View")}
          items={[
            // A query box over the server's own full-text index
            // (SearchView.tsx), across every object type at once, not the
            // per-view local-cache search boxes each table's own FilterBar
            // already has.
            { label: N_("Search all"), onClick: () => goTo("search") },
            // The tree's shared Gramps bookmarks (BookmarksView.tsx).
            { label: N_("Bookmarks"), onClick: () => goTo("bookmarks") },
            // Records this user opened, kept in the browser (VisitedView.tsx).
            { label: N_("Visited"), onClick: () => goTo("visited") },
            // The same server index as Search all, listed newest change
            // first instead of by a query (ChangedView.tsx).
            ...(simple ? [] : [{ label: N_("Change Log"), onClick: () => goTo("changed") }]),
            // What Contributors added and nobody has connected yet
            // (UnconnectedView.tsx): for whoever can connect it.
            ...(canChangeData() && !simple ? [{ label: N_("Needs connecting"), onClick: () => goTo("unconnected") }] : []),
            // Deleted records, to restore (TrashView.tsx), which takes the
            // same permissions as undoing any change.
            ...(canChangeData() && !simple ? [{ label: N_("Trash"), onClick: () => goTo("trash") }] : []),
            // "all": unscoped, unlike a record's own Map/Timeline buttons
            // (VisualButtons.tsx), which open these on just that record.
            { label: N_("Map all"), onClick: () => goTo("map"), separatorBefore: true },
            { label: N_("Timeline all"), onClick: () => goTo("timeline") },
            // A chart needs a root (TreeView.tsx), so this roots it on the
            // home person; with none set, TreeView's own person picker.
            { label: N_("Graphs, home person"), onClick: goToHomePersonGraphs },
            // Every view the left-hand rail has an icon for, so one hidden
            // from the rail (Preferences > General > Sidebar) is still a
            // click away. Taken from the same list as the rail (store/
            // views.ts's VIEWS) so the menu and the rail can't drift apart:
            // the Gramps lists first, in a submenu, then the app's own
            // (Output and the rest) from Output down. Discussions is left
            // out for Guests, matching the rail (Sidebar.tsx).
            ...(simple
              ? gramps.map((view, i) => ({ label: viewLabel(view), separatorBefore: i === 0, onClick: () => goTo(view.key) }))
              : [{
                  label: N_("Lists"),
                  separatorBefore: true,
                  children: gramps.map((view) => ({ label: view.label, onClick: () => goTo(view.key) })),
                }]),
            ...appViews.map((view) => ({ label: view.label, onClick: () => goTo(view.key) })),
          ]}
        />
        {/* Per-tree maintenance actions, all ROLE_OWNER-level -- distinct
            from UserMenu.tsx's Administration dialog, which is scoped to
            ROLE_ADMIN (site-wide) capabilities only. See toolsApi.ts. */}
        {!simple && <><AppMenu
          label={t("Tools")}
          items={[
            // Local to this browser, so offered to everyone -- unlike the
            // server-side maintenance below, which needs owner rights.
            { label: N_("Update local cache…"), onClick: () => void reloadDataFromServer() },
            {
              label: N_("Rebuild Search Index…"),
              perm: PERM_TRIGGER_REINDEX,
              onClick: () => setReindexOpened(true),
              separatorBefore: true,
            },
            {
              label: N_("Check and Repair Database…"),
              perm: PERM_REPAIR_TREE,
              onClick: () => setCheckRepairOpened(true),
            },
            {
              label: N_("Upgrade Database Schema…"),
              perm: PERM_UPGRADE_SCHEMA,
              onClick: () => setUpgradeSchemaOpened(true),
            },
            {
              label: N_("Fix Place Name Languages…"),
              perm: PERM_EDIT_OBJ,
              onClick: () => setPlaceLanguageRepairOpened(true),
            },
            {
              // Gramps' Media Verify: missing files, full computer
              // locations, duplicates (MediaCheckDialog.tsx).
              label: N_("Check Media Files…"),
              perm: PERM_EDIT_OBJ,
              onClick: () => setMediaCheckOpened(true),
            },
            // Saves whole transactions, so it needs Editor rights or above.
            ...(canChangeData() ? [{
              label: N_("Estimate Birth and Death Dates…"),
              onClick: () => setEstimateOpened(true),
            }] : []),
            {
              label: N_("Delete items…"),
              perm: PERM_DEL_OBJ_BATCH,
              onClick: () => setDeleteAllOpened(true),
              separatorBefore: true,
              danger: true,
            },
          ]}
        />
        {/* (Window) Gramplets -- Python from the Gramplet Store, run on
            demand in their own window (GrampletWindow.tsx). Separate from
            Reports, which are the server's own report plugins. */}
        <AppMenu
          label={t("Gramplets")}
          items={[
            {
              // Browse/install/update/remove from gramplet-store/catalog.json
              // (see GrampletStorePanel.tsx's own top comment) -- installing
              // or updating one is an authoring action, so it's gated on the
              // same permission as New Gramplet below. See
              // grampletMedia.ts's GRAMPLET_AUTHOR_PERMISSION doc comment
              // (discussion #4, F9): Gramplet code runs in the browser of
              // everyone who uses it, so authoring needs a higher bar than
              // editing an ordinary Media object does.
              label: N_("Gramplet Store…"),
              perm: GRAMPLET_AUTHOR_PERMISSION,
              onClick: () => setGrampletStoreOpened(true),
              badge: storeNewsCount,
              badgeLabel: t("New in the Gramplet Store"),
            },
            {
              // Opens GrampletEditDialog.tsx, defaulting to a Gramplet (the
              // kind this menu lists); its Kind choice switches to a View
              // Gramplet.
              label: N_("New Gramplet…"),
              perm: GRAMPLET_AUTHOR_PERMISSION,
              onClick: () => setGrampletOpened(true),
            },
            {
              // A Gramplet with several files, built outside the app
              // (gramplet.json, gramplet.py, and its other modules).
              label: N_("Upload Gramplet Zip…"),
              perm: GRAMPLET_AUTHOR_PERMISSION,
              onClick: () =>
                openFilePicker(
                  ([file]) => {
                    if (!file) return;
                    uploadGrampletZip(file)
                      .then(() => {
                        void fetchGramplets({ fresh: true });
                        notifications.show({ message: t("Gramplet added: {0}").replace("{0}", file.name) });
                      })
                      .catch((err: unknown) =>
                        notifications.show({ color: "red", message: err instanceof Error ? err.message : String(err) }));
                  },
                  ".zip",
                  false
                ),
            },
            ...grampletMenuItems(),
          ]}
          onOpen={loadWindowGramplets}
          indicator={storeNewsCount > 0}
          indicatorLabel={t("New in the Gramplet Store")}
        />
        <AppMenu
          label={t("Reports")}
          items={reportMenuItems(reports, setReportId)}
          onOpen={() => setReportsRequested(true)}
        /></>}
        {/* Documentation, System Information, Researcher and About need no
            permission to open: Documentation and About are prose about the
            app itself, the same for every reader, and someone with the
            fewest privileges is the one most likely to be new and want
            them. System Information reads /api/metadata/server/, which every
            logged-in user may call (it's a ProtectedResource, not a
            permissioned one) -- and reporting a bug is exactly what a
            reader with no privileges still needs to be able to do.
            Researcher (ResearcherDialog.tsx) reads
            /api/metadata/researcher/, same deal -- its Edit button is what's
            actually gated, on EditTree, inside the dialog itself rather than
            here on the menu item, so every user can still see who to
            contact about the tree even if they can't change it. (The
            Gramplet Store moved to the Gramplets menu.) */}
        <AppMenu
          label={t("Help")}
          indicator={blogNewsCount > 0}
          indicatorLabel={t("New on the Gramps Connect blog")}
          items={[
            {
              // The prose that used to live in an in-app Overview dialog
              // now lives in the wiki instead, so it can be edited (and
              // linked to) without a release -- see the wiki's own
              // Overview.md. Rendered in-app (DocumentationDialog.tsx,
              // fetched live from the wiki's raw content) rather than just
              // opening github.com, so it reads like part of the app; an
              // "Open on GitHub" link inside the dialog still reaches the
              // real wiki for anyone who wants to edit or comment.
              label: N_("Documentation"),
              onClick: () => setDocumentationOpened(true),
            },
            { label: N_("System Information"), onClick: () => setSystemInfoOpened(true) },
            { label: N_("Researcher"), onClick: () => setResearcherOpened(true) },
            {
              // The Gramps Discourse forum's gramps-connect category, where
              // questions and discussion happen (see the wiki's FAQ). Opens
              // in a new tab rather than in-app: it's a live site needing
              // its own login to post.
              label: N_("Discussion Forum"),
              onClick: () =>
                window.open(DISCUSSION_FORUM_URL, "_blank", "noopener"),
            },
            { label: t("Send Feedback"), onClick: () => setFeedbackOpened(true) },
            {
              // The project's blog (release news and how-tos), on GitHub
              // Pages -- not a tree's own Blog view. A new tab, like the
              // forum. Opening it marks every post found so far as seen.
              label: t("Gramps Connect Blog & Tours"),
              badge: blogNewsCount,
              badgeLabel: blogNewsCount === 1 ? t("1 new post") : t("{count} new posts").replace("{count}", String(blogNewsCount)),
              onClick: () => {
                markBlogNewsSeen();
                window.open(BLOG_URL, "_blank", "noopener");
              },
            },
            { label: N_("_About"), onClick: () => setAboutOpened(true), separatorBefore: true },
          ]}
        />
      </Group>
      <ManageTreesDialog
        opened={manageTreesOpened}
        onClose={() => setManageTreesOpened(false)}
        onTreeRenamed={onTreeRenamed}
      />
      <ImportDialog opened={importOpened} onClose={() => setImportOpened(false)} />
      <ImportMediaDialog opened={importMediaOpened} onClose={() => setImportMediaOpened(false)} />
      <ExportDialog opened={exportOpened} onClose={() => setExportOpened(false)} />
      <DeleteAllDialog opened={deleteAllOpened} onClose={() => setDeleteAllOpened(false)} />
      <ReindexDialog opened={reindexOpened} onClose={() => setReindexOpened(false)} />
      <PlaceLanguageRepairDialog opened={placeLanguageRepairOpened} onClose={() => setPlaceLanguageRepairOpened(false)} />
      {estimateOpened && <EstimateDatesDialog onClose={() => setEstimateOpened(false)} />}
      {mediaCheckOpened && <MediaCheckDialog opened onClose={() => setMediaCheckOpened(false)} />}
      <ConfirmTaskDialog
        opened={checkRepairOpened}
        onClose={() => setCheckRepairOpened(false)}
        title={t("Check and Repair Database")}
        description={t("Runs Gramps' integrity checker against this family tree, fixing broken references and other structural issues it finds along the way.")}
        runningMessage={t("Checking and repairing… this may take a while.")}
        successMessage={t("Check and repair completed.")}
        run={checkRepairDatabase}
      />
      <ConfirmTaskDialog
        opened={upgradeSchemaOpened}
        onClose={() => setUpgradeSchemaOpened(false)}
        title={t("Upgrade Database Schema")}
        description={t("Upgrades this family tree's database (and its undo log) to the schema version this server's Gramps build expects. Only needed after a server upgrade flags this tree as out of date.")}
        runningMessage={t("Upgrading schema… this may take a while.")}
        successMessage={t("Schema upgrade completed.")}
        run={upgradeSchema}
      />
      <MakeBackupDialog opened={backupOpened} onClose={() => setBackupOpened(false)} />
      {hostedPlan?.payments && (
        <ManagePaymentsDialog hosted={hostedPlan} opened={paymentsOpened} onClose={() => setPaymentsOpened(false)} />
      )}
      {isDesktop && <MoveToHostDialog opened={moveOpened} onClose={() => setMoveOpened(false)} />}
      <RestoreBackupDialog opened={restoreOpened} onClose={() => setRestoreOpened(false)} />
      <ReportDialog reportId={reportId} onClose={() => setReportId(null)} />
      <SystemInfoDialog opened={systemInfoOpened} onClose={() => setSystemInfoOpened(false)} />
      <ResearcherDialog opened={researcherOpened} onClose={() => setResearcherOpened(false)} />
      <FeedbackDialog opened={feedbackOpened} onClose={() => setFeedbackOpened(false)} />
      <AboutDialog opened={aboutOpened} onClose={() => setAboutOpened(false)} />
      <DocumentationDialog opened={documentationOpened} onClose={() => setDocumentationOpened(false)} />
      {grampletOpened && (
        <Suspense
          fallback={
            <Box style={{ position: "fixed", inset: 0, zIndex: 300 }}>
              <Loader size="sm" style={{ position: "absolute", top: "50%", left: "50%" }} />
            </Box>
          }
        >
          <GrampletEditDialog target={{ kind: "new", defaultKind: "window" }} onClose={() => setGrampletOpened(false)} />
        </Suspense>
      )}
      {grampletStoreOpened && (
        <Suspense
          fallback={
            <Box style={{ position: "fixed", inset: 0, zIndex: 300 }}>
              <Loader size="sm" style={{ position: "absolute", top: "50%", left: "50%" }} />
            </Box>
          }
        >
          <GrampletStorePanel onClose={() => setGrampletStoreOpened(false)} />
        </Suspense>
      )}
    </>
  );
}
