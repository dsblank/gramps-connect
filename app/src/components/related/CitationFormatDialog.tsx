// The Formatted citation section's Format dialog: every format the tree
// offers, each with this record already written out in it, so choosing
// is seeing. Nothing changes until Apply, which sets (or, for the
// default, removes) one "Citation template" attribute.
import { useEffect, useState } from "react";
import { Anchor, Button, Group, Loader, Modal, SegmentedControl, Stack, Text, UnstyledButton } from "@mantine/core";
import { hasPermissions } from "../../auth/auth";
import { openPreferences } from "../../store/preferencesOpener";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import {
  CITATION_FORMATTERS,
  chooseCitationFormat,
  type CitationFormatChoice,
  type DisplaySettings,
} from "../../store/displaySettings";
import {
  AS_PASTED,
  citationFormatterLabel,
  citationFormatterName,
  fetchRepositoryName,
  formattedCitationLines,
  type SourceFields,
} from "../../store/citationFormat";
import { renderTemplateFor, type TemplateRun } from "../../store/citationTemplate";
import { treeTemplateFor } from "../../store/citationAsPasted";
import { SITE_TEMPLATES } from "../../store/citationPaste";
import { loadTemplateRecords, templateLines } from "../../store/templateLocal";
import type { Records } from "../../store/board/records";
import { CITATION_VIEW, SOURCE_VIEW } from "../../store/views";
import { CitationLinesView, plainLines } from "./CitationLines";
import { t } from "../../i18n/i18n";

export type FormatScope = "source" | "citation";

interface RawSource extends SourceFields {
  handle?: string;
  reporef_list?: { ref: string; call_number?: string }[];
}

interface Option {
  /** What Apply stores: a format's name, AS_PASTED, or "" for the default. */
  value: string;
  label: string;
  /** Null for "As pasted", which shows the citation's own text. */
  choice: CitationFormatChoice | null;
  /** A built-in website format the tree doesn't have yet: Apply adds it. */
  website?: boolean;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function CitationFormatDialog({
  settings,
  isCitation,
  source,
  citationHandle,
  citationFields,
  sourceAsks,
  citationAsks,
  pastedText = "",
  onCancel,
  onApply,
}: {
  settings: DisplaySettings;
  isCitation: boolean;
  source: RawSource;
  citationHandle?: string;
  citationFields: { page?: string; date?: GrampsDate; confidence?: number } | null;
  sourceAsks: string;
  citationAsks: string;
  /** The citation's pasted text, shown by "As pasted". */
  pastedText?: string;
  onCancel: () => void;
  onApply: (scope: FormatScope, name: string) => Promise<void>;
}) {
  const [scope, setScope] = useState<FormatScope>(isCitation && citationAsks ? "citation" : "source");
  const asked = scope === "citation" ? citationAsks : sourceAsks;
  const [selected, setSelected] = useState<string>(asked);
  const [applying, setApplying] = useState(false);
  useEffect(() => setSelected(scope === "citation" ? citationAsks : sourceAsks), [scope, citationAsks, sourceAsks]);

  // Every way the record can be written, whichever option leads to it.
  const named: Option[] = [
    ...CITATION_FORMATTERS.map((f) => ({
      value: citationFormatterLabel(f),
      label: citationFormatterLabel(f),
      choice: { formatter: f, template: null } as CitationFormatChoice,
    })),
    ...settings.citation.templates.map((tpl) => ({
      value: tpl.name,
      label: tpl.name,
      choice: { formatter: null, template: tpl } as CitationFormatChoice,
    })),
  ];
  // The built-in website formats (Find a Grave, ...) the tree doesn't have
  // yet, for those who may add formats: choosing one adds it to the tree.
  const websites: Option[] = hasPermissions("EditTree")
    ? SITE_TEMPLATES.filter((st) => !settings.citation.templates.some((tpl) => same(tpl.name, st.name))).map((st) => ({
        value: st.name,
        label: st.name,
        choice: { formatter: null, template: { id: `site:${st.name}`, name: st.name, source: st.source, citation: st.citation } } as CitationFormatChoice,
        website: true,
      }))
    : [];
  const templates = [...settings.citation.templates, ...websites.map((w) => w.choice!.template!)];
  const fallback: Option =
    scope === "citation"
      ? { value: "", label: t("Same as its source"), choice: chooseCitationFormat(settings, sourceAsks).choice }
      : {
          value: "",
          label: `${t("The tree's format")} (${citationFormatterName(settings.citation)})`,
          choice: chooseCitationFormat(settings, "").choice,
        };
  // "As pasted" is one citation's own text, so only for "Only this citation".
  const asPasted: Option = { value: AS_PASTED, label: t("As pasted"), choice: null };
  const options = scope === "citation" ? [fallback, ...named, asPasted, ...websites] : [fallback, ...named, ...websites];

  // Enhanced needs the first repository's name.
  const [repoName, setRepoName] = useState<string | null | undefined>(undefined);
  const repoRef = source.reporef_list?.[0];
  useEffect(() => {
    if (!repoRef?.ref) {
      setRepoName(null);
      return;
    }
    const controller = new AbortController();
    fetchRepositoryName(repoRef.ref, controller.signal)
      .then((name) => setRepoName(name ?? null))
      .catch(() => setRepoName(null));
    return () => controller.abort();
  }, [repoRef?.ref]);

  // The records the templates read, loaded once, so each template is
  // written here at once (templateLocal.ts); {} when they can't be loaded.
  const [local, setLocal] = useState<Records | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadTemplateRecords(isCitation && citationHandle ? [citationHandle] : [], source.handle ? [source.handle] : [])
      .catch(() => ({}) as Records)
      .then((r) => !cancelled && setLocal(r));
    return () => {
      cancelled = true;
    };
  }, [source.handle, citationHandle, isCitation]);

  // Each template written for this record: its source line against the
  // source, its citation line against the citation. In memory where it
  // can be; the server writes the rest (a GOQL function, a record not loaded).
  const [rendered, setRendered] = useState<Map<string, TemplateRun[][] | { error: string }>>(new Map());
  useEffect(() => {
    if (!local) return;
    const controller = new AbortController();
    for (const tpl of templates) {
      const here = templateLines(tpl, { source: source.handle, citation: isCitation ? citationHandle : null }, (h) => local[h]);
      if (here) {
        setRendered((r) => new Map(r).set(tpl.id, here));
        continue;
      }
      Promise.all([
        tpl.source.trim() && source.handle
          ? renderTemplateFor(SOURCE_VIEW.endpoint, tpl.source, [source.handle], controller.signal).then((m) => m.get(source.handle!) ?? [])
          : Promise.resolve([] as TemplateRun[]),
        isCitation && citationHandle && tpl.citation.trim()
          ? renderTemplateFor(CITATION_VIEW.endpoint, tpl.citation, [citationHandle], controller.signal).then((m) => m.get(citationHandle) ?? [])
          : Promise.resolve([] as TemplateRun[]),
      ])
        .then((lines) => setRendered((r) => new Map(r).set(tpl.id, lines.filter((l) => l.length))))
        .catch((e) => {
          if (!controller.signal.aborted) {
            setRendered((r) => new Map(r).set(tpl.id, { error: e instanceof Error ? e.message : String(e) }));
          }
        });
    }
    return () => controller.abort();
    // `templates` is settings.citation.templates plus the fixed website ones.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.citation.templates, source.handle, citationHandle, isCitation, local]);

  function linesFor(choice: CitationFormatChoice | null): TemplateRun[][] | { error: string } | null {
    if (!choice) return pastedText ? plainLines([pastedText]) : [];
    if (choice.template) return rendered.get(choice.template.id) ?? null;
    if (choice.formatter === "enhanced" && repoName === undefined) return null;
    const repository = repoRef && repoName != null ? { name: repoName, callNumber: repoRef.call_number } : null;
    return plainLines(formattedCitationLines(choice.formatter, citationFields, source, repository));
  }

  const changed = !same(selected, asked) || (selected === "") !== (asked === "");

  return (
    <Modal opened onClose={onCancel} title={t("Format")} size="lg">
      <Stack gap="sm">
        {isCitation && (
          <SegmentedControl
            value={scope}
            onChange={(value) => setScope(value as FormatScope)}
            data={[
              { value: "source", label: t("All citations of this source") },
              { value: "citation", label: t("Only this citation") },
            ]}
          />
        )}
        <Text size="xs" c="dimmed">
          {t("How the citation is written: from its fields in a format, or as pasted. Each one is shown with this record written out in it: pick one, then Apply.")}
        </Text>
        <Stack gap={6}>
          {options.map((option, i) => {
            const active = option.value === "" ? selected === "" : selected !== "" && same(selected, option.value);
            const lines = linesFor(option.choice);
            const unavailable = option.choice === null && !pastedText;
            const card = (
              <UnstyledButton
                key={option.value || "default"}
                disabled={unavailable}
                onClick={() => setSelected(option.value)}
                aria-pressed={active}
                p="xs"
                style={{
                  borderRadius: "var(--mantine-radius-sm)",
                  border: `1px solid ${active ? "var(--mantine-primary-color-filled)" : "var(--mantine-color-default-border)"}`,
                  background: active ? "var(--mantine-primary-color-light)" : undefined,
                }}
              >
                <Text size="sm" fw={600} mb={4}>
                  {active ? "✓ " : ""}
                  {option.label}
                </Text>
                {lines === null ? (
                  <Loader size="xs" />
                ) : "error" in lines ? (
                  <Text size="xs" c="red">{lines.error}</Text>
                ) : lines.length ? (
                  <CitationLinesView lines={lines} />
                ) : unavailable ? (
                  <Text size="xs" c="dimmed">{t("This citation has no pasted text. Add it with Paste its text.")}</Text>
                ) : (
                  <Text size="xs" c="dimmed">{t("Nothing to show for this record")}</Text>
                )}
              </UnstyledButton>
            );
            // A heading before the first website format.
            return option.website && !options[i - 1]?.website ? (
              <Stack key="websites" gap={6}>
                <Text size="xs" fw={600} c="dimmed" mt={4}>
                  {t("Websites: added to this tree's formats when you apply one")}
                </Text>
                {card}
              </Stack>
            ) : (
              card
            );
          })}
        </Stack>
        <Text size="xs" c="dimmed">
          {hasPermissions("EditTree") ? (
            <>
              {t("Need another format?")}{" "}
              <Anchor
                component="button"
                type="button"
                size="xs"
                onClick={() => {
                  onCancel();
                  openPreferences({ tab: "tree", section: "citations" });
                }}
              >
                {t("Make one in Preferences")}
              </Anchor>
            </>
          ) : (
            t("A tree owner can add more formats in Preferences.")
          )}
        </Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel} disabled={applying}>
            {t("Cancel")}
          </Button>
          <Button
            loading={applying}
            disabled={!changed}
            onClick={async () => {
              setApplying(true);
              try {
                // A website format becomes one of the tree's first.
                const site = websites.find((w) => same(w.value, selected));
                if (site) await treeTemplateFor(site.choice!.template!);
                await onApply(scope, selected);
              } finally {
                setApplying(false);
              }
            }}
          >
            {t("Apply")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
