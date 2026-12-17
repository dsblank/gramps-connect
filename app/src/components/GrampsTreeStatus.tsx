import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Group, Popover, Stack, Text, Tooltip, UnstyledButton } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { getTreeId, hasPermissions } from "../auth/auth";
import {
  type DesktopTreeStatus,
  type GrampsLock,
  type GrampsTreeProblem,
  fetchDesktopStatus,
  unlockGrampsTree,
} from "../store/desktopTrees";
import { clearAllOpfs } from "../store/opfs";
import { confirmDialog } from "../store/confirmDialog";
import { t, N_ } from "../i18n/i18n";

const POLL_MS = 5000;
const CHANGED_NOTIFICATION_ID = "gramps-tree-changed";

/** Plain-words reason a Gramps tree can't be used here. */
export function grampsProblemText(problem: GrampsTreeProblem | string): string {
  switch (problem) {
    case "schema_older":
      return t("This family tree was made by an older version of Gramps. Open it in Gramps 6.0 first to bring it up to date.");
    case "schema_newer":
      return t("This family tree was made by a newer version of Gramps than the one Gramps Connect uses (6.0), so it can't be opened here.");
    case "not_found":
      return t("This family tree's folder can't be found. It may be on a drive that isn't connected.");
    case "not_a_tree":
      return t("This folder isn't a Gramps family tree.");
    case "not_sqlite":
      return t("Only family trees stored in SQLite, the Gramps 6 default, can be used.");
    case "own_tree":
      return t("This folder already belongs to Gramps Connect.");
    case "already_linked":
      return t("Gramps Connect is already using this family tree: it's in the Family Trees list, marked Gramps. To add it again, select it there and click Stop using first.");
    default:
      return t("This family tree's database can't be read.");
  }
}

const LOCKED_EXPLANATION =
  N_("Gramps has this family tree open, or Gramps stopped without unlocking it. Opening and closing the tree in Gramps unlocks it.");

/** "Locked by dsblank@precision since 26 Aug 2025, 06:24". */
function lockedSince(lock: GrampsLock | null | undefined): string {
  if (!lock) return t("Locked by Gramps.");
  const when = new Date(lock.since);
  const date = Number.isNaN(when.getTime())
    ? lock.since
    : when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return t("Locked by {who} since {when}.").replace("{who}", lock.by || t("Gramps")).replace("{when}", date);
}

/** What a lock means, and (for the site admin) a way to remove it, asked
 * first like every other risky step (confirmDialog): Gramps' own "break
 * lock". */
export function GrampsLockNotice({
  lock,
  onUnlock,
}: {
  lock: GrampsLock | null | undefined;
  /** Removes the lock; omitted for someone who may not. */
  onUnlock?: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function unlock() {
    if (!onUnlock) return;
    const ok = await confirmDialog(
      `${lockedSince(lock)} ${t("Only unlock it if Gramps isn't using this tree, on this computer or any other. If Gramps does have it open, Gramps and Gramps Connect could both change it at the same time.")}`,
      t("Unlock"),
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await onUnlock();
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap={6}>
      <Text size="sm">
        {lockedSince(lock)} {t(LOCKED_EXPLANATION)}
      </Text>
      {error && <Alert color="red">{error}</Alert>}
      {onUnlock && (
        <Group>
          <Button size="xs" variant="default" onClick={unlock} loading={busy}>
            {t("Unlock…")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

/** Shown in the header while the current tree is a desktop Gramps tree used
 * in place (desktop app only; renders nothing anywhere else): says when
 * Gramps has it open, so nothing can be changed here, or when it can't be
 * used at all, e.g. after Gramps upgraded it. When the tree is changed in
 * Gramps, drops this tab's cached lists and offers a reload. */
export function GrampsTreeStatus() {
  const [status, setStatus] = useState<DesktopTreeStatus | null>(null);
  const firstStamp = useRef<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function check() {
      let next: DesktopTreeStatus | null | undefined;
      try {
        next = await fetchDesktopStatus();
      } catch {
        next = undefined; // a failed check: try again next time
      }
      if (stopped) return;
      if (next === null || (next && !next.linked)) return; // not the desktop app, or not such a tree
      if (next) {
        setStatus(next);
        const stamp = next.changed ?? "";
        if (firstStamp.current === null) {
          firstStamp.current = stamp;
        } else if (stamp !== firstStamp.current) {
          firstStamp.current = stamp;
          await clearAllOpfs();
          notifications.show({
            id: CHANGED_NOTIFICATION_ID,
            autoClose: false,
            title: t("Changed in Gramps"),
            message: (
              <Group justify="space-between" wrap="nowrap" gap="sm">
                <Text size="sm">{t("This family tree was changed in Gramps. Reload to see the changes.")}</Text>
                <Button size="xs" onClick={() => window.location.reload()}>
                  {t("Reload")}
                </Button>
              </Group>
            ),
          });
        }
      }
      timer = setTimeout(check, POLL_MS);
    }

    check();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!status?.linked) return null;
  if (status.problem) {
    return (
      <Tooltip label={grampsProblemText(status.problem)} multiline w={300} withArrow>
        <Badge color="red" variant="light">
          {t("Can't open this tree")}
        </Badge>
      </Tooltip>
    );
  }
  if (status.open_in_gramps) {
    const badge = (
      <Badge color="yellow" variant="light" style={{ cursor: "pointer" }}>
        {t("Read-only: locked by Gramps")}
      </Badge>
    );
    return (
      <Popover width={340} withArrow shadow="md" position="bottom-end">
        <Popover.Target>
          <UnstyledButton aria-label={t("Read-only: locked by Gramps")}>{badge}</UnstyledButton>
        </Popover.Target>
        <Popover.Dropdown>
          <Stack gap={6}>
            <Text size="sm" fw={500}>
              {t("Nothing can be changed here while the tree is locked.")}
            </Text>
            <GrampsLockNotice
              lock={status.lock}
              onUnlock={
                hasPermissions("AddTree")
                  ? async () => {
                      await unlockGrampsTree({ treeId: getTreeId() ?? "" });
                      setStatus({ ...status, open_in_gramps: false, lock: null });
                    }
                  : undefined
              }
            />
          </Stack>
        </Popover.Dropdown>
      </Popover>
    );
  }
  return null;
}
