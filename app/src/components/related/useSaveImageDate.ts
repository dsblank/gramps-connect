import { useState } from "react";
import { notifications } from "@mantine/notifications";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t } from "../../i18n/i18n";
import { saveImageDate, undoImageDate } from "../../store/imageDate";
import { formatDisplayDate } from "../../store/placeIndex";
import { showUndo } from "./undoNotice";

/** What a section's "Use this date" does: saves the date to the image, with
 * Undo in the notice. */
export function useSaveImageDate(handle: string, onRefetch?: () => void) {
  const [saving, setSaving] = useState(false);

  async function save(date: GrampsDate) {
    setSaving(true);
    try {
      const { saved } = await saveImageDate(handle, date);
      onRefetch?.();
      if (saved) {
        showUndo(`${t("Image dated")}: ${formatDisplayDate(date)}`, async () => {
          await undoImageDate(saved);
          onRefetch?.();
        });
      }
    } catch (err) {
      notifications.show({ color: "red", title: t("Not saved"), message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  }

  return { saving, save };
}
