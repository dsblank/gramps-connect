// Preferences > General's "Import & export" (laid out like the tree's
// Import, DisplaySettingsPanel.tsx): export this browser's settings as a
// JSON file, import (merge) one back, or reset them. See store/localSettings.ts
// for what's covered. Import and Reset reload the page, since most settings
// are only read at startup; sign-in is in sessionStorage, so it survives.
import { useState } from "react";
import { Alert, Button, FileButton, Group, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { t, N_ } from "../i18n/i18n";
import { downloadLocalSettings } from "../store/downloadLocalSettings";
import {
  importLocalSettings,
  parseSettingsFile,
  resetLocalSettings,
  SettingsFileInvalid,
  type SettingsFileError,
} from "../store/localSettings";

const FILE_ERRORS: Record<SettingsFileError, string> = {
  notJson: N_("This file isn't a settings file: it isn't valid JSON."),
  wrongFormat: N_("This file isn't a Gramps Connect settings file."),
  newerVersion: N_("This settings file was made by a newer version of Gramps Connect."),
};

type Pending =
  | { kind: "import"; settings: Record<string, string>; skipped: number }
  | { kind: "reset" };

export function LocalSettingsSection() {
  const [pending, setPending] = useState<Pending | null>(null);

  async function chooseFile(file: File | null) {
    if (!file) return;
    try {
      const { settings, skipped } = parseSettingsFile(await file.text());
      setPending({ kind: "import", settings, skipped });
    } catch (err) {
      const message = err instanceof SettingsFileInvalid ? FILE_ERRORS[err.reason] : N_("Couldn't read this file.");
      notifications.show({ color: "red", message: t(message) });
    }
  }

  function confirm() {
    if (!pending) return;
    try {
      if (pending.kind === "import") importLocalSettings(pending.settings);
      else resetLocalSettings();
    } catch (err) {
      console.error("settings change failed", err);
      notifications.show({ color: "red", message: t("This browser isn't allowing settings to be saved.") });
      setPending(null);
      return;
    }
    window.location.reload();
  }

  return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm">
        {t("Export these settings to a file, import them in another browser, or go back to the defaults. Your layout, window positions, search sites, home person, home family and drafts are included; your sign-in, Visited history and the family tree's own preferences are not.")}
      </Text>
      <Group gap="xs">
        <Button variant="default" onClick={downloadLocalSettings}>
          {t("Export settings")}
        </Button>
        <FileButton onChange={chooseFile} accept=".json,application/json">
          {(props) => (
            <Button variant="default" {...props}>
              {t("Import settings…")}
            </Button>
          )}
        </FileButton>
        <Button variant="default" color="red" onClick={() => setPending({ kind: "reset" })}>
          {t("Reset settings…")}
        </Button>
      </Group>
      {pending && (
        <Alert w="100%" color={pending.kind === "reset" ? "red" : "blue"} variant="light">
          <Stack gap="xs">
            {pending.kind === "import" ? (
              <>
                <Text size="sm">
                  {t("Apply {count} settings from this file? Settings that aren't in the file stay as they are. The page will reload.").replace(
                    "{count}",
                    String(Object.keys(pending.settings).length),
                  )}
                </Text>
                {pending.skipped > 0 && (
                  <Text size="xs" c="dimmed">
                    {t("{count} entries in the file aren't settings this version knows, and will be skipped.").replace(
                      "{count}",
                      String(pending.skipped),
                    )}
                  </Text>
                )}
              </>
            ) : (
              <Text size="sm">
                {t("Reset all settings in this browser to their defaults? This also forgets your home person, home family and any unsent blog post drafts, for every tree. Your Visited history and sign-in are kept. The page will reload.")}
              </Text>
            )}
            <Group gap="xs">
              <Button size="xs" color={pending.kind === "reset" ? "red" : undefined} onClick={confirm}>
                {pending.kind === "import" ? t("Import settings") : t("Reset settings")}
              </Button>
              <Button size="xs" variant="default" onClick={() => setPending(null)}>
                {t("Cancel")}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
    </Stack>
  );
}
