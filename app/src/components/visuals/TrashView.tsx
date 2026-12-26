// View > Trash: the tree's deleted records, newest first, each with Restore
// (store/trash.ts reads them from the change history; restoring undoes the
// delete, UndoChangeModal.tsx).
import { useEffect, useRef, useState } from "react";
import { Badge, Box, Button, Center, Group, Image, Stack, Text } from "@mantine/core";
import { getToken } from "../../auth/auth";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { AGE_GROUP_LABELS, groupByAge } from "../../store/ageGroups";
import { fetchTrashNames, isPlainDelete, newTrashScan, scanFurther, type TrashEntry, type TrashName, type TrashScan } from "../../store/trash";
import { displayName } from "../../store/userDirectory";
import { formatChange, formatChangeTitle } from "../../store/views";
import { UndoChangeModal } from "../related/UndoChangeModal";
import { iconFor, labelFor } from "./ObjectResultList";
import { VisualFrame } from "./VisualFrame";
import { t } from "../../i18n/i18n";

/** How many records of one delete are named. */
const NAMED = 3;

export function TrashView() {
  const [scan, setScan] = useState<TrashScan | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<{ id: number; name: string } | null>(null);
  const requestRef = useRef(0);
  const allowed = canChangeData();

  async function read(from: TrashScan) {
    const request = ++requestRef.current;
    setReading(true);
    setError(null);
    try {
      const next = await scanFurther(await getToken(), from);
      if (requestRef.current === request) setScan(next);
    } catch (err) {
      if (requestRef.current === request) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (requestRef.current === request) setReading(false);
    }
  }

  useEffect(() => {
    if (allowed) void read(newTrashScan());
    return () => {
      requestRef.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const entries = scan?.entries ?? [];
  const empty = !allowed ? (
    <Text size="sm" c="dimmed" ta="center">{t("Only people who can edit this tree can restore deleted records.")}</Text>
  ) : scan?.done && entries.length === 0 ? (
    <Text size="sm" c="dimmed" ta="center">{t("Nothing has been deleted.")}</Text>
  ) : undefined;

  return (
    <>
      <VisualFrame
        title={t("Trash")}
        loading={allowed && !scan && !error}
        loadingText={t("Looking for deleted records…")}
        error={error}
        empty={empty}
        status={
          scan?.backTo && !scan.done ? (
            <Text size="xs" c="dimmed" title={formatChangeTitle(scan.backTo)}>
              {t("Looked back to {when}").replace("{when}", formatChange(scan.backTo))}
            </Text>
          ) : undefined
        }
      >
        <Box style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
          <Stack gap="xl" maw={900} ml="5%" p="md">
            {groupByAge(entries, (entry) => entry.timestamp).map((group) => (
              <Stack key={group.key} gap="md">
                <Text size="sm" fw={600} c="dimmed" tt="uppercase">{t(AGE_GROUP_LABELS[group.key])}</Text>
                {group.items.map((entry) => (
                  <TrashRow key={entry.id} entry={entry} onRestore={(name) => setRestoring({ id: entry.id, name })} />
                ))}
              </Stack>
            ))}
            {scan && !scan.done && (
              <Center>
                <Button variant="default" onClick={() => void read(scan)} loading={reading}>{t("Look further back")}</Button>
              </Center>
            )}
          </Stack>
        </Box>
      </VisualFrame>
      <UndoChangeModal
        transactionId={restoring?.id ?? null}
        restoring={restoring?.name ?? ""}
        onClose={() => setRestoring(null)}
        onUndone={() => setScan((s) => s && { ...s, entries: s.entries.filter((e) => e.id !== restoring?.id) })}
        onPutBack={() => void read(newTrashScan())}
      />
    </>
  );
}

function TrashRow({ entry, onRestore }: { entry: TrashEntry; onRestore: (name: string) => void }) {
  const [names, setNames] = useState<TrashName[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    getToken()
      .then((token) => fetchTrashNames(token, entry, NAMED))
      // Still restorable without a name.
      .catch(() => entry.records.slice(0, NAMED).map((r): TrashName => ({ type: r.cls.toLowerCase(), name: "" })))
      .then((found) => {
        if (!cancelled) setNames(found);
      });
    return () => {
      cancelled = true;
    };
  }, [entry]);

  const more = entry.records.length - NAMED;
  const when = formatChange(entry.timestamp);
  const title = names?.[0]?.name || t(labelFor(entry.records[0].cls.toLowerCase()));
  return (
    <Group align="flex-start" justify="space-between" gap="md" wrap="nowrap">
      <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
        {(names ?? [{ type: entry.records[0].cls.toLowerCase(), name: "…" }]).map((n, i) => (
          <Group key={i} gap={6} wrap="nowrap" align="center">
            {iconFor(n.type) && <Image src={iconFor(n.type)} alt="" w={16} h={16} />}
            <Badge size="xs" variant="light" color="gray" style={{ flexShrink: 0 }}>{t(labelFor(entry.records[i].cls.toLowerCase()))}</Badge>
            <Text size="md" fw={i === 0 ? 500 : 400} style={{ overflowWrap: "anywhere" }}>{n.name}</Text>
          </Group>
        ))}
        {more > 0 && <Text size="sm">{t("and {count} more").replace("{count}", more.toLocaleString())}</Text>}
        <Text size="xs" c="dimmed" title={formatChangeTitle(entry.timestamp)}>
          {(entry.user ? t("Deleted {when} by {user}").replace("{user}", displayName(entry.user)) : t("Deleted {when}")).replace("{when}", when)}
          {/* What else the change was: a merge, an undo. */}
          {entry.description && !isPlainDelete(entry) && ` · ${entry.description}`}
        </Text>
      </Stack>
      <Button size="xs" variant="default" disabled={!names} onClick={() => onRestore(title)} aria-label={`${t("Restore")} ${title}`}>
        {t("Restore")}
      </Button>
    </Group>
  );
}
