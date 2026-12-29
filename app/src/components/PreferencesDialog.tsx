import { useEffect, useState, useSyncExternalStore } from "react";
import { HelpTranslateSwitch } from "./HelpTranslate";
import {
  Divider,
  Group,
  Modal,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Tabs,
  Text,
  useMantineColorScheme,
} from "@mantine/core";
import { DisplaySettingsPanel, TREE_SECTIONS, type TreeSection } from "./DisplaySettingsPanel";
import { LocalSettingsSection } from "./LocalSettingsSection";
import { SidebarSettings } from "./SidebarSettings";
import { getI18nSnapshot, setLanguage, subscribe as subscribeI18n, t, N_ } from "../i18n/i18n";
import { fetchLanguages } from "../store/translationsApi";
import {
  browserNotificationsBlocker,
  disableBrowserNotifications,
  enableBrowserNotifications,
  isBrowserNotificationsEnabled,
  type NotificationBlocker,
} from "../store/browserNotifications";
import { canAuthorGramplets } from "../pyodidePoc/grampletMedia";
import { hasPermissions } from "../auth/auth";
import { confirmDialog, confirmShowing } from "../store/confirmDialog";
import { setListLayout, useListLayout, type ListLayout } from "../store/listLayout";
import { isNewsCheckEnabled, setNewsCheckEnabled } from "../store/newsCheck";

const BLOCKER_MESSAGES: Record<NotificationBlocker, string> = {
  insecure: N_("Not available here: browsers only allow notifications on a secure (https://) connection."),
  unsupported: N_("This browser doesn't support notifications."),
  denied: N_("Your browser has blocked notifications for this site. Allow them in the browser's site settings, then turn this on again."),
};

const ENGLISH_OPTION = { value: "en", label: "English" };

/** Cached across mounts, same dedup pattern as MenuBar.tsx's reportsPromise
 * -- fixed for the life of the session (which locales are bootstrapped
 * doesn't change without a redeploy, and neither does the server's
 * installed `gramps` build), so there's nothing to invalidate. */
let languageOptionsPromise: Promise<{ value: string; label: string }[]> | null = null;

/** The language picker's options: the intersection of "locales this app has
 * static frontend/addons strings for" (app/public/lang/index.json, written
 * by scripts/bootstrap-translations.py) and "locales this server's
 * installed gramps build can live-translate the desktop vocabulary into"
 * (GET /api/translations/) -- offering a language missing from either side
 * would translate only some of the app rather than silently do nothing, so
 * the intersection is the honest "will visibly do something" set. Native
 * names come from the server rather than a hardcoded list here, the same
 * way gramps-web's own language picker gets them
 * (GrampsjsViewSettingsUser.js's _fetchDataLang()). */
function loadLanguageOptions(): Promise<{ value: string; label: string }[]> {
  if (!languageOptionsPromise) {
    languageOptionsPromise = (async () => {
      const [available, languages, names] = await Promise.all([
        fetch("/lang/index.json").then((res) => (res.ok ? res.json() : [])).catch(() => [] as string[]),
        fetchLanguages(),
        // Each language's own name from Gramps' latest catalogs, shipped with
        // the app: a server whose Gramps lacks a catalog answers "German"
        // where this says "Deutsch".
        fetch("/lang/names.json")
          .then((res): Promise<Record<string, string>> => (res.ok ? res.json() : Promise.resolve({})))
          .catch((): Record<string, string> => ({})),
      ]);
      const availableSet = new Set<string>(available);
      const options = languages
        .filter((l) => availableSet.has(l.language))
        .map((l) => ({ value: l.language, label: names[l.language] || l.native }));
      return [ENGLISH_OPTION, ...options];
    })().catch((err) => {
      languageOptionsPromise = null;
      throw err;
    });
  }
  return languageOptionsPromise;
}

function LanguagePicker({ onSendingChange }: { onSendingChange: (open: boolean) => void }) {
  const { lang } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  const [options, setOptions] = useState([ENGLISH_OPTION]);
  useEffect(() => {
    loadLanguageOptions()
      .then(setOptions)
      .catch((err) => console.error("failed to load language list", err));
  }, []);
  return (
    <Stack gap="lg">
      <Select
        label={t("Language")}
        w={260}
        data={options}
        value={lang}
        onChange={(value) => value && setLanguage(value)}
        allowDeselect={false}
        comboboxProps={{ withinPortal: true }}
      />
      <HelpTranslateSwitch onSendingChange={onSendingChange} />
    </Stack>
  );
}

/** Light, Dark, or Auto -- following the computer's own setting (the
 * app's default, main.tsx's defaultColorScheme="auto"). Mantine keeps the
 * choice in localStorage. */
function ColorSchemeToggle() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>{t("Appearance")}</Text>
      <SegmentedControl
        w={300}
        value={colorScheme}
        onChange={(value) => setColorScheme(value as "light" | "dark" | "auto")}
        data={[
          { label: t("Light"), value: "light" },
          { label: t("Dark"), value: "dark" },
          { label: t("Auto"), value: "auto" },
        ]}
      />
      {colorScheme === "auto" && (
        <Text size="xs" c="dimmed">{t("Follows your computer's light or dark setting.")}</Text>
      )}
    </Stack>
  );
}

/** Researcher mode's lists as tables or cards (store/listLayout.ts). */
function ListLayoutToggle() {
  const layout = useListLayout();
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>{t("Lists")}</Text>
      <SegmentedControl
        w={300}
        aria-label={t("Lists")}
        value={layout}
        onChange={(value) => setListLayout(value as ListLayout)}
        data={[
          { label: t("Table"), value: "table" },
          { label: t("Cards"), value: "cards" },
        ]}
      />
      <Text size="xs" c="dimmed">{t("How lists look in Researcher mode. Viewer mode always shows cards.")}</Text>
    </Stack>
  );
}

/** Toggle for the opt-in browser Notification side-channel -- separate from
 * Mantine's own in-app toast (always on), this is the "also notify me even
 * if this tab isn't focused" escalation, and browsers require it to be
 * requested from a real click. */
function BrowserNotificationsToggle() {
  // Read fresh on open: the browser's own permission can change behind our
  // back (blocked in site settings), which would leave a stored "on" that
  // silently does nothing -- shown as off, with the reason, instead.
  const [blocker, setBlocker] = useState(browserNotificationsBlocker);
  const [enabled, setEnabled] = useState(() => isBrowserNotificationsEnabled() && browserNotificationsBlocker() === null);
  return (
    <Stack gap={4}>
      <Switch
        label={t("Desktop notifications")}
        description={t("Also show alerts (new messages, finished reports and downloads) as notifications from your computer, while Gramps Connect is open in a tab.")}
        checked={enabled}
        disabled={blocker === "insecure" || blocker === "unsupported"}
        onChange={async (e) => {
          if (e.currentTarget.checked) {
            const granted = await enableBrowserNotifications();
            setEnabled(granted);
            setBlocker(granted ? null : browserNotificationsBlocker() ?? "denied");
          } else {
            disableBrowserNotifications();
            setEnabled(false);
          }
        }}
      />
      {blocker && (
        <Text size="xs" c="orange">
          {t(BLOCKER_MESSAGES[blocker])}
        </Text>
      )}
    </Stack>
  );
}

/** The one switch for the daily look at the project's own sites
 * (store/newsCheck.ts): blog posts for everyone, plus Gramplet Store news
 * for users who can install Gramplets. */
function NewsCheckToggle() {
  const [enabled, setEnabled] = useState(isNewsCheckEnabled);
  return (
    <Switch
      label={t("Check for Gramps Connect news")}
      description={
        canAuthorGramplets()
          ? t("Once a day, look for new posts on the Gramps Connect blog, new Gramplets in the Gramplet Store and updates to the ones installed in this tree, and let you know.")
          : t("Once a day, look for new posts on the Gramps Connect blog, and show a dot on the Help menu when there are some.")
      }
      checked={enabled}
      onChange={(e) => {
        const next = e.currentTarget.checked;
        setNewsCheckEnabled(next);
        setEnabled(next);
      }}
    />
  );
}

interface PreferencesDialogProps {
  opened: boolean;
  onClose: () => void;
  /** The tab it opens on: "general" (the default), "import", or one of the
   * tree's settings (e.g. "citations"), opened inside the tree's tab. */
  initialTab?: string;
  /** The open tree's name, for its tab; "This tree" until it's known. */
  treeName: string | null;
}

/** Every tab's height: as tall as most tabs need, less on a short window
 * (the Modal is at most 90% of it, less its title and the tab row). */
const BODY_HEIGHT = "min(40rem, calc(90dvh - 10rem))";

/** General's own tabs, down the left like the tree's. Like the tree's
 * Import, "transfer" (bringing settings in or out as a whole) comes last,
 * set apart by a line. */
type GeneralTab = "appearance" | "language" | "notifications" | "sidebar" | "transfer";
const GENERAL_TABS: { value: Exclude<GeneralTab, "transfer">; label: string }[] = [
  { value: "appearance", label: N_("Appearance") },
  { value: "language", label: N_("Language") },
  { value: "notifications", label: N_("Notifications") },
  { value: "sidebar", label: N_("Sidebar") },
];

type TreeTab = TreeSection | "import";
const isTreeTab = (tab: string | undefined): tab is TreeTab =>
  tab === "import" || TREE_SECTIONS.some((s) => s.value === tab);

/** Edit > Preferences' counterpart, first in UserMenu.tsx for every user.
 * Two tabs, saved in very different places:
 * - General: this browser's own choices, kept in localStorage and applied
 *   immediately -- no Save. Laid out like the tree's tab, with its own tabs
 *   down the left: Appearance, Language, Notifications (desktop
 *   notifications, the news check), Sidebar, and -- like the tree's
 *   Import -- Import & export (LocalSettingsSection's Export / Import /
 *   Reset settings).
 * - The tree's tab, named after the tree: DisplaySettingsPanel.tsx, the
 *   tree-wide settings stored in /api/trees/-/config, with its own tabs
 *   down the left (Dates, Names, Places, Citations, Living people, New
 *   records, and Import for those who can edit). Everyone can read them
 *   (they shape everything the app shows); only EditTree (Owner/Admin) can
 *   change them -- the panel goes read-only otherwise. One panel serves
 *   them all and stays mounted while the tabs change, so one Save keeps
 *   edits made on any of them, and closing with unsaved edits asks first. */
export function PreferencesDialog({ opened, onClose, initialTab, treeName }: PreferencesDialogProps) {
  const startTree = isTreeTab(initialTab) ? initialTab : null;
  const [outer, setOuter] = useState<"general" | "tree">(startTree ? "tree" : "general");
  const [treeTab, setTreeTab] = useState<TreeTab>(startTree ?? "dates");
  // Whether "Send my suggestions" is open on top; Escape then closes only that.
  const [sending, setSending] = useState(false);
  const [generalTab, setGeneralTab] = useState<GeneralTab>("appearance");
  const [dirty, setDirty] = useState<TreeSection[]>([]);
  const canEdit = hasPermissions("EditTree");
  useEffect(() => {
    if (!opened) return;
    setOuter(startTree ? "tree" : "general");
    setTreeTab(startTree ?? "dates");
    setGeneralTab("appearance");
  }, [opened, startTree]);

  const dirtyLabels = TREE_SECTIONS.filter((s) => dirty.includes(s.value)).map((s) => t(s.label));

  /** ×, Escape and the backdrop: unsaved tree edits are asked about first. */
  async function close() {
    if (confirmShowing()) return;
    if (dirty.length > 0) {
      const message = t("Discard your unsaved changes to {tabs}?").replace("{tabs}", dirtyLabels.join(", "));
      if (!(await confirmDialog(message, N_("Discard"), { cancelLabel: N_("Keep editing") }))) return;
    }
    onClose();
  }

  const treeLabel = treeName ?? t("This tree");
  const section = outer === "tree" ? treeTab : null;
  return (
    <Modal opened={opened} onClose={close} title={t("Preferences")} size="60rem" closeOnEscape={!sending}>
      <Tabs value={outer} onChange={(v) => v && setOuter(v as "general" | "tree")}>
        <Tabs.List>
          <Tabs.Tab value="general">{t("General")}</Tabs.Tab>
          <Tabs.Tab value="tree" title={treeLabel}>
            <Text inherit truncate maw="20rem">
              {treeLabel}
              {dirty.length > 0 ? " •" : ""}
            </Text>
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>
      {/* One fixed height for every tab, so the window doesn't change size
          as tabs change: what's in a tab scrolls, and the tree's Save bar
          stays in view below its settings. */}
      <div style={{ height: BODY_HEIGHT, display: "flex", flexDirection: "column", paddingTop: "var(--mantine-spacing-sm)" }}>
        {outer === "general" && (
          <Group align="stretch" wrap="nowrap" gap="md" style={{ flex: 1, minHeight: 0 }}>
            <Tabs orientation="vertical" value={generalTab} onChange={(v) => v && setGeneralTab(v as GeneralTab)}>
              <Tabs.List>
                {GENERAL_TABS.map((g) => (
                  <Tabs.Tab key={g.value} value={g.value}>
                    {t(g.label)}
                  </Tabs.Tab>
                ))}
                <Divider my={4} />
                <Tabs.Tab value="transfer">{t("Import & export")}</Tabs.Tab>
              </Tabs.List>
            </Tabs>
            <Stack gap="sm" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
              <Text size="sm" c="dimmed">
                {t("These settings are just for you, in this browser.")}
              </Text>
              <ScrollArea type="auto" offsetScrollbars style={{ flex: 1, minHeight: 0 }}>
                <Stack gap="md">
                  {generalTab === "appearance" && (
                    <>
                      <ColorSchemeToggle />
                      <ListLayoutToggle />
                    </>
                  )}
                  {generalTab === "language" && <LanguagePicker onSendingChange={setSending} />}
                  {generalTab === "notifications" && (
                    <>
                      <BrowserNotificationsToggle />
                      <NewsCheckToggle />
                    </>
                  )}
                  {generalTab === "sidebar" && <SidebarSettings />}
                  {generalTab === "transfer" && <LocalSettingsSection />}
                </Stack>
              </ScrollArea>
            </Stack>
          </Group>
        )}
        {/* Always mounted, so unsaved tree edits survive a look at General. */}
        <Group
          align="stretch"
          wrap="nowrap"
          gap="md"
          style={{ flex: 1, minHeight: 0, display: outer === "tree" ? undefined : "none" }}
        >
          <Tabs orientation="vertical" value={treeTab} onChange={(v) => v && setTreeTab(v as TreeTab)}>
            <Tabs.List>
              {TREE_SECTIONS.map((s) => (
                <Tabs.Tab key={s.value} value={s.value}>
                  {t(s.label)}
                  {dirty.includes(s.value) ? " •" : ""}
                </Tabs.Tab>
              ))}
              {canEdit && (
                <>
                  <Divider my={4} />
                  <Tabs.Tab value="import">{t("Import")}</Tabs.Tab>
                </>
              )}
            </Tabs.List>
          </Tabs>
          <Stack gap="sm" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <Text size="sm" c="dimmed">
              {t("These settings apply to everyone using this tree in Gramps Connect. Reports, exports, and other text the server formats keep the server's own settings.")}
            </Text>
            <DisplaySettingsPanel
              active={opened}
              section={section}
              onDirty={setDirty}
              onImported={(changed) => changed.length > 0 && setTreeTab(changed[0])}
            />
          </Stack>
        </Group>
      </div>
    </Modal>
  );
}
