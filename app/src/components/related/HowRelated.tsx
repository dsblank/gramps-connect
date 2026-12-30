// Viewer mode: how the person on the page is related to the Home person, as
// a sentence and the Relationship chart, open near the top of their page. With
// no Home person, it asks which person the reader is.
import { useEffect, useState } from "react";
import { Button, Group, Modal, Paper, Text } from "@mantine/core";
import { getHomePersonHandle, loadLinkedPerson, setHomePersonHandle } from "../../store/homePersonPreference";
import { PERSON_VIEW } from "../../store/views";
import { t } from "../../i18n/i18n";
import { RecordPicker } from "../RecordPicker";
import { personLabel } from "../RefPickerField";
import { RelationshipBetween } from "./RelationshipBetween";

export function HowRelated({ handle, revision }: { handle: string; revision: number }) {
  const home = getHomePersonHandle();
  // The account may be linked to a person: ask only once that's known.
  const [loaded, setLoaded] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void loadLinkedPerson().then(() => { if (!cancelled) setLoaded(true); });
    return () => {
      cancelled = true;
    };
  }, []);

  if (home) {
    return (
      <Paper withBorder radius="md" pb="xs">
        <RelationshipBetween from={home} to={handle} revision={revision} chart="always" delayMs={300} shortNames />
      </Paper>
    );
  }
  if (!loaded) return null;
  return (
    <>
      <Group gap="sm">
        <Button variant="light" size="xs" onClick={() => setAsking(true)}>{t("Which person is you?")}</Button>
        <Text size="sm" c="dimmed">{t("Choose yourself to see how you're related.")}</Text>
      </Group>
      <Modal opened={asking} onClose={() => setAsking(false)} title={t("Which person is you?")}>
        <RecordPicker
          view={PERSON_VIEW}
          searchField="gramps_id"
          placeholder={t("Search by name…")}
          buildExpr={PERSON_VIEW.simpleSearch?.buildExpr}
          renderLabel={personLabel}
          onPick={(item) => {
            setHomePersonHandle(item.handle);
            setAsking(false);
          }}
          confirmWithButton
        />
      </Modal>
    </>
  );
}
