import { useState } from "react";
import { notifications } from "@mantine/notifications";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { zipRefs, type RawRef } from "../../../store/objectDetail";
import { detachRefListEntry, moveRefListEntry } from "../../../store/refListApi";
import { REPOSITORY_VIEW } from "../../../store/views";
import { AttachControl } from "../AttachControl";
import { RefEditDialog } from "../RefEditDialog";
import { SortableList, useOptimisticOrder } from "../../SortableList";
import { summaryLine } from "../summary";
import { useSection } from "../useSection";
import { SectionShell, RefRow } from "./shared";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

import { thisOne } from "../../../i18n/typePhrases";
/** Source.reporef_list -- repositories this source is held at, each
 * carrying its own call_number/media_type (RepoRef, not a bare handle).
 * Attach (AttachControl, refListApi.ts) defaults both to "" -- the edit
 * icon below (already wired) is the fix-up path for anything else, same as
 * it always has been for an existing row.
 *
 * Each row can be dragged by its grip to reorder them, as in Gramps'
 * Repositories tab: the first is the one a formatted citation names
 * (FormattedCitationSection.tsx, CitationFormatDialog.tsx), so people put
 * the archive holding the original first and publishers after (#263). One
 * PUT per drop via moveRefListEntry: one undoable transaction, keeping
 * each RepoRef's call number and media type. */
export function RepositoriesSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(view.key, "repositories");
  const order = useOptimisticOrder(zipRefs(detail.reporef_list, detail.extended?.repositories), detail);
  const rows = order.rows;
  const [editingRef, setEditingRef] = useState<RawRef | null>(null);
  const canEdit = hasPermissions("EditObject");
  const [moving, setMoving] = useState(false);
  if (rows.length === 0 && !canEdit) return null;

  async function handleRemove(handle: string, target: unknown) {
    const summary = summaryLine("repository", target) || thisOne("repository");
    if (!(await confirmDialog(t("Remove {item} from this source? This does not delete the repository itself.").replace("{item}", summary)))) return;
    const token = await getToken();
    await detachRefListEntry(token, view, detail.handle, "reporef_list", handle);
    onRefetch?.();
  }

  async function handleMove(from: number, to: number) {
    if (moving) return;
    const handle = rows[from].ref.ref;
    order.move(from, to);
    setMoving(true);
    try {
      const token = await getToken();
      await moveRefListEntry(token, view, detail.handle, "reporef_list", from, to, handle);
      onRefetch?.();
    } catch (err) {
      order.revert();
      notifications.show({
        color: "red",
        title: t("Couldn't change the order of the repositories"),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setMoving(false);
    }
  }

  function added() {
    section.show();
    onRefetch?.();
  }

  return (
    <SectionShell
      {...section.shell(rows.length)}
      label={t("Repositories")}
      action={canEdit && (
        <AttachControl
          targetView={view}
          targetHandle={detail.handle}
          pickerView={REPOSITORY_VIEW}
          listField="reporef_list"
          buildEntry={(handle) => ({ _class: "RepoRef", ref: handle, call_number: "", media_type: "" })}
          itemLabel="a repository"
          createType="repository"
          onAttached={added}
        />
      )}
    >
      <SortableList
        keys={rows.map((row) => row.ref.ref)}
        onMove={handleMove}
        disabled={!canEdit}
        gap="var(--mantine-spacing-sm)"
        renderItem={(i, grip) => {
          const { ref, target } = rows[i];
          return (
            <RefRow
              type="repository"
              handle={ref.ref}
              obj={target}
              refMeta={ref}
              grip={grip}
              onNavigate={onNavigate}
              onEdit={canEdit ? () => setEditingRef(ref) : undefined}
              onRemove={canEdit ? () => handleRemove(ref.ref, target) : undefined}
            />
          );
        }}
      />
      {editingRef && (
        <RefEditDialog
          opened
          onClose={() => setEditingRef(null)}
          refType="repo"
          view={view}
          objectHandle={detail.handle}
          listField="reporef_list"
          targetHandle={editingRef.ref}
          refMeta={editingRef}
          onSaved={() => {
            setEditingRef(null);
            onRefetch?.();
          }}
        />
      )}
    </SectionShell>
  );
}
