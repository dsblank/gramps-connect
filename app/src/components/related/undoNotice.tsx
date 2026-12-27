import { Anchor, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { t } from "../../i18n/i18n";

/** Says what was saved, with an Undo that says how it went. */
export function showUndo(message: string, undo: () => Promise<void>) {
  notifications.show({
    color: "green",
    autoClose: 12000,
    message: (
      <Group gap="xs">
        <Text size="sm">{message}</Text>
        <Anchor
          component="button"
          size="sm"
          onClick={async () => {
            try {
              await undo();
              notifications.show({ color: "blue", message: t("Undone. The tree is back to how it was.") });
            } catch (err) {
              notifications.show({ color: "red", message: err instanceof Error ? err.message : String(err) });
            }
          }}
        >
          {t("Undo")}
        </Anchor>
      </Group>
    ),
  });
}
