// Under a citation shown "As pasted": "Find a Grave writes this citation
// exactly as pasted", when one of the formats (the tree's own first, then
// the built-in ones) writes the same text from the citation's fields. Using it formats the citation, and its
// source's other citations, without changing how this one reads; the
// pasted text stays on it.
import { useEffect, useState } from "react";
import { Anchor, Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { formatsWritingAsPasted, useFormatForSource } from "../../store/citationAsPasted";
import { allCitationTemplates, type DisplaySettings, type TreeCitationTemplate } from "../../store/displaySettings";
import { showUndoNotice } from "../undoNotice";
import { t } from "../../i18n/i18n";
import { tNodes } from "../../i18n/tNodes";

export function AsPastedSuggestion({
  settings, pasted, citationHandle, sourceHandle, sourceTitle, version, onUseForCitation, onChanged,
}: {
  settings: DisplaySettings;
  pasted: string;
  citationHandle: string;
  sourceHandle: string;
  sourceTitle: string;
  /** Changes whenever the citation or its source does, to look again. */
  version: string;
  /** Sets this one citation's own format (the panel's usual way). */
  onUseForCitation: (name: string) => Promise<void>;
  onChanged: () => void;
}) {
  const [found, setFound] = useState<TreeCitationTemplate | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFound(null);
    let cancelled = false;
    (async () => {
      const all = await formatsWritingAsPasted(allCitationTemplates(settings), pasted, citationHandle, sourceHandle);
      if (all[0] && !cancelled) setFound(all[0]);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [settings, pasted, citationHandle, sourceHandle, version]);

  if (!found) return null;
  const name = found.name;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      notifications.show({ color: "red", message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  const forSource = () =>
    run(async () => {
      const message = t('Use "{name}" for the citations of {source}').replace("{name}", name).replace("{source}", sourceTitle);
      const transaction = await useFormatForSource(citationHandle, sourceHandle, name, message);
      onChanged();
      showUndoNotice({
        message: t("{source}'s citations now use {name}.").replace("{source}", sourceTitle).replace("{name}", name),
        transaction,
        undoMessage: `${t("Undo")}: ${message}`,
        undoneMessage: t("Undone."),
        conflictMessage: t("Couldn't undo: this citation or its source was changed since."),
        onUndone: onChanged,
      });
    });

  const forCitation = () => run(() => onUseForCitation(name));

  return (
    <Group gap="xs" wrap="wrap">
      <Text size="xs">
        {tNodes("{name} writes this citation exactly as pasted.", { name: <b>{name}</b> })}
      </Text>
      <Button size="compact-xs" variant="light" loading={busy} onClick={forSource}>
        {t("Use it for all citations of {source}").replace("{source}", sourceTitle)}
      </Button>
      <Anchor component="button" type="button" size="xs" disabled={busy} onClick={forCitation}>
        {t("only this citation")}
      </Anchor>
    </Group>
  );
}
