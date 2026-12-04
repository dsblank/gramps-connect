import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Textarea, TextInput } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { pickAndAddMedia } from "../../store/addMedia";
import { getViewStore } from "../../store/registry";
import { createTopic } from "../../store/topicsApi";
import { openTopicWindow } from "../../store/topicWindows";
import { DRAFT_TYPE_LABELS, EDITABLE_TYPES, type DraftType, type UseDraftStack } from "../../store/draftStack";
import type { ViewConfig } from "../../store/views";
import { ParticipantsInput } from "./ParticipantsInput";
import { NewBlogPostButton } from "./NewBlogPostDialog";
import { NewStoryButton } from "./NewStoryButton";
import { CitationPasteDialog } from "./CitationPasteDialog";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { newBoardHash } from "../../hash";
import { t } from "../../i18n/i18n";

const PERM_ADD_OBJ = "AddObject";
const PERM_EDIT_OBJ = "EditObject";

/** "a Person"/"an Event" -- matches MenuBar.tsx's own un-translated
 * `New ${DRAFT_TYPE_LABELS[type]}…` interpolation, since these singular
 * names aren't Gramps desktop msgids either. */
function withArticle(label: string): string {
  return `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`;
}

/** The Discussions view's own "Add" button -- a Topic isn't a DraftType (it
 * has no generic edit-dialog form, see EditTopicButton.tsx's own doc
 * comment), so this is a small dedicated create dialog rather than
 * draftStack.ts's stacked flow, same reasoning the old board-message "Add a
 * ToDo" had for using MessageComposer's own modal instead. Requeries the
 * Discussions ViewStore (same as every other view's own create path) and
 * opens the new discussion straight away as a floating window
 * (topicWindows.ts) rather than navigating there -- there's nowhere better
 * to start typing a first message than right after naming it. */
function NewTopicButton() {
  const [opened, setOpened] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [participants, setParticipants] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!hasPermissions(PERM_ADD_OBJ)) return null;

  function close() {
    setOpened(false);
    setTitle("");
    setDescription("");
    setParticipants([]);
    setError(null);
  }

  async function save() {
    if (!title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const token = await getToken();
      const handle = await createTopic(token, title.trim(), description.trim() || undefined, participants);
      getViewStore("topics").requeryDebounced();
      openTopicWindow(handle);
      close();
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button size="xs" onClick={() => setOpened(true)}>{t("Start a discussion")}</Button>
      <Modal opened={opened} onClose={close} title={t("New discussion")}>
        <Stack gap="sm">
          <TextInput label={t("Title")} value={title} onChange={(e) => setTitle(e.currentTarget.value)} autoFocus />
          <Textarea label={t("Description")} value={description} onChange={(e) => setDescription(e.currentTarget.value)} autosize minRows={2} />
          <ParticipantsInput value={participants} onChange={setParticipants} />
          {error && <Alert color="red">{error}</Alert>}
          <Group justify="flex-end">
            <Button variant="default" onClick={close} disabled={saving}>{t("Cancel")}</Button>
            <Button onClick={save} loading={saving} disabled={!title.trim()}>{t("Create")}</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

/** The list's own "create a new one" action -- lives beside RelatedPanel's
 * Edit/Delete/etc for the selected record (and in AsideSplit's empty/merge
 * states, so it stays reachable however many rows are selected) rather than
 * in ListHeader above the table: a per-type create action reads more like
 * "one more thing you can do with this record type" than a property of the
 * list itself, the same reasoning that already grouped it with Edit/Delete
 * in every other object-detail surface in this app. "Add a Person"/"Add an
 * Event" (singular DraftType label, withArticle() above) opens the same
 * stacked create dialog as MenuBar's "Add" menu (draftStack.ts); Discussions
 * and Blog aren't DraftTypes at all, so they render NewTopicButton's/
 * NewBlogPostButton's own dedicated dialogs instead.
 *
 * "story" isn't a blank-form type either: a story is generated from a
 * person or family, so its button (NewStoryButton.tsx) asks whose story it
 * is and runs the same generate flow a record's own Stories "+" does. Media has no create dialog (not in
 * EDITABLE_TYPES) -- a new one starts from a file, so its button opens the
 * file picker instead (store/addMedia.ts), same as MenuBar's "Add Media…".
 * Output has neither, so nothing renders for it. */
export function AddButton({ view, draftStack }: { view: ViewConfig; draftStack?: UseDraftStack }) {
  if (view.key === "topics") return <NewTopicButton />;
  if (view.key === "blog") return <NewBlogPostButton />;
  if (view.key === "story") return <NewStoryButton />;
  if (view.key === "casefile") {
    // A new Evidence Board case starts as an empty, unsaved board; its first
    // Save makes the case file. Saving needs Editor rights, so only editors
    // are offered it.
    if (!canChangeData()) return null;
    return <Button size="xs" onClick={() => (window.location.hash = newBoardHash())}>{t("New case file")}</Button>;
  }
  if (view.key === "media") {
    if (!hasPermissions(PERM_ADD_OBJ)) return null;
    return <Button size="xs" onClick={pickAndAddMedia}>{t("Add media")}</Button>;
  }

  const type = view.key as DraftType;
  const canAdd =
    type !== "story" &&
    EDITABLE_TYPES.includes(type) &&
    hasPermissions(...(type === "family" ? [PERM_ADD_OBJ, PERM_EDIT_OBJ] : [PERM_ADD_OBJ]));
  if (!canAdd || !draftStack) return null;

  const add = (
    <Button size="xs" onClick={() => draftStack.openDraft(type)}>
      Add {withArticle(DRAFT_TYPE_LABELS[type])}
    </Button>
  );
  if (type !== "citation") return add;
  // One row, also where the buttons are stacked (AsideSplit's empty list).
  return (
    <Group gap="xs" wrap="nowrap">
      {add}
      <PasteCitationButton />
    </Group>
  );
}

/** Beside the Citations list's "Add a Citation": a citation copied from a
 * website, marked up into its parts (CitationPasteDialog.tsx). Made here,
 * it isn't attached to any record. */
function PasteCitationButton() {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button size="xs" variant="default" onClick={() => setOpened(true)}>
        {t("Paste a citation…")}
      </Button>
      <CitationPasteDialog opened={opened} onClose={() => setOpened(false)} />
    </>
  );
}
