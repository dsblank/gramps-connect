// The place editors' check before an enclosing place is added to a draft:
// it can't be the place itself or one that's already inside it
// (placeHierarchy.ts's wouldCreateCycle), counting places still being
// edited in the same stack of dialogs.
import { useState } from "react";
import { notifications } from "@mantine/notifications";
import { getToken } from "../auth/auth";
import { CYCLE_MESSAGE, wouldCreateCycle } from "../store/placeHierarchy";
import { t } from "../i18n/i18n";

/** `checking` is true while a check is in flight: the caller holds back its
 * Save meanwhile, so the picked place isn't left out of it. */
export function useEnclosingPlaceCheck(): {
  checking: boolean;
  /** Whether `candidate` may enclose `placeHandle`; says why when not. */
  canEnclose: (placeHandle: string, candidate: string, pending?: Map<string, Record<string, unknown>>) => Promise<boolean>;
} {
  const [running, setRunning] = useState(0);

  async function canEnclose(placeHandle: string, candidate: string, pending?: Map<string, Record<string, unknown>>) {
    setRunning((n) => n + 1);
    try {
      if (await wouldCreateCycle(await getToken(), placeHandle, candidate, pending)) throw new Error(CYCLE_MESSAGE);
      return true;
    } catch (err) {
      notifications.show({
        color: "red",
        title: t("Couldn't change enclosing places"),
        message: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      setRunning((n) => n - 1);
    }
  }

  return { checking: running > 0, canEnclose };
}
