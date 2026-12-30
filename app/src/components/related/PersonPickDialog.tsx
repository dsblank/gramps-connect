import { useMemo, useState, type ReactNode } from "react";
import { Modal, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { RecordPicker } from "../RecordPicker";
import { pickerResultLabel } from "../RefPickerField";
import { PERSON_VIEW } from "../../store/views";
import { useDraftStackContext } from "../../store/draftStackContext";
import { createViaDraft, type StartName } from "./AttachControl";
import { t } from "../../i18n/i18n";

/** Someone already in the tree, or a new person: the one dialog behind the
 * person page's "Add a father", "Add a partner", "Add a child". Picking
 * runs `onChosen` straight away; "Create person" opens a New Person
 * editor (starting from `createData`, e.g. a father's gender) and runs it
 * once that's saved. `children` goes above the search, e.g. which family
 * a child joins. */
export function PersonPickDialog({ opened, onClose, title, createData, startName, onChosen, exclude, children }: {
  opened: boolean;
  /** Left out of the search: the person being given a father, say, and
   * anyone who couldn't sensibly be chosen (a partner offered as a child). */
  exclude?: string[];
  onClose: () => void;
  title: string;
  createData?: Record<string, unknown>;
  /** The surname that new person starts with. */
  startName?: StartName;
  onChosen: (handle: string) => Promise<void>;
  children?: ReactNode;
}) {
  const draftStack = useDraftStackContext();
  const [busy, setBusy] = useState(false);
  const base = PERSON_VIEW.simpleSearch?.buildExpr;
  // Memoized: the picker searches again whenever this changes.
  const excludeKey = (exclude ?? []).join(",");
  const buildExpr = useMemo(() => {
    const left = excludeKey ? excludeKey.split(",") : [];
    return left.length
      ? (term: string) => [base?.(term), ...left.map((h) => `handle != "${h}"`)].filter(Boolean).map((c) => `(${c})`).join(" and ")
      : base;
  }, [base, excludeKey]);
  const createNew = createViaDraft(draftStack, "person", createData ? () => createData : undefined, "person", onChosen, startName);

  async function pick(handle: string) {
    setBusy(true);
    try {
      await onChosen(handle);
      onClose();
    } catch (e) {
      notifications.show({ color: "red", title: t("Couldn't add them"), message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title={title} size="sm">
      <Stack gap="xs">
        {children}
        <Text size="xs" c="dimmed">{t("Find someone already in the tree, or create a new person.")}</Text>
        <RecordPicker
          view={PERSON_VIEW}
          searchField="gramps_id"
          placeholder={PERSON_VIEW.simpleSearch?.placeholder ?? "Search…"}
          buildExpr={buildExpr}
          renderLabel={(item) => pickerResultLabel("person", item)}
          onPick={(item) => { if (!busy) void pick(item.handle); }}
          confirmWithButton
          createLabel="person"
          onCreateNew={createNew ? (query) => { onClose(); createNew(query); } : undefined}
        />
      </Stack>
    </Modal>
  );
}
