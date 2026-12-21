import { useState } from "react";
import { Alert, Button, Group, Modal, Select, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { builtinTemplatesFor, CITATION_FORMATTERS, useDisplaySettings } from "../../store/displaySettings";
import { citationFormatterLabel } from "../../store/citationFormat";
import { getViewStore } from "../../store/registry";
import { setSourceTemplates } from "../../store/sourceTemplateBulk";
import { TransactionConflictError } from "../../store/transactionsApi";
import type { ViewConfig } from "../../store/views";
import { showUndoNotice } from "../undoNotice";
import { t } from "../../i18n/i18n";

/** What the choice stores for Legacy and Enhanced: their English names,
 * which chooseCitationFormat matches in any language. */
const FORMATTER_NAMES = { legacy: "Legacy", enhanced: "Enhanced" } as const;

/** The choice that removes the sources' own template (a Select value
 * can't be ""). */
const NONE = "\u0000none";

/** Beside BulkTagButton for selected sources: choose the template their
 * citations are written with, as the Formatted citation's Template does
 * for one source, as one transaction with an Undo notice. */
export function BulkSourceTemplateButton({ view, handles }: { view: ViewConfig; handles: string[] }) {
  const [opened, setOpened] = useState(false);
  if (view.key !== "source" || !canChangeData()) return null;
  return (
    <>
      <Button variant="default" size="xs" onClick={() => setOpened(true)}>
        {t("Template")}
      </Button>
      {opened && <SourceTemplateModal handles={handles} onClose={() => setOpened(false)} />}
    </>
  );
}

function SourceTemplateModal({ handles, onClose }: { handles: string[]; onClose: () => void }) {
  const settings = useDisplaySettings();
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const store = getViewStore("source");
  const count = handles.length;

  const builtins = builtinTemplatesFor(settings);
  const data = [
    { group: t("None"), items: [{ value: NONE, label: t("No template of their own") }] },
    { group: t("Gramps' own"), items: CITATION_FORMATTERS.map((f) => ({ value: FORMATTER_NAMES[f], label: citationFormatterLabel(f) })) },
    ...(settings.citation.templates.length
      ? [{ group: t("This tree's"), items: settings.citation.templates.map((tpl) => ({ value: tpl.name, label: tpl.name })) }]
      : []),
    { group: t("Websites"), items: builtins.filter((b) => b.group === "website").map((b) => ({ value: b.name, label: b.name })) },
    { group: t("General"), items: builtins.filter((b) => b.group === "general").map((b) => ({ value: b.name, label: t(b.name) })) },
  ].filter((g) => g.items.length);

  async function apply(choice: string) {
    const name = choice === NONE ? "" : choice;
    setSaving(true);
    setError(null);
    const message = name ? `Use the ${name} template for ${count} sources` : `Remove the template of ${count} sources`;
    try {
      const done = await setSourceTemplates(handles, name, message);
      store.requeryDebounced();
      onClose();
      if (done.changed === 0) {
        notifications.show({ color: "green", message: t("Every selected source already had it.") });
        return;
      }
      showUndoNotice({
        message: (done.changed === 1 ? t("Changed the template of 1 source.") : t("Changed the template of {count} sources."))
          .replace("{count}", done.changed.toLocaleString()),
        transaction: done.transaction,
        undoMessage: `Undo: ${message}`,
        undoneMessage: t("Templates put back."),
        conflictMessage: t("One of these sources was changed since, so the templates weren't put back."),
        onUndone: () => store.requeryDebounced(),
      });
    } catch (err) {
      // One transaction: on an error nothing was changed.
      setError(err instanceof TransactionConflictError
        ? t("One of these sources was changed by someone else just now, so nothing was saved. Try again.")
        : err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      opened
      onClose={() => { if (!saving) onClose(); }}
      closeOnEscape={!saving}
      withCloseButton={!saving}
      title={`${t("Template")} — ${(count === 1 ? t("1 source") : t("{count} sources")).replace("{count}", count.toLocaleString())}`}
      size="md"
    >
      <Stack gap="md">
        <Text size="sm">
          {t("The citations of every selected source are written with this template, unless a citation chose its own. It replaces any template these sources chose before.")}
        </Text>
        <Select
          label={t("Template")}
          placeholder={t("Choose a template")}
          data={data}
          value={chosen}
          onChange={setChosen}
          allowDeselect={false}
          disabled={saving}
          comboboxProps={{ withinPortal: true }}
        />
        {chosen === NONE && (
          <Text size="xs" c="dimmed">
            {t("They then use the template set for their kind of source in Preferences, else the tree's default.")}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          {t("All of them are saved as one change, so Undo, or the History of any of these sources, puts every template back.")}
        </Text>
        {error && (
          <Alert color="red" title={t("Could not change the templates")}>
            {error}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button disabled={chosen === null} loading={saving} onClick={() => chosen !== null && void apply(chosen)}>
            {t("Apply")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
