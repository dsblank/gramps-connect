// The Formatted citation section's Format dialog: every format the tree
// offers, each with this record already written out in it, so choosing
// is seeing. Nothing changes until Apply, which sets (or, for the
// default, removes) one "Citation template" attribute, or, for every
// source from the repository, the tree's setting for it.
import { useEffect, useState } from "react";
import { Anchor, Button, Group, Loader, Modal, SegmentedControl, Stack, Text, UnstyledButton } from "@mantine/core";
import { hasPermissions } from "../../auth/auth";
import { openPreferences } from "../../store/preferencesOpener";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import {
  BUILTIN_NAMES,
  CITATION_FORMATTERS,
  allCitationTemplates,
  builtinTemplatesFor,
  chooseCitationFormat,
  repositoryChoice,
  type CitationFormatChoice,
  type DisplaySettings,
} from "../../store/displaySettings";
import {
  AS_PASTED,
  citationFormatterLabel,
  citationFormatterName,
  fetchRepositoryName,
  formattedCitationLines,
  sourceKind,
  type SourceFields,
} from "../../store/citationFormat";
import { renderTemplateFor, type TemplateRun } from "../../store/citationTemplate";
import { loadTemplateRecords, templateLines } from "../../store/templateLocal";
import type { Records } from "../../store/board/records";
import { CITATION_VIEW, SOURCE_VIEW } from "../../store/views";
import { CitationLinesView, plainLines } from "./CitationLines";
import { t, tx } from "../../i18n/i18n";

export type FormatScope = "repository" | "source" | "citation";

interface RawSource extends SourceFields {
  handle?: string;
  reporef_list?: { ref: string; call_number?: string; media_type?: unknown }[];
}

interface Option {
  /** What Apply stores: a format's name, AS_PASTED, or "" for the default. */
  value: string;
  label: string;
  /** Null for "As pasted", which shows the citation's own text. */
  choice: CitationFormatChoice | null;
  /** The heading it's listed under, for a built-in template. */
  group?: string;
}

/** A format's name as its card has it. */
const choiceName = (choice: CitationFormatChoice) => choice.template?.name ?? citationFormatterLabel(choice.formatter ?? "legacy");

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
  // The first repository, the one a formatted citation names. Its template
  // is one of the tree's settings, so only an Owner or Admin can set it.
  const repoRef = source.reporef_list?.[0];
  const canSetRepository = !!repoRef?.ref && hasPermissions("EditTree");
  const repositorySet = repoRef?.ref ? repositoryChoice(settings, repoRef.ref) : null;
  const repositoryAsks = repositorySet ? repositorySet.template?.name ?? BUILTIN_NAMES[repositorySet.formatter ?? "legacy"] : "";
  const asked = scope === "citation" ? citationAsks : scope === "source" ? sourceAsks : repositoryAsks;
  const [selected, setSelected] = useState<string>(asked);
  const [applying, setApplying] = useState(false);
  useEffect(() => setSelected(asked), [scope, asked]);

  // Every way the record can be written, whichever option leads to it.
  const named: Option[] = [
    ...CITATION_FORMATTERS.map((f) => ({
      value: BUILTIN_NAMES[f],
      label: citationFormatterLabel(f),
      choice: { formatter: f, template: null } as CitationFormatChoice,
    })),
    ...settings.citation.templates.map((tpl) => ({
      value: tpl.name,
      label: tpl.name,
      choice: { formatter: null, template: tpl } as CitationFormatChoice,
    })),
  ];
  // The ones that come with the app (Find a Grave, Book, ...), by name.
  const builtins: Option[] = builtinTemplatesFor(settings).map((b) => ({
    value: b.name,
    label: b.group === "general" ? t(b.name) : b.name,
    choice: { formatter: null, template: b } as CitationFormatChoice,
    group: b.group === "website" ? t("Websites") : t("General"),
  }));
  const templates = allCitationTemplates(settings);
  // Enhanced needs the first repository's name, and so do the labels.
  const [repoName, setRepoName] = useState<string | null | undefined>(undefined);
  const repoLabel = repoName || tx("from", "this repository");
  // A source that chooses nothing uses the template set for its first
  // repository, else for its Media type there, else the tree's. A
  // repository that's given none leaves it to the last two.
  const kind = sourceKind(source);
  const sourceDefault = chooseCitationFormat(settings, "", scope === "repository" ? { ...kind, repository: "" } : kind);
  const sourceDefaultName = choiceName(sourceDefault.choice);
  const fallback: Option =
    scope === "citation"
      ? { value: "", label: t("Same as its source"), choice: chooseCitationFormat(settings, sourceAsks, kind).choice }
      : {
          value: "",
          label: sourceDefault.byRepository
            ? `${t("The template for sources from {repository}").replace("{repository}", repoLabel)} (${sourceDefaultName})`
            : sourceDefault.byMediaType
            ? `${t("The template for {type} sources").replace("{type}", t(sourceDefault.byMediaType))} (${sourceDefaultName})`
            : `${t("The tree's template")} (${citationFormatterName(settings.citation)})`,
          choice: sourceDefault.choice,
        };
  // "As pasted" is one citation's own text, so only for "Only this citation".
  const asPasted: Option = { value: AS_PASTED, label: t("As pasted"), choice: null };
  const options = scope === "citation" ? [fallback, ...named, asPasted, ...builtins] : [fallback, ...named, ...builtins];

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
    // `templates` is settings.citation.templates plus the fixed built-ins.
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

  const scopes: { value: FormatScope; label: string }[] = [
    ...(canSetRepository ? [{ value: "repository" as const, label: t("All citations from {repository}").replace("{repository}", repoLabel) }] : []),
    { value: "source", label: t("All citations of this source") },
    ...(isCitation ? [{ value: "citation" as const, label: t("Only this citation") }] : []),
  ];

  return (
    <Modal opened onClose={onCancel} title={t("Template")} size="lg">
      <Stack gap="sm">
        {scopes.length > 1 && (
          <SegmentedControl
            fullWidth
            value={scope}
            onChange={(value) => setScope(value as FormatScope)}
            // Under each other when one holds a repository's name, which can be long.
            orientation={canSetRepository ? "vertical" : "horizontal"}
            data={scopes}
          />
        )}
        {scope === "repository" && (
          <Text size="xs">
            {t("For every source from {repository}, sources added later included, unless the source or the citation chose its own template.").replace("{repository}", repoLabel)}
            {citationAsks
              ? ` ${t("This citation has its own, so it stays as it is.")}`
              : sourceAsks
                ? ` ${t("This source has its own, so it stays as it is.")}`
                : ""}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          {t("How the citation is written: from its fields with a template, or as pasted. Each one is shown with this record written out in it: pick one, then Apply.")}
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
            // A heading before the first of each group of built-ins.
            return option.group && options[i - 1]?.group !== option.group ? (
              <Stack key={`group:${option.group}`} gap={6}>
                <Text size="xs" fw={600} c="dimmed" mt={4}>
                  {option.group}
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
              {t("Need another template?")}{" "}
              <Anchor
                component="button"
                type="button"
                size="xs"
                onClick={() => {
                  onCancel();
                  openPreferences({ tab: "citations" });
                }}
              >
                {t("Make one in Preferences")}
              </Anchor>
            </>
          ) : (
            t("A tree owner can add more templates in Preferences.")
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
