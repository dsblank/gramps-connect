import { Button, Group, Text } from "@mantine/core";
import type { PendingOutline } from "../store/pendingOutline";
import { PENDING_OUTLINE_KEY } from "../store/pendingOutlineKey";
import { t } from "../i18n/i18n";

/** In a place's editor, after a Wikidata lookup: the outline that comes
 * with saving it, and a way to leave it out. */
export function PendingOutlineNote({ data, onChange }: {
  data: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const outline = data[PENDING_OUTLINE_KEY] as PendingOutline | undefined;
  if (!outline) return null;
  return (
    <Group gap="xs">
      <Text size="xs" c="dimmed">{t("The outline of {name} will be added when you save.").replace("{name}", outline.label)}</Text>
      <Button size="compact-xs" variant="subtle" onClick={() => onChange({ [PENDING_OUTLINE_KEY]: undefined })}>
        {t("Don't add it")}
      </Button>
    </Group>
  );
}
