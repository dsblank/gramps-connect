import { useEffect, useState } from "react";
import { Button, Group, Loader, Modal, Stack, Text, UnstyledButton } from "@mantine/core";
import { findBoxes, type BoxChoice, type BoxOwner } from "../../store/mediaBoxes";
import { MediaThumbnail } from "../related/MediaThumbnail";
import { t } from "../../i18n/i18n";

/** "Crop" for a picture in a note: which of the boxes already drawn on this
 * photo to show it cropped to. Boxes are drawn where they belong (a
 * citation's Media section, a person's), not here, so changing one later
 * changes it in every note that uses it. */
export function PictureBoxPicker({ opened, onClose, photo, current, onPick }: {
  opened: boolean;
  onClose: () => void;
  photo: string;
  current: BoxOwner | null;
  /** `null` is the whole picture. */
  onPick: (owner: BoxOwner | null) => void;
}) {
  const [choices, setChoices] = useState<BoxChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    setChoices(null);
    setError(null);
    findBoxes(photo)
      .then((found) => {
        if (!cancelled) setChoices(found);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [opened, photo]);

  return (
    <Modal opened={opened} onClose={onClose} title={t("Crop picture")} size="md">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("Choose a box already drawn on this photo. Change the box where it is drawn and every note using it follows.")}
        </Text>
        {error && <Text c="red" size="sm">{error}</Text>}
        {!choices && !error && <Loader size="sm" />}
        {choices && choices.length === 0 && (
          <Text size="sm">{t("No box is drawn on this photo yet. Draw one in the Media section of the person, citation or other record it belongs to.")}</Text>
        )}
        {choices?.map((c) => (
          <UnstyledButton
            key={`${c.owner.objectClass}/${c.owner.handle}`}
            onClick={() => onPick(c.owner)}
            style={{
              padding: 6,
              borderRadius: "var(--mantine-radius-sm)",
              outline: current && current.handle === c.owner.handle && current.objectClass === c.owner.objectClass
                ? "2px solid var(--mantine-primary-color-filled)" : undefined,
            }}
          >
            <Group gap="sm" wrap="nowrap">
              <MediaThumbnail handle={photo} mime="image/*" size={56} rect={c.rect} />
              <Text size="sm">{c.label}</Text>
            </Group>
          </UnstyledButton>
        ))}
        <Group justify="space-between">
          <Button variant="default" size="xs" onClick={() => onPick(null)} disabled={!current}>{t("Show the whole picture")}</Button>
          <Button variant="subtle" size="xs" onClick={onClose}>{t("Close")}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
