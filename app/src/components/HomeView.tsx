import { useViewMode } from "../store/viewMode";
import { useEffect, useState, type ReactNode } from "react";
import { ActionIcon, Alert, Anchor, Box, Button, Checkbox, Group, Image, Loader, Modal, Paper, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { getToken, getTreeId, hasPermissions, isGuest } from "../auth/auth";
import { useDisplaySettings } from "../store/displaySettings";
import type { QueryItem } from "../store/api";
import { formatHash } from "../hash";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import {
  fetchHomeCounts, fetchRecentTopics, fetchLatestStories, fetchLatestBlogPosts, fetchRecentlyChanged, fetchHomePerson, fetchHomeFamily, STAT_VIEWS, timeAgo,
  fetchRecentlyVisited, fetchHomeBookmarks, fetchThumbs, thumbOf,
  type RecentItem, type Thumb, type StoryItem, type TopicItem, type BlogPostItem,
} from "../store/homeStats";
import {
  clearHomePersonHandle, getHomePersonHandle, homePersonOverridesLinked, loadLinkedPerson, resetHomePersonToLinked, setHomePersonHandle,
} from "../store/homePersonPreference";
import { resolveHomeFamily, setHomeFamilyHandle } from "../store/homeFamilyPreference";
import { EVENT_VIEW, FAMILY_VIEW, PERSON_VIEW } from "../store/views";
import { mediaThumbnailUrl } from "../store/mediaCrop";
import { useApiImageSrc } from "../store/apiImage";
import {
  fetchAnniversaryWindow, formatDaysUntil, formatWindow, formatYears, windowRange,
  getOnlyLivingPreference, setOnlyLivingPreference,
  type AnniversaryItem, type AnniversaryWindow,
} from "../store/upcomingAnniversaries";
import { BlogPostView } from "./BlogPostView";
import { WelcomeControl } from "./WelcomeControl";
import { CircleGlyphButton } from "./CircleGlyphButton";
import { RecordPicker } from "./RecordPicker";
import { personLabel, pickerResultLabel } from "./RefPickerField";
import { summaryLine } from "./related/summary";
import iconChat from "../assets/icons/chat-message.svg";
import iconStory from "../assets/icons/story-book.svg";
import iconBlog from "../assets/icons/blog-post.svg";
import { t } from "../i18n/i18n";
import { RecentActivityRows } from "./visuals/ActivityList";
import { showActivityTab, showRecordsTab } from "./visuals/VisitedView";
import { ManageTreesDialog, switchToTree } from "./ManageTreesDialog";
import { ImportDialog } from "./ImportDialog";
import { UseGrampsTreeDialog } from "./UseGrampsTreeDialog";
import { isDesktopServer } from "../store/desktopTrees";
import { useDraftStackContext } from "../store/draftStackContext";

const RECENT_LIMIT = 8;
const TOPIC_LIMIT = 5;
const STORY_LIMIT = 5;
const BLOG_LIMIT = 3;
const ANNIVERSARY_LIMIT = 8;
// How many weeks the arrows go either way: a year.
const ANNIVERSARY_WINDOWS = 52;

type Stage = "loading" | "ready" | "error";

/** BlogPostView's own onNavigate ("Show source details") from a context
 * with no aside/reference-detail pane to preview into -- same plain hash
 * assignment FloatingTopicWindow.tsx's own navigateAway already uses for
 * the same reason. */
function navigateAway(type: string, handle: string): void {
  window.location.hash = formatHash({ viewKey: type, handle });
}

/** #/home -- the page the Home icon at the top of the sidebar rail opens
 * (see Sidebar.tsx). A dashboard-style landing page, not another object
 * type: what's changed lately, who said what, and how big the tree is,
 * without picking a list first. Loads its own three small reads (see
 * homeStats.ts) rather than routing through a ViewStore -- nothing here is
 * a table a user filters or sorts, so there's no cache worth keeping. */
export function HomeView() {
  useDocumentTitle("Home — Gramps Connect");
  // A site admin with no tree yet -- typically right after creating the
  // server's first account -- has no tree to show an overview of.
  if (getTreeId() === null) return <NoTreeYet />;
  return <TreeHome />;
}

/** Home for a site admin who isn't in a tree yet: says what to do next and
 * opens the same Manage Family Trees dialog as the Family Trees menu. */
function NoTreeYet() {
  const [manageOpened, setManageOpened] = useState(false);
  return (
    // No side padding of its own: the heading lines up with the tree's name
    // in the top bar, like a list's name does.
    <Box py="md">
      <Title order={2} mb="md">{t("Home")}</Title>
      <Paper withBorder p="lg" radius="md" maw={560}>
        <Stack gap="sm" align="flex-start">
          <Title order={4}>{t("Create your first family tree")}</Title>
          <Text size="sm">
            {t("You're signed in as the administrator, but there's no family tree here yet. Create one, then open it to start adding people or to import a GEDCOM or Gramps file.")}
          </Text>
          <Button onClick={() => setManageOpened(true)}>{t("Create a family tree…")}</Button>
        </Stack>
      </Paper>
      <ManageTreesDialog opened={manageOpened} onClose={() => setManageOpened(false)} onTreeRenamed={() => {}} />
    </Box>
  );
}

/** Home's first card while the tree has no people: the ways to begin, in
 * plain words, so a new tree isn't just a page of zeros. Each opens what the
 * menus already offer (Family Trees > Manage > From Gramps…, Family Trees >
 * Import…, Add > New Person…), shown only to someone allowed to do it. The
 * card goes away by itself once the tree has a person. */
function GetStarted() {
  const draftStack = useDraftStackContext();
  const [desktop, setDesktop] = useState(false);
  const [fromGrampsOpen, setFromGrampsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const canUseGramps = desktop && hasPermissions("AddTree");
  const canImport = hasPermissions("ImportFile");
  const canAdd = draftStack !== null && hasPermissions("AddObject");

  useEffect(() => {
    let live = true;
    isDesktopServer().then((d) => { if (live) setDesktop(d); });
    return () => { live = false; };
  }, []);

  if (!canUseGramps && !canImport && !canAdd) return null;
  return (
    <Paper withBorder p="lg" radius="md" mb="lg" maw={720}>
      <Stack gap="sm">
        <Title order={4}>{t("Get started")}</Title>
        <Text size="sm">{t("This family tree is empty. How would you like to begin?")}</Text>
        {canUseGramps && (
          <StartChoice
            label={t("Use my family tree from Gramps…")}
            description={t("Open a tree you keep in Gramps on this computer, as it is. Nothing is copied.")}
            onClick={() => setFromGrampsOpen(true)}
          />
        )}
        {canImport && (
          <StartChoice
            label={t("Import a file…")}
            description={t("A GEDCOM file from another program or website, or a Gramps backup.")}
            onClick={() => setImportOpen(true)}
          />
        )}
        {canAdd && (
          <StartChoice
            label={t("Add the first person…")}
            description={t("Start from scratch, with yourself or anyone in the family.")}
            onClick={() => draftStack!.openDraft("person", undefined, {
              // Straight to the new person, off this card: Home doesn't
              // reload its counts, and the person is where to go next.
              afterSave: {
                run: async (handle) => {
                  // The first person is where the tree starts: the Home
                  // Person, unless one was already chosen.
                  if (getHomePersonHandle() === null) setHomePersonHandle(handle);
                  window.location.hash = formatHash({ viewKey: "person", handle });
                },
                failureTitle: t("Saved, but couldn't open it."),
              },
            })}
          />
        )}
      </Stack>
      <UseGrampsTreeDialog opened={fromGrampsOpen} onClose={() => setFromGrampsOpen(false)} onLinked={(id) => switchToTree(id)} />
      <ImportDialog opened={importOpen} onClose={() => setImportOpen(false)} />
    </Paper>
  );
}

function StartChoice({ label, description, onClick }: { label: string; description: string; onClick: () => void }) {
  return (
    <Group gap="md" wrap="nowrap" align="center">
      <Button variant="light" onClick={onClick} style={{ flexShrink: 0 }} w={260}>{label}</Button>
      <Text size="sm" c="dimmed">{description}</Text>
    </Group>
  );
}

function TreeHome() {
  const guest = isGuest();
  const simple = useViewMode() === "simple";
  const [stage, setStage] = useState<Stage>("loading");
  const [error, setError] = useState("");
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [visited, setVisited] = useState<RecentItem[]>([]);
  const [bookmarks, setBookmarks] = useState<RecentItem[]>([]);
  const [topics, setTopics] = useState<TopicItem[]>([]);
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [blogPosts, setBlogPosts] = useState<BlogPostItem[]>([]);
  const [openBlogHandle, setOpenBlogHandle] = useState<string | null>(null);
  const [homePerson, setHomePerson] = useState<QueryItem | null>(null);
  const draftStack = useDraftStackContext();
  // Someone who can't start the tree (a Guest, say) still gets the cards.
  const startOnly = stage === "ready" && (counts[PERSON_VIEW.key] ?? 0) === 0
    && (hasPermissions("ImportFile") || (draftStack !== null && hasPermissions("AddObject")));
  const blogThumbs = useThumbs(blogPosts.map((post) => ({ type: "source", handle: post.handle })));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = await getToken();
      // Already read at startup (App.tsx); on a first visit this waits for
      // the account's linked person, the fallback home person.
      await loadLinkedPerson();
      const homeHandle = getHomePersonHandle();
      const [
        countsResult, recentResult, topicsResult, storiesResult, blogResult, homePersonResult, visitedResult, bookmarksResult,
      ] = await Promise.all([
        fetchHomeCounts(token),
        fetchRecentlyChanged(token, RECENT_LIMIT),
        // Guests can't take part in discussions (see Sidebar.tsx), so
        // their Home has no Discussions card to fill.
        guest ? Promise.resolve([]) : fetchRecentTopics(token, TOPIC_LIMIT),
        fetchLatestStories(token, STORY_LIMIT),
        fetchLatestBlogPosts(token, BLOG_LIMIT),
        homeHandle ? fetchHomePerson(token, homeHandle) : Promise.resolve(null),
        fetchRecentlyVisited(token, RECENT_LIMIT),
        fetchHomeBookmarks(token, RECENT_LIMIT),
      ]);
      if (cancelled) return;
      setCounts(countsResult);
      setRecent(recentResult);
      setTopics(topicsResult);
      setStories(storiesResult);
      setBlogPosts(blogResult);
      setHomePerson(homePersonResult);
      setVisited(visitedResult);
      setBookmarks(bookmarksResult);
      setStage("ready");
    })().catch((err: any) => {
      if (cancelled) return;
      setError(err.message ?? String(err));
      setStage("error");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    // No side padding of its own: the heading lines up with the tree's name
    // in the top bar, like a list's name does.
    <Box py="md">
      <Title order={2} mb="md">{t("Home")}</Title>

      {stage === "loading" && (
        <Group py="xl" justify="center">
          <Loader size="sm" />
          <Text c="dimmed">{t("Loading the tree's overview…")}</Text>
        </Group>
      )}

      {stage === "error" && (
        <Alert color="red" title={t("Couldn't load the overview")}>{error}</Alert>
      )}

      {startOnly && <GetStarted />}

      {/* An empty tree's other cards would all be empty: just the way in. */}
      {stage === "ready" && !startOnly && (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
          <Stack gap="lg">
            <Panel title={t("Home Person & Family")}>
              <Stack gap="sm">
                <WelcomeControl />
                <HomePersonContent
                  homePerson={homePerson}
                  onChange={(person) => setHomePerson(person)}
                />
                <HomeFamilyContent homePersonHandle={homePerson?.handle ?? null} />
              </Stack>
            </Panel>

            {!simple && <Panel title={t("Statistics")}>
              <Stack gap={6}>
                {STAT_VIEWS.map((v) => (
                  <Group key={v.key} justify="space-between" wrap="nowrap">
                    <Anchor component="a" href={formatHash({ viewKey: v.key })} c="inherit" underline="never">
                      <Group gap="xs" wrap="nowrap">
                        <Image src={v.icon} alt="" w={20} h={20} />
                        <Text>{t(v.label)}</Text>
                      </Group>
                    </Anchor>
                    <Text fw={600}>{(counts[v.key] ?? 0).toLocaleString()}</Text>
                  </Group>
                ))}
              </Stack>
            </Panel>}

            <Panel title={t("Recently visited")}>
              {visited.length === 0 ? (
                <Text c="dimmed">{t("Records you open will be listed here.")}</Text>
              ) : (
                <RecordRows items={visited} />
              )}
              <Anchor
                component="a"
                href={formatHash({ viewKey: "visited" })}
                onClick={showRecordsTab}
                mt="sm"
                display="inline-block"
              >
                {t("See all visited")}
              </Anchor>
            </Panel>
          </Stack>

          <Stack gap="lg">
            {!guest && <Panel title={t("Discussions")}>
              {topics.length === 0 ? (
                <Text c="dimmed">{t("No discussions yet.")}</Text>
              ) : (
                <Stack gap="sm">
                  {topics.map((topic) => (
                    <Anchor
                      key={topic.handle}
                      component="a"
                      href={formatHash({ viewKey: "topics", handle: topic.handle })}
                      underline="never"
                      c="inherit"
                    >
                      <Group gap="xs" wrap="nowrap" align="flex-start">
                        <RecordIcon icon={iconChat} thumb={null} />
                        <Text truncate style={{ flex: 1, minWidth: 0 }}>{topic.title}</Text>
                        <Text size="xs" c="dimmed" style={{ flex: "none" }}>{timeAgo(topic.changeUnix)}</Text>
                      </Group>
                    </Anchor>
                  ))}
                </Stack>
              )}
              <Anchor
                component="a"
                href={formatHash({ viewKey: "topics" })}
                mt="sm"
                display="inline-block"
              >
                {t("See all discussions")}
              </Anchor>
            </Panel>}

            {!simple && <Panel title={t("Change Log")}>
              {recent.length === 0 ? (
                <Text c="dimmed">{t("Nothing changed yet.")}</Text>
              ) : (
                <RecordRows items={recent} />
              )}
              <Anchor component="a" href={formatHash({ viewKey: "changed" })} mt="sm" display="inline-block">
                {t("See all changes")}
              </Anchor>
            </Panel>}

            <AnniversaryCard />
          </Stack>

          <Stack gap="lg">
            <Panel title={t("Stories")}>
              {stories.length === 0 ? (
                <Text c="dimmed">{t("No stories yet.")}</Text>
              ) : (
                <Stack gap="sm">
                  {stories.map((s) => (
                    <Anchor
                      key={s.handle}
                      component="a"
                      href={formatHash({ viewKey: "story", handle: s.handle })}
                      underline="never"
                      c="inherit"
                    >
                      <Group gap="xs" wrap="nowrap" align="flex-start">
                        <RecordIcon icon={iconStory} thumb={null} />
                        <Text truncate style={{ flex: 1, minWidth: 0 }}>{s.title}</Text>
                        <Text size="xs" c="dimmed" style={{ flex: "none" }}>{timeAgo(s.changeUnix)}</Text>
                      </Group>
                    </Anchor>
                  ))}
                </Stack>
              )}
              <Anchor
                component="a"
                href={formatHash({ viewKey: "story" })}
                mt="sm"
                display="inline-block"
              >
                {t("See all Stories")}
              </Anchor>
            </Panel>

            <Panel title={t("Blog")}>
              {blogPosts.length === 0 ? (
                <Text c="dimmed">{t("No blog posts yet.")}</Text>
              ) : (
                <Stack gap="sm">
                  {blogPosts.map((post) => ({ post, thumb: blogThumbs.get(`source:${post.handle}`) ?? null })).map(({ post, thumb }) => (
                    <Anchor
                      key={post.handle}
                      component="button"
                      type="button"
                      onClick={() => setOpenBlogHandle(post.handle)}
                      underline="never"
                      c="inherit"
                      style={{ textAlign: "left" }}
                    >
                      <Group gap="xs" wrap="nowrap" align="flex-start">
                        <RecordIcon icon={iconBlog} thumb={thumb} />
                        <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                          <Text truncate>{post.title}</Text>
                          {post.author && <Text size="xs" c="dimmed" truncate>{post.author}</Text>}
                        </Stack>
                        <Text size="xs" c="dimmed" style={{ flex: "none" }}>{timeAgo(post.changeUnix)}</Text>
                      </Group>
                    </Anchor>
                  ))}
                </Stack>
              )}
              <Anchor
                component="a"
                href={formatHash({ viewKey: "blog" })}
                mt="sm"
                display="inline-block"
              >
                {t("See all articles")}
              </Anchor>
            </Panel>

            <Panel title={t("Bookmarks")}>
              {bookmarks.length === 0 ? (
                <Text c="dimmed">{t("No bookmarks yet. The star next to a record's name adds one.")}</Text>
              ) : (
                <RecordRows items={bookmarks} />
              )}
              <Anchor component="a" href={formatHash({ viewKey: "bookmarks" })} mt="sm" display="inline-block">
                {t("See all bookmarks")}
              </Anchor>
            </Panel>

            {/* In this column because it's the shortest: Stories and Blog
                show five and three. */}
            <Panel title={t("Recent activity")}>
              <RecentActivityRows limit={RECENT_LIMIT} timeAgo={timeAgo} />
              <Anchor
                component="a"
                href={formatHash({ viewKey: "visited" })}
                onClick={showActivityTab}
                mt="sm"
                display="inline-block"
              >
                {t("See all activity")}
              </Anchor>
            </Panel>
          </Stack>
        </SimpleGrid>
      )}
      <BlogPostView
        handle={openBlogHandle}
        opened={openBlogHandle !== null}
        onClose={() => setOpenBlogHandle(null)}
        onNavigate={navigateAway}
      />
    </Box>
  );
}

/** A Home card's list of records: type icon, name, and how long ago (a
 * change for Change Log and Bookmarks, a visit for Recently visited), each
 * row a link to that record. */
function RecordRows({ items }: { items: RecentItem[] }) {
  return (
    <Stack gap="xs">
      {items.map((item) => {
        const view = STAT_VIEWS.find((v) => v.key === item.viewKey);
        return (
          <Anchor
            key={`${item.viewKey}-${item.handle}`}
            component="a"
            href={formatHash({ viewKey: item.viewKey, handle: item.handle })}
            underline="never"
            c="inherit"
          >
            <Group gap="xs" wrap="nowrap">
              <RecordIcon icon={view?.icon} thumb={item.thumb} />
              <Text truncate style={{ flex: 1, minWidth: 0 }}>
                {item.label}
              </Text>
              {item.changeUnix > 0 && (
                <Text size="xs" c="dimmed" style={{ flex: "none" }}>{timeAgo(item.changeUnix)}</Text>
              )}
            </Group>
          </Anchor>
        );
      })}
    </Stack>
  );
}

/** The Anniversaries card: a week at a time, starting today, showing the
 * eight most recent events in it (so living memory beats 1850) soonest
 * first, and how many more it holds. The arrows step a window back
 * or forward, up to about a year either way. Windows are kept as they're
 * fetched, so stepping back over them doesn't ask again.
 *
 * Loads on its own, not in HomeView's Promise.all: for a Guest the server
 * answers this query in Python, not SQL (7 s on a 100k tree vs 0.9 s with
 * view-private), so it mustn't hold up the page. */
function AnniversaryCard() {
  // 0 = today and the 6 days after, 1 = the week after that, -1 = the 7
  // days up to yesterday, ...
  const [index, setIndex] = useState(0);
  const [onlyLiving, setOnlyLiving] = useState(getOnlyLivingPreference);
  const { maxAge } = useDisplaySettings().living;
  // Keyed by the box (and the living age limit it uses) as well as the
  // week, so ticking it back and forth reuses what's already been fetched.
  const key = `${onlyLiving ? `living${maxAge}` : "all"}:${index}`;
  const [windows, setWindows] = useState<Map<string, AnniversaryWindow>>(() => new Map());
  const current = windows.get(key);

  useEffect(() => {
    if (windows.has(key)) return;
    let cancelled = false;
    (async () => {
      const token = await getToken();
      // never throws: logs and returns an empty window on error
      return fetchAnniversaryWindow(token, ANNIVERSARY_LIMIT, index, new Date(), { onlyLiving, maxAge });
    })().catch((): AnniversaryWindow => ({ ...windowRange(index, new Date()), items: [], more: 0 })).then((loaded) => {
      if (!cancelled) setWindows((prev) => new Map(prev).set(key, loaded));
    });
    return () => {
      cancelled = true;
    };
  }, [key, index, onlyLiving, maxAge, windows]);

  // What's still showing while the next window loads: the one just left.
  const [shown, setShown] = useState<AnniversaryWindow | undefined>(undefined);
  useEffect(() => {
    if (current) setShown(current);
  }, [current]);

  const loading = !current;
  const more = shown?.more;

  return (
    <Panel
      title={t("Anniversaries")}
      actions={
        <Group gap={4} wrap="nowrap">
          {loading && shown && <Loader size="xs" />}
          {shown && <Text size="xs" c="dimmed">{formatWindow(shown.start, shown.end)}</Text>}
          <ActionIcon variant="subtle" size="sm" onClick={() => setIndex((i) => i - 1)}
            disabled={loading || index <= -ANNIVERSARY_WINDOWS}
            aria-label={t("Earlier anniversaries")} title={t("Earlier anniversaries")}>
            ‹
          </ActionIcon>
          <ActionIcon variant="subtle" size="sm" onClick={() => setIndex((i) => i + 1)}
            disabled={loading || index >= ANNIVERSARY_WINDOWS}
            aria-label={t("Later anniversaries")} title={t("Later anniversaries")}>
            ›
          </ActionIcon>
        </Group>
      }
    >
      <Checkbox
        size="xs"
        mb="sm"
        label={t("Only living")}
        title={t("Leave out anyone with a death recorded, or born longer ago than the living age limit in Preferences")}
        checked={onlyLiving}
        onChange={(e) => {
          setOnlyLiving(e.currentTarget.checked);
          setOnlyLivingPreference(e.currentTarget.checked);
        }}
      />
      {!shown ? (
        <Group gap="xs">
          <Loader size="xs" />
          <Text c="dimmed">{t("Looking for anniversaries…")}</Text>
        </Group>
      ) : shown.items.length === 0 ? (
        <Text c="dimmed" style={{ opacity: loading ? 0.5 : 1 }}>
          {onlyLiving
            ? t("No births or marriages of living people with an exact date in these 7 days.")
            : t("No births, marriages or deaths with an exact date in these 7 days.")}
        </Text>
      ) : (
        <Box style={{ opacity: loading ? 0.5 : 1 }}>
          <AnniversaryRows items={shown.items} />
          {more === null ? (
            <Text size="xs" c="dimmed" mt="xs">{t("…and maybe more in these 7 days")}</Text>
          ) : more !== undefined && more > 0 && (
            <Text size="xs" c="dimmed" mt="xs">
              {t("…and %s more in these 7 days").replace("%s", String(more))}
            </Text>
          )}
        </Box>
      )}
    </Panel>
  );
}

/** The Anniversaries card's rows: event type and who, the original date
 * and how many years it marks, and how soon (or how long ago). Each row
 * links to the person (or family) rather than the event itself. */
function AnniversaryRows({ items }: { items: AnniversaryItem[] }) {
  const thumbs = useThumbs(items.map((item) => ({ type: item.viewKey, handle: item.handle })));
  // Viewer mode: no comma where a surname is missing (nameDisplay.ts).
  const simple = useViewMode() === "simple";
  const who = (item: AnniversaryItem) => (simple ? item.who?.replace(/(^|& ), /g, "$1") : item.who);
  return (
    <Stack gap="xs">
      {items.map((item) => (
        <Anchor
          key={item.eventHandle}
          component="a"
          href={formatHash({ viewKey: item.viewKey, handle: item.handle })}
          underline="never"
          c="inherit"
        >
          <Group gap="xs" wrap="nowrap" align="flex-start">
            <RecordIcon
              icon={item.viewKey === "family" ? FAMILY_VIEW.icon : item.viewKey === "person" ? PERSON_VIEW.icon : EVENT_VIEW.icon}
              thumb={thumbs.get(`${item.viewKey}:${item.handle}`) ?? null}
            />
            <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
              <Text truncate>{item.who ? `${item.typeLabel} — ${who(item)}` : item.typeLabel}</Text>
              <Text size="xs" c="dimmed" truncate>
                {item.years === null ? item.dateLabel : `${item.dateLabel} · ${formatYears(item.years)}`}
              </Text>
            </Stack>
            <Text size="xs" c={item.daysUntil === 0 ? undefined : "dimmed"} fw={item.daysUntil === 0 ? 600 : undefined} style={{ flex: "none" }}>
              {formatDaysUntil(item.daysUntil)}
            </Text>
          </Group>
        </Anchor>
      ))}
    </Stack>
  );
}

/** Bordered section, same convention VisualFrame uses for its own panel --
 * this page has five of them instead of one. */
function Panel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Paper withBorder p="md" radius="sm">
      {actions ? (
        <Group justify="space-between" wrap="nowrap" mb="sm">
          <Title order={5}>{title}</Title>
          {actions}
        </Group>
      ) : (
        <Title order={5} mb="sm">{title}</Title>
      )}
      {children}
    </Paper>
  );
}

/** The Home-person panel's body: a clickable name+icon once one is set (with
 * a pencil to change it), or a circled "+" -> Modal -> RecordPicker
 * (AttachControl.tsx's SetFieldControl pattern) to pick one. A per-browser
 * choice (homePersonPreference.ts), falling back to the person an owner
 * linked to this account -- so no permission check: every user can set
 * their own, the same as gramps-web lets any logged-in user set theirs.
 * "Back to me" drops the choice again when it differs from that link. */
function HomePersonContent({
  homePerson, onChange,
}: {
  homePerson: QueryItem | null;
  onChange: (person: QueryItem | null) => void;
}) {
  const [opened, setOpened] = useState(false);

  function handlePick(item: QueryItem) {
    setOpened(false);
    setHomePersonHandle(item.handle);
    onChange(item);
    // The picker's search row has no media_list, so the photo needs the
    // same direct read Home uses on load.
    getToken()
      .then((token) => fetchHomePerson(token, item.handle))
      .then((person) => {
        if (person && getHomePersonHandle() === item.handle) onChange(person);
      })
      .catch(() => {});
  }

  return (
    <>
      {homePerson ? (
        <Group gap="xs" wrap="nowrap">
          <Anchor
            component="a"
            href={formatHash({ viewKey: "person", handle: homePerson.handle })}
            underline="never"
            c="inherit"
            style={{ minWidth: 0 }}
          >
            <Group gap="sm" wrap="nowrap">
              <RecordIcon icon={PERSON_VIEW.icon} thumb={thumbOf("person", homePerson.handle, homePerson)} size={48} />
              <Text fw={600} truncate>{personLabel(homePerson, { years: false })}</Text>
            </Group>
          </Anchor>
          <CircleGlyphButton
            glyph="✎"
            label={t("Change home person")}
            onClick={() => setOpened(true)}
            size={16}
          />
        </Group>
      ) : (
        <CircleGlyphButton
          glyph="+"
          label={t("Set a personal home person")}
          textLabel={t("Set a personal home person")}
          onClick={() => setOpened(true)}
        />
      )}
      <Modal opened={opened} onClose={() => setOpened(false)} title={t("Setting the home person")} size="sm">
        <RecordPicker
          view={PERSON_VIEW}
          searchField="gramps_id"
          placeholder={PERSON_VIEW.simpleSearch?.placeholder ?? "Search…"}
          buildExpr={PERSON_VIEW.simpleSearch?.buildExpr}
          renderLabel={personLabel}
          onPick={handlePick}
          confirmWithButton
        />
        <Group gap="xs" mt="sm">
          {homePersonOverridesLinked() && (
            <Button
              variant="subtle"
              size="xs"
              onClick={() => {
                setOpened(false);
                resetHomePersonToLinked();
                const linked = getHomePersonHandle();
                if (!linked) return;
                getToken()
                  .then((token) => fetchHomePerson(token, linked))
                  .then((person) => {
                    if (getHomePersonHandle() === linked) onChange(person);
                  })
                  .catch(() => {});
              }}
            >
              {t("Back to me")}
            </Button>
          )}
          {homePerson && (
            <Button
              variant="subtle"
              color="gray"
              size="xs"
              onClick={() => {
                setOpened(false);
                clearHomePersonHandle();
                onChange(null);
              }}
            >
              {t("No Home Person")}
            </Button>
          )}
        </Group>
      </Modal>
    </>
  );
}

/** The home family (homeFamilyPreference.ts), under the home person and
 * changed the same way. Loads on its own, and again when the home person
 * changes, for a tree whose first home person was only just set. */
function HomeFamilyContent({ homePersonHandle }: { homePersonHandle: string | null }) {
  // undefined: not known yet, so nothing is shown.
  const [family, setFamily] = useState<QueryItem | null | undefined>(undefined);
  const [opened, setOpened] = useState(false);
  // Bumped after a pick, to load the new one.
  const [picked, setPicked] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = await getToken();
      const handle = await resolveHomeFamily(token);
      const found = handle ? await fetchHomeFamily(token, handle) : null;
      if (!cancelled) setFamily(found);
    })().catch((err) => {
      console.error("home family load failed", err);
      // Still offers to set one.
      if (!cancelled) setFamily(null);
    });
    return () => {
      cancelled = true;
    };
  }, [homePersonHandle, picked]);

  function choose(handle: string | null) {
    setOpened(false);
    setHomeFamilyHandle(handle);
    setPicked((n) => n + 1);
  }

  if (family === undefined) return null;
  return (
    <>
      {family ? (
        <Group gap="xs" wrap="nowrap">
          <Anchor
            component="a"
            href={formatHash({ viewKey: "family", handle: family.handle })}
            underline="never"
            c="inherit"
            style={{ minWidth: 0 }}
          >
            <Group gap="sm" wrap="nowrap">
              <RecordIcon icon={FAMILY_VIEW.icon} thumb={thumbOf("family", family.handle, family)} size={48} />
              <Text fw={600} truncate>{summaryLine("family", family)}</Text>
            </Group>
          </Anchor>
          <CircleGlyphButton
            glyph="✎"
            label={t("Change home family")}
            onClick={() => setOpened(true)}
            size={16}
          />
        </Group>
      ) : (
        <CircleGlyphButton
          glyph="+"
          label={t("Set a personal home family")}
          textLabel={t("Set a personal home family")}
          onClick={() => setOpened(true)}
        />
      )}
      <Modal opened={opened} onClose={() => setOpened(false)} title={t("Setting the home family")} size="sm">
        <RecordPicker
          view={FAMILY_VIEW}
          searchField="gramps_id"
          placeholder={FAMILY_VIEW.simpleSearch?.placeholder ?? "Search…"}
          buildExpr={FAMILY_VIEW.simpleSearch?.buildExpr}
          renderLabel={(item) => pickerResultLabel("family", item)}
          onPick={(item) => choose(item.handle)}
          confirmWithButton
        />
        {homePersonHandle && (
          <Button variant="subtle" size="xs" mt="sm" onClick={() => choose(null)}>
            {t("Use the home person's family")}
          </Button>
        )}
      </Modal>
    </>
  );
}

/** Rows' picture slot: the record's own photo when it has one (see
 * homeStats.ts's Thumb), else its type icon -- also while the photo loads,
 * or if it can't be shown. A fixed square, so rows line up either way. */
function RecordIcon({ icon, thumb, size = 28 }: { icon?: string; thumb: Thumb | null; size?: number }) {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (!thumb) return;
    let cancelled = false;
    getToken().then((tok) => {
      if (!cancelled) setToken(tok);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [thumb?.handle]);
  const image = useApiImageSrc(thumb && token ? mediaThumbnailUrl(thumb.handle, size * 2, token, { rect: thumb.rect, square: true }) : null);
  const iconSize = Math.min(size, Math.round(size * 0.72));
  return (
    <Box w={size} h={size} style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "center" }}>
      {thumb && image.src ? (
        <Image src={image.src} onError={image.onError} alt="" w={size} h={size} fit="cover" radius="sm" />
      ) : icon ? (
        <Image src={icon} alt="" w={iconSize} h={iconSize} />
      ) : null}
    </Box>
  );
}

/** Thumbs for records a card only has handles for (see fetchThumbs),
 * kept as they arrive, keyed "type:handle". */
function useThumbs(refs: { type: string; handle: string }[]): Map<string, Thumb> {
  const key = refs.map((r) => `${r.type}:${r.handle}`).join(",");
  const [thumbs, setThumbs] = useState<Map<string, Thumb>>(() => new Map());
  useEffect(() => {
    const missing = refs.filter((r) => !thumbs.has(`${r.type}:${r.handle}`));
    if (!missing.length) return;
    let cancelled = false;
    getToken().then((tok) => fetchThumbs(tok, missing)).then((found) => {
      if (!cancelled && found.size) setThumbs((prev) => new Map([...prev, ...found]));
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
    // `key` stands for `refs`; `thumbs` only filters what's already in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return thumbs;
}
