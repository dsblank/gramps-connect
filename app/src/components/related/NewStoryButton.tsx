// The Stories view's "New story": the same story a person's or family's
// Stories section makes with its "+", started from the Stories list
// instead. A story is always built from someone's events, so this first
// asks whose story it is, then shows the same options (StoryOptionsDialog)
// and generates it the same way (storyApi.ts's generateStory, which also
// attaches it to that person or family).
import { useState } from "react";
import { Alert, Button, Modal, SegmentedControl, Stack, Text } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { fetchObjectExtended, type ObjectDetail } from "../../store/objectDetail";
import { generateStory } from "../../store/storyApi";
import type { StoryOptions, StorySpec } from "../../store/storyBuilder";
import { FAMILY_VIEW, PERSON_VIEW } from "../../store/views";
import { RecordPicker } from "../RecordPicker";
import { personLabel, pickerResultLabel } from "../RefPickerField";
import { StoryView } from "../StoryView";
import { StoryOptionsDialog } from "./StoryOptionsDialog";
import { summaryLine } from "./summary";
import { t } from "../../i18n/i18n";

type Kind = "person" | "family";

export function NewStoryButton() {
  const [kind, setKind] = useState<Kind>("person");
  const [picking, setPicking] = useState(false);
  const [subject, setSubject] = useState<ObjectDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [spec, setSpec] = useState<StorySpec | null>(null);

  // The same rights the "+" in a record's Stories section needs: the story
  // is a new Note, attached to that record.
  if (!hasPermissions("AddObject", "EditObject")) return null;

  const view = kind === "family" ? FAMILY_VIEW : PERSON_VIEW;

  async function pick(handle: string) {
    setLoading(true);
    setError(null);
    try {
      const token = await getToken();
      setSubject(await fetchObjectExtended(token, view, handle));
      setPicking(false);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setLoading(false);
    }
  }

  async function generate(options: StoryOptions) {
    if (!subject) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      const personName = summaryLine("person", subject) || "this person";
      setSpec(await generateStory(token, view, subject, personName, options));
      setSubject(null);
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="xs"
        onClick={() => {
          setError(null);
          setPicking(true);
        }}
      >
        {t("New story")}
      </Button>
      <Modal opened={picking} onClose={() => setPicking(false)} title={t("New story")} size="sm">
        <Stack gap="sm">
          <Text size="sm">{t("Whose story is it?")}</Text>
          <SegmentedControl
            size="xs"
            value={kind}
            onChange={(v) => setKind(v as Kind)}
            data={[
              { value: "person", label: t("A person") },
              { value: "family", label: t("A family") },
            ]}
          />
          {error && <Alert color="red">{error}</Alert>}
          <RecordPicker
            key={kind}
            view={view}
            searchField="gramps_id"
            placeholder={view.simpleSearch?.placeholder ?? t("Search…")}
            buildExpr={view.simpleSearch?.buildExpr}
            renderLabel={kind === "family" ? (item) => pickerResultLabel("family", item) : personLabel}
            onPick={(item) => void pick(item.handle)}
            confirmWithButton
          />
          {loading && <Text size="xs" c="dimmed">{t("Loading…")}</Text>}
          <Text size="xs" c="dimmed">
            {t("The story is made from their events, and is added to their Stories.")}
          </Text>
        </Stack>
      </Modal>
      {subject && (
        <StoryOptionsDialog
          opened
          title={kind === "family" ? t("Add a family's story") : t("Add a person's story")}
          view={view}
          detail={subject}
          busy={busy}
          error={error}
          onClose={() => setSubject(null)}
          onGenerate={generate}
        />
      )}
      <StoryView spec={spec} opened={spec !== null} onClose={() => setSpec(null)} />
    </>
  );
}
