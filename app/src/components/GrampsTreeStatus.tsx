import { useEffect, useRef, useState } from "react";
import { Badge, Button, Group, Text, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { type DesktopTreeStatus, type GrampsTreeProblem, fetchDesktopStatus } from "../store/desktopTrees";
import { clearAllOpfs } from "../store/opfs";
import { t } from "../i18n/i18n";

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
    return (
      <Tooltip
        label={t("Gramps has this family tree open, so nothing can be changed here. Close the tree in Gramps to make changes.")}
        multiline
        w={300}
        withArrow
      >
        <Badge color="yellow" variant="light">
          {t("Read-only: open in Gramps")}
        </Badge>
      </Tooltip>
    );
  }
  return null;
}
