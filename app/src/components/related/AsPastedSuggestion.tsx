// Under a citation shown "As pasted": "Find a Grave writes this citation
// exactly as pasted", when one of the tree's formats (or, for someone who
// may change the tree's formats, a built-in one) writes the same text
// from the citation's fields. Using it formats the citation, and its
// source's other citations, without changing how this one reads; the
// pasted text stays on it.
import { useEffect, useMemo, useState } from "react";
import { Anchor, Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { hasPermissions } from "../../auth/auth";
import { formatsWritingAsPasted, treeTemplateFor, useFormatForSource } from "../../store/citationAsPasted";
import { SITE_TEMPLATES, type NamedTemplate } from "../../store/citationPaste";
import { STARTER_TEMPLATES } from "../../store/citationTemplateSyntax";
import type { DisplaySettings } from "../../store/displaySettings";
import { showUndoNotice } from "../undoNotice";
import { t } from "../../i18n/i18n";

interface Found {
  template: NamedTemplate;
  /** Not one of the tree's formats yet: using it adds it. */
  builtIn: boolean;
}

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
  const canAddFormats = hasPermissions("EditTree");
  const builtIns = useMemo(() => {
    const taken = new Set(settings.citation.templates.map((tpl) => tpl.name.trim().toLowerCase()));
    const all = [...SITE_TEMPLATES, ...STARTER_TEMPLATES].map((s) => ({ name: s.name, source: s.source, citation: s.citation }));
    return all.filter((tpl, i) => !taken.has(tpl.name.toLowerCase()) && all.findIndex((o) => o.name === tpl.name) === i);
  }, [settings.citation.templates]);
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setFound(null);
    let cancelled = false;
    (async () => {
      const tree = await formatsWritingAsPasted(settings.citation.templates, pasted, citationHandle, sourceHandle);
      if (tree[0]) return !cancelled && setFound({ template: tree[0], builtIn: false });
      if (!canAddFormats) return;
      const other = await formatsWritingAsPasted(builtIns, pasted, citationHandle, sourceHandle);
      if (other[0] && !cancelled) setFound({ template: other[0], builtIn: true });
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [settings.citation.templates, builtIns, canAddFormats, pasted, citationHandle, sourceHandle, version]);

  if (!found) return null;
  const name = found.template.name;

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
      const tpl = await treeTemplateFor(found.template);
      const message = t('Use "{name}" for the citations of {source}').replace("{name}", tpl.name).replace("{source}", sourceTitle);
      const transaction = await useFormatForSource(citationHandle, sourceHandle, tpl.name, message);
      onChanged();
      showUndoNotice({
        message: t("{source}'s citations now use {name}.").replace("{source}", sourceTitle).replace("{name}", tpl.name),
        transaction,
        undoMessage: `${t("Undo")}: ${message}`,
        undoneMessage: t("Undone."),
        conflictMessage: t("Couldn't undo: this citation or its source was changed since."),
        onUndone: onChanged,
      });
    });

  const forCitation = () =>
    run(async () => {
      const tpl = await treeTemplateFor(found.template);
      await onUseForCitation(tpl.name);
    });

  return (
    <Group gap="xs" wrap="wrap">
      <Text size="xs">
        <b>{name}</b>{" "}
        {found.builtIn
          ? t("(a format this tree doesn't have yet) writes this citation exactly as pasted.")
          : t("writes this citation exactly as pasted.")}
      </Text>
      <Button size="compact-xs" variant="light" loading={busy} onClick={forSource}>
        {(found.builtIn ? t("Add it and use it for all citations of {source}") : t("Use it for all citations of {source}")).replace(
          "{source}",
          sourceTitle,
        )}
      </Button>
      <Anchor component="button" type="button" size="xs" disabled={busy} onClick={forCitation}>
        {t("only this citation")}
      </Anchor>
    </Group>
  );
}
