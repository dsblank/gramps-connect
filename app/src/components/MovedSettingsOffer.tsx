import { useEffect, useState } from "react";
import { Button, Group, Modal, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { importLocalSettings } from "../store/localSettings";
import { fetchMovedSettings, removeMovedSettings } from "../store/movedSettings";
import { t } from "../i18n/i18n";

/** On a host, at the first sign-in after moving a tree there from the
 * desktop app: offers the settings that came along (movedSettings.ts). */
export function MovedSettingsOffer() {
  const [settings, setSettings] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stopped = false;
    fetchMovedSettings()
      .then((found) => !stopped && setSettings(found))
      .catch(() => {}); // asked again next time
    return () => {
      stopped = true;
    };
  }, []);

  async function answer(use: boolean) {
    if (!settings) return;
    setBusy(true);
    try {
      if (use) importLocalSettings(settings);
      await removeMovedSettings();
      setSettings(null);
      if (use) window.location.reload();
    } catch (err: any) {
      notifications.show({ color: "red", message: err.message ?? String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    // Closing it without an answer asks again next time.
    <Modal opened={settings !== null} onClose={() => setSettings(null)} title={t("Use your settings from Gramps Connect Desktop?")}>
      <Stack gap="md">
        <Text size="sm">
          {t("They came along with your family tree: layout, column widths, window positions, search sites and drafts. The page will reload.")}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => answer(false)} disabled={busy}>{t("No thanks")}</Button>
          <Button onClick={() => answer(true)} loading={busy}>{t("Use them")}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
