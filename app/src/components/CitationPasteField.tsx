// At the top of a new citation's editor: "Paste a citation…" copied from a
// website, marked up into its parts (CitationPasteDialog.tsx), fills in
// this editor -- its source (an existing one with the same title, or a
// new one opened from its Source field), page, date and attributes. The
// pasted text is kept on the citation. Offered until it has pasted text.
import { useState } from "react";
import { Button, Group, Text } from "@mantine/core";
import { pastedCitationText } from "../store/citationFormat";
import type { PasteDrafts } from "../store/citationPasteSave";
import type { DraftEntry } from "../store/draftStack";
import { useDraftStackContext } from "../store/draftStackContext";
import { CitationPasteDialog } from "./related/CitationPasteDialog";
import { t } from "../i18n/i18n";

type Attribute = { type?: unknown; value?: unknown };
const typeName = (a: Attribute) => (a.type && typeof a.type === "object" ? (a.type as { string?: string }).string : a.type);

export function CitationPasteField({
  draft, stack, onChange, onCloseDraft, onFilled,
}: {
  draft: DraftEntry;
  stack: DraftEntry[];
  onChange: (patch: Record<string, unknown>) => void;
  onCloseDraft: (handle: string) => void;
  /** After filling in: e.g. show the editor's details, where the parts went. */
  onFilled: () => void;
}) {
  const draftStack = useDraftStackContext();
  const [opened, setOpened] = useState(false);
  const offered = draft.mode === "new" && !pastedCitationText(draft.data.attribute_list);

  function fill(drafts: PasteDrafts) {
    // A source already being made here gives way to the pasted one.
    const nested = stack.find((d) => d.active && d.openedFrom?.handle === draft.handle && d.openedFrom.field === "source_handle");
    if (nested) onCloseDraft(nested.handle);
    // The pasted parts win; attributes it doesn't have are kept.
    const pastedAttrs = (drafts.citation.attribute_list as Attribute[]) ?? [];
    const taken = new Set(pastedAttrs.map(typeName));
    const kept = ((draft.data.attribute_list as Attribute[] | undefined) ?? []).filter((a) => !taken.has(typeName(a)));
    onChange({ ...drafts.citation, attribute_list: [...kept, ...pastedAttrs] });
    if (drafts.source && draftStack) {
      const source = draftStack.openDraft("source", { handle: draft.handle, field: "source_handle" }, { data: drafts.source });
      if (drafts.repository) draftStack.setExtraObjects(source, { create: [drafts.repository], update: [] });
      draftStack.hideDraft(source);
    }
    onFilled();
  }

  return (
    <>
      {offered && (
        <Group gap="xs" wrap="nowrap">
          <Button size="compact-sm" variant="light" onClick={() => setOpened(true)}>
            {t("Paste a citation…")}
          </Button>
          <Text size="xs" c="dimmed">
            {t("Copied one from a website? Paste it to fill this in.")}
          </Text>
        </Group>
      )}
      {/* Always mounted: a Modal in a Modal.Stack must not be unmounted
          (see EditDialogs.tsx). Its stack is the editors'. */}
      <CitationPasteDialog opened={opened} onClose={() => setOpened(false)} onFill={fill} stackId={`${draft.handle}-paste`} />
    </>
  );
}
