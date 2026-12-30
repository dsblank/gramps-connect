import { useEffect, useRef, useState } from "react";
import { Box, Button, Center, Group, Stack, Text } from "@mantine/core";
import { getToken } from "../../auth/auth";
import { fetchObjectAdded, VIEW_KEY_TO_OBJ_CLASS } from "../../store/historyApi";
import type { SearchHit } from "../../store/searchApi";
import { CONNECTABLE_TYPES, openUnconnectedFeed, type UnconnectedFeed } from "../../store/unconnected";
import { t } from "../../i18n/i18n";
import { VisualFrame } from "./VisualFrame";
import { ObjectResultCard, TypeTabs } from "./ObjectResultList";
import { DateTimeColumn, WhoColumn, type Who } from "./LatestChangeColumns";

const PAGE_SIZE = 20;

/** The type tab last picked, kept across visits like Change Log's. */
let lastType: string | null = null;

type State =
  | { status: "loading" }
  | { status: "ready"; hits: SearchHit[]; more: boolean; loadingMore: boolean }
  | { status: "error"; message: string };

type Added = { at: number; who: Who } | "none" | "error";

/** Who added a record never changes, so it's asked for once. */
const addedCache = new Map<string, Added>();

/** When a record was added, and by whom: one small request per row. */
function AddedColumns({ hit }: { hit: SearchHit }) {
  const key = `${hit.object_type}:${hit.handle}`;
  const [added, setAdded] = useState<Added | undefined>(() => addedCache.get(key));

  useEffect(() => {
    if (addedCache.has(key)) return;
    let cancelled = false;
    (async () => {
      const change = await fetchObjectAdded(await getToken(), VIEW_KEY_TO_OBJ_CLASS[hit.object_type]!, hit.handle);
      const user = change?.connection?.user;
      const result: Added = change
        ? { at: change.timestamp, who: { username: user?.name ?? null, fullName: user?.full_name ?? null } }
        : "none";
      addedCache.set(key, result);
      if (!cancelled) setAdded(result);
    })().catch(() => {
      if (!cancelled) setAdded("error"); // not kept: it may work next time
    });
    return () => { cancelled = true; };
  }, [key, hit.object_type, hit.handle]);

  const found = added && typeof added === "object" ? added : null;
  return (
    <Group gap="xl" align="flex-start" wrap="nowrap" style={{ flex: "none" }}>
      <DateTimeColumn label={t("Added")} unix={found?.at ?? 0} />
      <WhoColumn label={t("Added by")} who={found ? found.who : added === "none" || added === "error" ? added : undefined} />
    </Group>
  );
}

/** View > Needs connecting: every record nothing else in the tree points
 * to, newest first, with who added it (store/unconnected.ts). A Contributor
 * can add a person, a photo or a note, but not connect it, so this is where
 * an Editor finds what's left to do. Opening a record and connecting it
 * takes it off the list. Fetched afresh on each visit, not kept live. */
export function UnconnectedView() {
  const [typeFilter, setTypeFilter] = useState<string | null>(lastType);
  const [state, setState] = useState<State>({ status: "loading" });
  const feedRef = useRef<UnconnectedFeed | null>(null);

  /** The next page of `feed`, after `before`. A newer feed (another tab
   * picked) makes the answer of an older one moot. */
  async function load(feed: UnconnectedFeed, before: SearchHit[]) {
    feedRef.current = feed;
    try {
      const { hits, more } = await feed.next();
      if (feedRef.current !== feed) return;
      setState({ status: "ready", hits: [...before, ...hits], more, loadingMore: false });
    } catch (err: any) {
      if (feedRef.current === feed) setState({ status: "error", message: err.message ?? String(err) });
    }
  }

  function start(type: string | null) {
    setState({ status: "loading" });
    void load(openUnconnectedFeed(type, PAGE_SIZE), []);
  }

  useEffect(() => {
    start(typeFilter);
    return () => { feedRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectType(type: string | null) {
    lastType = type;
    setTypeFilter(type);
    start(type);
  }

  const ready = state.status === "ready" ? state : null;

  return (
    <VisualFrame
      title={t("Needs connecting")}
      loading={state.status === "loading"}
      loadingText={t("Looking for records nothing is connected to…")}
      error={state.status === "error" ? state.message : null}
      empty={ready && ready.hits.length === 0 && !ready.more
        ? <Text size="sm" c="dimmed" ta="center">{t("Nothing here needs connecting.")}</Text>
        : undefined}
      scope={<TypeTabs active={typeFilter} onSelect={selectType} types={CONNECTABLE_TYPES} />}
      status={
        <Text size="xs" c="dimmed">
          {t("Nothing else in the tree points to these yet. Open one to connect it.")}
        </Text>
      }
    >
      <Box style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {/* Same wide column as Change Log. */}
        <Stack gap="lg" maw={1320} ml="5%" p="md">
          {ready?.hits.map((hit) => (
            <ObjectResultCard key={`${hit.object_type}:${hit.handle}`} hit={hit} aside={<AddedColumns hit={hit} />} />
          ))}
          {ready?.more && (
            <Center>
              <Button
                variant="default"
                loading={ready.loadingMore}
                onClick={() => {
                  if (!feedRef.current || ready.loadingMore) return;
                  setState({ ...ready, loadingMore: true });
                  void load(feedRef.current, ready.hits);
                }}
              >
                {t("Load more")}
              </Button>
            </Center>
          )}
        </Stack>
      </Box>
    </VisualFrame>
  );
}
