// "Look up in GOV": brings a place's dated names and dated enclosing places
// in from GOV, the Geschichtliches Orts-Verzeichnis (GOV_LOOKUP_PLAN.md).
// Find the place in GOV (its GOV link, its Wikidata item, a search, or a
// pasted GOV id), walk up GOV's hierarchy (store/govWalk.ts), review every
// place it found -- which the tree already has, which are new, which to
// leave out -- then save: the places above as one transaction with an
// Undo (store/govImport.ts), the place being edited through its editor's
// form, as the Wikidata lookup does.
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Anchor, Badge, Button, Checkbox, Group, Loader, Modal, ScrollArea, Stack, Text, TextInput } from "@mantine/core";
import { makeDate } from "@gramps-connect/gramps-date";
import { t, N_ } from "../i18n/i18n";
import {
  DEFAULT_GOV_GROUPS, fetchGovObject, fetchGovObjectForWikidata, govPlace, govUrl, parseGovId, searchGov,
  type GovPlace, type GovTypeGroup,
} from "../store/govApi";
import {
  findGovMatches, findGovSource, govIdsOf, planGovSave, placesCitingGov, saveGovPlan, treeAncestors, wikidataIdsOf, type GovMatch,
} from "../store/govImport";
import { chooseGovName, proposeGovPlaces, walkGov, type GovProposedPlace, type GovWalkResult } from "../store/govWalk";
import { formatDisplayDate } from "../store/placeIndex";
import { GrampsTypeInput } from "./GrampsTypeInput";
import { placeNameLanguages } from "../store/placeNameLanguages";
import { showUndoNotice } from "./undoNotice";

const MIN_SEARCH_LENGTH = 2;
// GOV is a volunteer-run service: search only once typing pauses.
const SEARCH_DEBOUNCE_MS = 600;
// Search hits whose enclosing place is looked up, to tell namesakes apart.
const HITS_WITH_PARENT = 8;

/** The kinds of place that can be added to the walk. */
const OPTIONAL_GROUPS: { group: GovTypeGroup; label: string }[] = [
  { group: "church", label: N_("Church places (parishes, deaneries)") },
  { group: "court", label: N_("Court districts") },
  { group: "registration", label: N_("Civil registry offices") },
];

interface Candidate {
  place: GovPlace;
  /** Linked from the place already (its GOV link or Wikidata item). */
  linked: boolean;
  /** The name of the first civil place it's part of, once looked up. */
  parent?: string;
}

type Phase =
  | { name: "find" }
  | { name: "walking"; read: number }
  | { name: "review" }
  | { name: "saving" }
  | { name: "error"; message: string };

interface Props {
  opened: boolean;
  onClose: () => void;
  stackId: string;
  /** The place being edited: its handle and the editor's form. */
  handle: string;
  data: Record<string, unknown>;
  onApply: (patch: Record<string, unknown>) => void;
}

/** What the after-save notice says was done. */
function noticeText(created: number, updated: number): string {
  const added = created === 1 ? t("Added 1 place from GOV") : t("Added %s places from GOV").replace("%s", String(created));
  if (!updated) return `${added}.`;
  const more = updated === 1 ? t("updated 1 place already in your tree") : t("updated %s places already in your tree").replace("%s", String(updated));
  return created ? `${added}, ${more}.` : `${t("From GOV:")} ${more}.`;
}

/** A place's coordinates from the editor's form, if it has them. */
function coordsOf(data: Record<string, unknown>): [number, number] | null {
  const lat = parseFloat(String(data.lat ?? ""));
  const lon = parseFloat(String(data.long ?? ""));
  return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
}

/** Great-circle distance between two [lat, lon] points. */
function distanceKm(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Search hits, most likely first: towns and civil places before church,
 * court and other records; then the nearest to the place being edited
 * (when it has coordinates); then an exact name before a longer one. */
function rankHits(hits: Candidate[], term: string, here: [number, number] | null): Candidate[] {
  const kind = (c: Candidate) => (c.place.types.some((ty) => ty.group === "settlement" || ty.group === "civil") ? 0 : 1);
  const far = (c: Candidate) => (here && c.place.coords ? distanceKm(here, c.place.coords) : Infinity);
  const want = term.toLowerCase();
  const exact = (c: Candidate) => (c.place.names.some((n) => n.value.toLowerCase() === want) ? 0 : 1);
  return hits
    .map((c, i) => ({ c, i, k: kind(c), d: far(c), e: exact(c) }))
    .sort((a, b) => a.k - b.k || a.d - b.d || a.e - b.e || a.i - b.i)
    .map((x) => x.c);
}

function dateLabel(date: Parameters<typeof formatDisplayDate>[0]): string {
  return date ? formatDisplayDate(date) : "";
}

export function GovPlaceLookupDialog({ opened, onClose, stackId, handle, data, onApply }: Props) {
  const currentName = (((data.name ?? {}) as { value?: string }).value ?? (data.title as string | undefined) ?? "").trim();
  // A name holding a whole title ("Coburg, Saxe-Coburg-Saalfeld, ...")
  // is searched by its first part.
  const searchName = currentName.split(",")[0].trim();
  const here = coordsOf(data);
  const lang = placeNameLanguages()[0] ?? "";
  const [query, setQuery] = useState(searchName);
  const [searching, setSearching] = useState(false);
  const [linked, setLinked] = useState<Candidate[]>([]);
  const [hits, setHits] = useState<Candidate[]>([]);
  const [phase, setPhase] = useState<Phase>({ name: "find" });
  const [extraGroups, setExtraGroups] = useState<Set<GovTypeGroup>>(new Set());
  const [walk, setWalk] = useState<GovWalkResult | null>(null);
  const [matches, setMatches] = useState<Map<string, GovMatch>>(new Map());
  const [leaveOut, setLeaveOut] = useState<Set<string>>(new Set());
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const [types, setTypes] = useState<Map<string, string>>(new Map());
  const abort = useRef<AbortController | null>(null);

  // Each open starts fresh, with whatever GOV record the place links to.
  useEffect(() => {
    if (!opened) return;
    setQuery(searchName);
    setHits([]);
    setLinked([]);
    setPhase({ name: "find" });
    setExtraGroups(new Set());
    setWalk(null);
    const controller = new AbortController();
    (async () => {
      const found: Candidate[] = [];
      for (const id of govIdsOf(data)) {
        const obj = await fetchGovObject(id, controller.signal).catch(() => null);
        if (obj) found.push({ place: govPlace(obj), linked: true });
      }
      if (!found.length) {
        for (const qid of wikidataIdsOf(data)) {
          const obj = await fetchGovObjectForWikidata(qid, controller.signal).catch(() => null);
          if (obj) found.push({ place: govPlace(obj), linked: true });
        }
      }
      if (!controller.signal.aborted) setLinked(found);
    })();
    return () => controller.abort();
    // `data` is read once per open, not followed while open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  // Searching: a pasted GOV id or link is fetched directly, anything else
  // searched by name; then each hit's enclosing place, one at a time.
  useEffect(() => {
    if (!opened || phase.name !== "find") return;
    const term = query.trim();
    if (term.length < MIN_SEARCH_LENGTH) {
      setHits([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const id = parseGovId(term);
        const objs = id ? [await fetchGovObject(id, controller.signal)].filter((o) => o != null) : await searchGov(term, [], controller.signal);
        if (controller.signal.aborted) return;
        let list: Candidate[] = rankHits(objs.map((o) => ({ place: govPlace(o!), linked: false })), term, here);
        setHits(list);
        setSearching(false);
        for (let i = 0; i < Math.min(list.length, HITS_WITH_PARENT); i++) {
          const parent = await firstCivilParent(list[i].place, controller.signal);
          if (controller.signal.aborted) return;
          list = list.map((c, j) => (j === i ? { ...c, parent: parent ?? "" } : c));
          setHits(list);
        }
      } catch {
        if (!controller.signal.aborted) setHits([]);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [opened, query, phase.name]);

  async function firstCivilParent(place: GovPlace, signal: AbortSignal): Promise<string | null> {
    for (const link of place.partOf.slice(0, 3)) {
      const obj = await fetchGovObject(link.ref, signal).catch(() => null);
      if (!obj) continue;
      const p = govPlace(obj);
      if (p.types.some((ty) => ty.group === "civil")) return chooseGovName(p.names, lang)?.name.value ?? null;
    }
    return null;
  }

  async function start(rootId: string, groups: Set<GovTypeGroup>) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPhase({ name: "walking", read: 0 });
    try {
      let read = 0;
      const result = await walkGov(rootId, {
        groups: new Set([...DEFAULT_GOV_GROUPS, ...groups]),
        signal: controller.signal,
        fetch: (id, signal) => {
          setPhase({ name: "walking", read: ++read });
          return fetchGovObject(id, signal);
        },
      });
      const all = proposeGovPlaces(result, lang, new Set(), placeNameLanguages());
      // The places above this one in the tree, and which GOV records their
      // Wikidata items are: the surest way to match "Saxe-Coburg-Saalfeld"
      // to GOV's "Sachsen-Coburg-Saalfeld".
      const ancestors = await treeAncestors(((data.placeref_list as { ref?: string }[] | undefined) ?? []).flatMap((r) => (r.ref ? [r.ref] : [])));
      const proposedIds = new Set(all.map((p) => p.govId));
      const byWikidata = new Map<string, (typeof ancestors)[number]>();
      for (const record of ancestors) {
        for (const qid of wikidataIdsOf(record)) {
          const obj = await fetchGovObjectForWikidata(qid, controller.signal).catch(() => null);
          if (obj && proposedIds.has(obj.id) && !byWikidata.has(obj.id)) byWikidata.set(obj.id, record);
        }
      }
      const found = await findGovMatches(all, { rootId, editedHandle: handle, ancestors, byWikidata });
      if (controller.signal.aborted) return;
      setWalk(result);
      setMatches(found);
      setLeaveOut(new Set());
      setRejected(new Set());
      setTypes(new Map());
      setPhase({ name: "review" });
    } catch (err) {
      if (!controller.signal.aborted) setPhase({ name: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  const proposed = useMemo(() => (walk ? proposeGovPlaces(walk, lang, leaveOut, placeNameLanguages()) : []), [walk, lang, leaveOut]);
  const names = useMemo(() => {
    const out = new Map<string, string>();
    if (!walk) return out;
    const all = proposeGovPlaces(walk, lang, new Set(), placeNameLanguages());
    // Several places may share a name (a town, its municipality and its
    // district all "Coburg"): those get their type too.
    const count = new Map<string, number>();
    for (const p of all) count.set(p.name.value, (count.get(p.name.value) ?? 0) + 1);
    for (const p of all) {
      const type = p.govType?.gramps ? t(p.govType.gramps) : p.govType?.name ?? "";
      out.set(p.govId, (count.get(p.name.value) ?? 0) > 1 && type ? `${p.name.value} (${type})` : p.name.value);
    }
    return out;
  }, [walk, lang]);
  // The highest places first, the place being edited last, as in the
  // Wikidata lookup.
  const rows = useMemo(() => [...proposed].sort((a, b) => b.depth - a.depth), [proposed]);
  const accepted = (govId: string) => (rejected.has(govId) ? undefined : matches.get(govId));

  async function save() {
    if (!walk) return;
    setPhase({ name: "saving" });
    try {
      const source = await findGovSource();
      const kept = new Map<string, NonNullable<ReturnType<typeof accepted>>["record"]>();
      for (const p of proposed) {
        const m = accepted(p.govId);
        if (m && p.govId !== walk.rootId) kept.set(p.govId, m.record);
      }
      const cited = await placesCitingGov(source, [
        { handle, citations: (data.citation_list as string[] | undefined) ?? [], url: govUrl(walk.rootId) },
        ...[...kept].map(([govId, r]) => ({ handle: r.handle, citations: (r.citation_list as string[] | undefined) ?? [], url: govUrl(govId) })),
      ]);
      const now = new Date();
      const plan = planGovSave({
        places: proposed, rootId: walk.rootId, edited: { handle, data }, matches: kept, types, source, cited,
        today: makeDate({ start: [now.getDate(), now.getMonth() + 1, now.getFullYear()] }),
      });
      const rootName = names.get(walk.rootId) ?? currentName;
      const message = t("Look up in GOV: %s").replace("%s", searchName || rootName);
      const saved = await saveGovPlan(plan, message);
      if (plan.rootPatch) onApply(plan.rootPatch);
      if (saved) {
        showUndoNotice({
          message: noticeText(saved.created, saved.updated),
          transaction: saved.transaction,
          undoMessage: `Undo: ${message}`,
          undoneMessage: t("Took back the places added from GOV. The place you're editing still shows its new links until you cancel or change them."),
          conflictMessage: t("Couldn't undo: one of these places was changed since."),
        });
      }
      onClose();
    } catch (err) {
      setPhase({ name: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  const candidate = (c: Candidate) => {
    const name = chooseGovName(c.place.names, lang)?.name.value ?? c.place.id;
    const type = c.place.types[0];
    return (
      <Button
        key={`${c.linked}-${c.place.id}`}
        variant="default"
        justify="flex-start"
        fullWidth
        onClick={() => start(c.place.id, extraGroups)}
        styles={{ label: { whiteSpace: "normal", textAlign: "left" }, root: { height: "auto", paddingBlock: 6 } }}
      >
        <Stack gap={0} align="flex-start">
          <Group gap={6} wrap="nowrap">
            <Text size="sm" fw={500}>{name}</Text>
            {c.linked && <Badge size="xs" color="teal" variant="light">{t("Linked")}</Badge>}
          </Group>
          <Text size="xs" c="dimmed">
            {[type ? (type.gramps ? `${t(type.gramps)} (${type.name})` : type.name) : null,
              c.parent ? t("in %s").replace("%s", c.parent) : null,
              here && c.place.coords ? t("%s km away").replace("%s", Math.round(distanceKm(here, c.place.coords)).toLocaleString()) : null,
              c.place.id].filter(Boolean).join(" · ")}
          </Text>
        </Stack>
      </Button>
    );
  };

  const groupBoxes = (disabled: boolean) => (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">{t("Towns, villages and the districts, provinces and countries they were in are always included. Also include:")}</Text>
      <Group gap="md">
        {OPTIONAL_GROUPS.map(({ group, label }) => (
          <Checkbox
            key={group}
            size="xs"
            label={t(label)}
            checked={extraGroups.has(group)}
            disabled={disabled}
            onChange={(e) => {
              const next = new Set(extraGroups);
              if (e.currentTarget.checked) next.add(group);
              else next.delete(group);
              setExtraGroups(next);
              if (walk && phase.name === "review") void start(walk.rootId, next);
            }}
          />
        ))}
      </Group>
    </Stack>
  );

  return (
    <Modal opened={opened} onClose={onClose} title={t("Look up in GOV")} stackId={stackId} size="lg">
      <Stack gap="md">
        {phase.name === "find" && (
          <>
            <Text size="xs" c="dimmed">
              {t("GOV, the historical gazetteer of the Verein für Computergenealogie, records when each place had each name and which districts it belonged to when. Pick the place to bring that history in.")}
            </Text>
            <TextInput
              label={t("Place name, or a GOV link or id")}
              placeholder={t("e.g. Ohlau")}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              rightSection={searching ? <Loader size="xs" /> : null}
              data-autofocus
            />
            {(linked.length > 0 || hits.length > 0) && (
              <ScrollArea.Autosize mah={320} type="auto">
                <Stack gap={4}>
                  {linked.map(candidate)}
                  {hits.filter((h) => !linked.some((l) => l.place.id === h.place.id)).map(candidate)}
                </Stack>
              </ScrollArea.Autosize>
            )}
            {!searching && hits.length === 0 && query.trim().length >= MIN_SEARCH_LENGTH && (
              <Text size="xs" c="dimmed">{t("No matches in GOV")}</Text>
            )}
            {groupBoxes(false)}
          </>
        )}

        {phase.name === "walking" && (
          <Group justify="center" py="md">
            <Loader size="sm" />
            <Text size="sm" c="dimmed">{t("Reading GOV… %s places so far").replace("%s", String(phase.read))}</Text>
          </Group>
        )}

        {(phase.name === "review" || phase.name === "saving") && walk && (
          <>
            <Text size="xs" c="dimmed">
              {t("These are the places GOV has above this one, with the years each link held. \"In your tree\" places only gain what they're missing; nothing they have is changed or removed. Leave out a place to link the places around it directly.")}
            </Text>
            {groupBoxes(phase.name === "saving")}
            {walk.truncated && (
              <Text size="xs" c="orange">{t("GOV's hierarchy here is large; the highest places weren't read.")}</Text>
            )}
            <ScrollArea.Autosize mah={420} type="auto">
              <Stack gap="xs">
                {rows.map((p) => (
                  <ReviewRow
                    key={p.govId}
                    place={p}
                    isRoot={p.govId === walk.rootId}
                    match={matches.get(p.govId)}
                    rejected={rejected.has(p.govId)}
                    type={types.get(p.govId) ?? p.placeType}
                    names={names}
                    disabled={phase.name === "saving"}
                    onReject={(v) => setRejected(toggle(rejected, p.govId, v))}
                    onLeaveOut={() => setLeaveOut(toggle(leaveOut, p.govId, true))}
                    onType={(v) => setTypes(new Map(types).set(p.govId, v))}
                  />
                ))}
              </Stack>
            </ScrollArea.Autosize>
            {leaveOut.size > 0 && (
              <Group gap="xs">
                <Text size="xs" c="dimmed">
                  {t("Left out: %s").replace("%s", [...leaveOut].map((id) => names.get(id) ?? id).join(", "))}
                </Text>
                <Button size="compact-xs" variant="subtle" onClick={() => setLeaveOut(new Set())} disabled={phase.name === "saving"}>
                  {t("Put back")}
                </Button>
              </Group>
            )}
            <Text size="xs" c="dimmed">
              {t("GOV shares this data under the CC BY-SA 4.0 licence. Each place gets a citation of GOV; if you pass this data on, credit GOV and keep that licence on it.")}{" "}
              <Anchor href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer" size="xs">{t("About the licence")}</Anchor>
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPhase({ name: "find" })} disabled={phase.name === "saving"}>{t("Back")}</Button>
              <Button onClick={save} loading={phase.name === "saving"}>{t("Add to tree")}</Button>
            </Group>
          </>
        )}

        {phase.name === "error" && (
          <>
            <Alert color="red" title={t("GOV lookup failed")}>{phase.message}</Alert>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPhase(walk ? { name: "review" } : { name: "find" })}>{t("Back")}</Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}

function toggle(set: Set<string>, id: string, on: boolean): Set<string> {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

function ReviewRow({
  place, isRoot, match, rejected, type, names, disabled, onReject, onLeaveOut, onType,
}: {
  place: GovProposedPlace;
  isRoot: boolean;
  match: GovMatch | undefined;
  rejected: boolean;
  type: string;
  names: Map<string, string>;
  disabled: boolean;
  onReject: (rejected: boolean) => void;
  onLeaveOut: () => void;
  onType: (type: string) => void;
}) {
  const existing = !isRoot && match && !rejected;
  const others = place.altNames.map((n) => {
    const bits = [n.lang, dateLabel(n.date)].filter(Boolean).join(", ");
    return bits ? `${n.value} (${bits})` : n.value;
  });
  const links = place.enclosedBy.map((l) => {
    const when = dateLabel(l.date);
    return `${names.get(l.ref) ?? l.ref}${when ? ` (${when})` : ""}`;
  });
  const matchTitle = match ? String(match.record.title || ((match.record.name ?? {}) as { value?: string }).value || "") : "";
  return (
    <Group wrap="nowrap" gap="sm" align="flex-start">
      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Group gap={6} wrap="nowrap">
          <Text size="sm" fw={isRoot ? 700 : 500}>{place.name.value}</Text>
          {isRoot ? (
            <Badge size="xs" color="blue" variant="light">{t("This place")}</Badge>
          ) : existing && match.by !== "name" ? (
            <Badge size="xs" color="teal" variant="light">{t("In your tree")}</Badge>
          ) : existing ? (
            <Badge size="xs" color="yellow" variant="light">{t("Possible match")}</Badge>
          ) : (
            <Badge size="xs" color="green" variant="light">{t("New")}</Badge>
          )}
          <Anchor href={place.url} target="_blank" rel="noopener noreferrer" size="xs" c="dimmed">{place.govId}</Anchor>
        </Group>
        {existing && matchTitle && matchTitle !== place.name.value && (
          <Text size="xs" c="dimmed">{t("In your tree as: %s").replace("%s", matchTitle)}</Text>
        )}
        {others.length > 0 && <Text size="xs" c="dimmed">{t("Also called: %s").replace("%s", others.join("; "))}</Text>}
        {links.length > 0 && <Text size="xs">{t("Part of: %s").replace("%s", links.join("; "))}</Text>}
        <Group gap="md" pl="sm">
          {!isRoot && match?.by === "name" && (
            <Checkbox
              size="xs"
              label={t("Not the same place, add a new one")}
              checked={rejected}
              disabled={disabled}
              onChange={(e) => onReject(e.currentTarget.checked)}
            />
          )}
          {!isRoot && (
            <Button size="compact-xs" variant="subtle" onClick={onLeaveOut} disabled={disabled}>
              {t("Leave out")}
            </Button>
          )}
        </Group>
      </Stack>
      <GrampsTypeInput
        kind="place_types"
        size="xs"
        value={type}
        disabled={disabled || isRoot || Boolean(existing)}
        onChange={onType}
        style={{ width: 170 }}
      />
    </Group>
  );
}

/** "Look up in GOV…", beside "Look up on Wikidata…" in the place editors. */
export function GovPlaceLookupButton({ stackId, handle, data, onChange }: {
  stackId: string;
  handle: string;
  data: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button variant="default" size="xs" onClick={() => setOpened(true)}>
        {t("Look up in GOV…")}
      </Button>
      <GovPlaceLookupDialog
        opened={opened}
        onClose={() => setOpened(false)}
        stackId={stackId}
        handle={handle}
        data={data}
        onApply={onChange}
      />
    </>
  );
}
