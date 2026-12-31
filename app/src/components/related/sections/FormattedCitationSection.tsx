import { useEffect, useState } from "react";
import { Button, Group, Loader, Text, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { getToken, hasPermissions } from "../../../auth/auth";
import { chooseCitationFormat, saveRepositoryFormat, useDisplaySettings } from "../../../store/displaySettings";
import { useCitationTemplateLines } from "../useCitationTemplateLines";
import { useDisplayFormatVersion } from "../../../store/placeIndex";
import { zipRefs } from "../../../store/objectDetail";
import { fetchPlainObject, updateObject } from "../../../store/objectsApi";
import { SOURCE_VIEW, type ViewConfig } from "../../../store/views";
import {
  CITATION_TEMPLATE_ATTRIBUTE,
  attributeText,
  citationFormatRequest,
  citationFormatterLabel,
  citationFormatterName,
  citationTemplateValue,
  fetchRepositoryName,
  formattedCitationLines,
  pastedCitationText,
  sourceKind,
  withAttributeText,
  type RepositoryFields,
  type SourceFields,
} from "../../../store/citationFormat";
import { useSection } from "../useSection";
import { SectionShell } from "./shared";
import { CitationLinesView, CopyCitationButton, plainLines } from "../CitationLines";
import { CitationFormatDialog, type FormatScope } from "../CitationFormatDialog";
import { CitationPasteDialog } from "../CitationPasteDialog";
import { reopenCitation, saveReopened, type Reopened } from "../../../store/citationReopen";
import { showUndoNotice } from "../../undoNotice";
import { AsPastedSuggestion } from "../AsPastedSuggestion";
import { InfoButton } from "../../InfoButton";
import { DocumentationDialog } from "../../DocumentationDialog";
import type { SectionProps } from "../types";
import { t, tx } from "../../../i18n/i18n";

interface RawSource extends SourceFields {
  handle?: string;
  change?: unknown;
  attribute_list?: unknown;
  reporef_list?: { ref: string; call_number?: string; media_type?: unknown }[];
}

/** One attribute set (or removed, for "") on a record: one GET and one
 * PUT, so one change in its History. */
async function setRecordAttribute(view: ViewConfig, handle: string, type: string, value: string): Promise<void> {
  const token = await getToken();
  const obj = await fetchPlainObject(token, view, handle);
  obj.attribute_list = withAttributeText(obj.attribute_list, type, value);
  await updateObject(token, view, handle, obj);
}

/** The record written out as a citation. Which format, first match wins:
 * 1. "As pasted": a Citation's own pasted text (its "Citation text"
 *    attribute), when it asks for that or has no format of its own
 *    (citationFormatRequest in store/citationFormat.ts);
 * 2. the format its "Citation template" attribute names, else its
 *    Source's (a tree template's name, or Legacy/Enhanced);
 * 3. the format the tree sets for its Source's first repository;
 * 4. the one it sets for its Source's kind: the Media type it has at that
 *    repository (Preferences > Citations);
 * 5. the tree's Citation formatter (Preferences > Citations).
 * A built-in is written from the detail already loaded
 * (store/citationFormat.ts); a template is rendered by the server
 * (store/citationTemplate.ts), so it fills in after the rest of the panel.
 * On a Citation: the source line, then the page/date/confidence line, as
 * Gramps' report endnotes print them; on a Source, just the source line.
 * Editors paste text and pick the format here; Copy copies what's shown. */
export function FormattedCitationSection({ type, view, detail, onRefetch }: SectionProps) {
  const section = useSection(view.key, "formatted");
  const settings = useDisplaySettings();
  useDisplayFormatVersion(); // dates follow the tree's date format
  // The pasted text, split into parts again, while its dialog is open.
  const [reopened, setReopened] = useState<Reopened | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);

  const source: RawSource | undefined =
    type === "citation" ? (detail.extended?.source as RawSource | undefined) : (detail as RawSource);
  // The pasted text, whether or not it's what's shown.
  const pastedText = type === "citation" ? pastedCitationText(detail.attribute_list) : "";
  const asked =
    type === "citation"
      ? citationFormatRequest(detail.attribute_list, source?.attribute_list)
      : { pasted: "", requested: attributeText(source?.attribute_list, CITATION_TEMPLATE_ATTRIBUTE), citationAsks: "", sourceAsks: attributeText(source?.attribute_list, CITATION_TEMPLATE_ATTRIBUTE) };
  const { pasted, requested, citationAsks, sourceAsks } = asked;
  const { choice, unknown, byMediaType, byRepository } = chooseCitationFormat(settings, requested, sourceKind(source));
  const template = choice.template;
  const formatter = choice.formatter ?? "legacy";

  // Enhanced names the source's first repository, and so does the grey line
  // when that repository chose the format. A Source's own detail
  // already carries it (extended.repositories); a Citation's only reaches
  // as far as its source, so fetch that one repository.
  const firstRef = source?.handle ? source.reporef_list?.[0] : undefined;
  const extendedRepo =
    type === "source" ? (zipRefs(detail.reporef_list, detail.extended?.repositories)[0]?.target as { name?: string } | undefined) : undefined;
  const [fetchedRepo, setFetchedRepo] = useState<{ handle: string; name: string } | null>(null);
  const fetchHandle = (byRepository || (!template && formatter === "enhanced")) && type === "citation" && !pasted ? firstRef?.ref : undefined;
  useEffect(() => {
    if (!fetchHandle || fetchedRepo?.handle === fetchHandle) return;
    const controller = new AbortController();
    fetchRepositoryName(fetchHandle, controller.signal)
      .then((name) => name !== undefined && setFetchedRepo({ handle: fetchHandle, name }))
      .catch(() => {});
    return () => controller.abort();
  }, [fetchHandle, fetchedRepo]);

  let repository: RepositoryFields | null = null;
  if (firstRef) {
    const name = type === "source" ? extendedRepo?.name : fetchedRepo?.handle === firstRef.ref ? fetchedRepo.name : undefined;
    if (name !== undefined) repository = { name, callNumber: firstRef.call_number };
  }

  const citationFields =
    type === "citation"
      ? {
          page: detail.page as string | undefined,
          date: detail.date as GrampsDate | undefined,
          confidence: detail.confidence as number | undefined,
        }
      : null;
  const templated = useCitationTemplateLines(
    pasted ? null : template,
    source?.handle,
    type === "citation" ? detail.handle : undefined,
    `${detail.change}:${source?.change}`,
  );
  const generated = template
    ? templated.lines ?? []
    : source?.handle
      ? plainLines(formattedCitationLines(formatter, citationFields, source, repository))
      : [];
  const shown = pasted ? plainLines([pasted]) : generated;
  const loading = !pasted && !!template && templated.lines === null && !templated.error;
  const canEdit = hasPermissions("EditObject");
  const canPaste = type === "citation" && canEdit;
  if (shown.length === 0 && !canEdit && !loading && !templated.error) return null;

  async function chooseFormat(target: FormatScope, name: string) {
    try {
      if (target === "repository") {
        if (firstRef) await saveRepositoryFormat(firstRef.ref, name);
      } else if (target === "source") {
        if (!source?.handle) return;
        await setRecordAttribute(SOURCE_VIEW, source.handle, CITATION_TEMPLATE_ATTRIBUTE, name);
      } else {
        await setRecordAttribute(view, detail.handle, CITATION_TEMPLATE_ATTRIBUTE, citationTemplateValue(name, !!pastedText));
      }
      onRefetch?.();
    } catch (e) {
      notifications.show({ color: "red", message: e instanceof Error ? e.message : String(e) });
    }
  }

  // One line saying how the text above came about: as pasted, or which
  // format wrote it, chosen where.
  const chosenName = template?.name ?? citationFormatterLabel(formatter);
  const treeFormat = citationFormatterName(settings.citation);
  const repositoryName = repository?.name || tx("from", "this repository");
  let status: string;
  if (pasted) {
    status = t("As pasted: shown exactly as entered, for this citation only.");
  } else if (unknown && byRepository) {
    status = (citationAsks
      ? t('Set to "{name}" for this citation only, which this tree doesn\'t have, so it\'s written with the {used} template, set for sources from {repository}.')
      : t('Set to "{name}" for this source, which this tree doesn\'t have, so it\'s written with the {used} template, set for sources from {repository}.'))
      .replace("{name}", unknown)
      .replace("{used}", chosenName)
      .replace("{repository}", repositoryName);
  } else if (unknown && byMediaType) {
    status = (citationAsks
      ? t('Set to "{name}" for this citation only, which this tree doesn\'t have, so it\'s written with the {used} template, set for {type} sources.')
      : t('Set to "{name}" for this source, which this tree doesn\'t have, so it\'s written with the {used} template, set for {type} sources.'))
      .replace("{name}", unknown)
      .replace("{used}", chosenName)
      .replace("{type}", t(byMediaType));
  } else if (unknown) {
    status = (citationAsks
      ? t('Set to "{name}" for this citation only, which this tree doesn\'t have, so it\'s written with the tree\'s template ({tree}).')
      : t('Set to "{name}" for this source, which this tree doesn\'t have, so it\'s written with the tree\'s template ({tree}).'))
      .replace("{name}", unknown)
      .replace("{tree}", treeFormat);
  } else if (citationAsks) {
    status = t("Written with the {name} template, set for this citation only.").replace("{name}", chosenName);
  } else if (sourceAsks) {
    status = t("Written with the {name} template, set for this source.").replace("{name}", chosenName);
  } else if (byRepository) {
    status = t("Written with the {name} template, set for sources from {repository}.").replace("{name}", chosenName).replace("{repository}", repositoryName);
  } else if (byMediaType) {
    status = t("Written with the {name} template, set for {type} sources.").replace("{name}", chosenName).replace("{type}", t(byMediaType));
  } else {
    status = t("Written with the tree's template ({name}).").replace("{name}", treeFormat);
  }

  return (
    <SectionShell
      {...section.shell(shown.length > 0 || loading || (!pasted && !!templated.error))}
      label={type === "citation" ? t("Formatted citation") : t("Formatted source")}
      action={
        <Group gap={4}>
          <InfoButton size="xs" label={t("About formatted citations")} onClick={() => setHelpOpen(true)} />
          {shown.length > 0 && <CopyCitationButton lines={shown} />}
          {canPaste && (
            <Tooltip
              multiline
              w={300}
              openDelay={400}
              label={t("The citation's text as a website gives it (or typed), split into its elements. It's kept on the citation, and shown exactly as entered when \"As pasted\" is chosen.")}
            >
              <Button
                size="compact-xs"
                variant="subtle"
                onClick={async () => {
                  try {
                    setReopened(await reopenCitation(detail.handle));
                  } catch (e) {
                    notifications.show({ color: "red", message: e instanceof Error ? e.message : String(e) });
                  }
                }}
              >
                {pastedText ? t("Edit pasted text") : t("Paste its text")}
              </Button>
            </Tooltip>
          )}
          {canEdit && source?.handle && (
            <Tooltip
              multiline
              w={300}
              openDelay={400}
              label={t("Choose how this source's citations, or this one citation, are written: from their fields with a template, or as pasted.")}
            >
              <Button size="compact-xs" variant="subtle" onClick={() => setChoosing(true)}>
                {t("Template")}
              </Button>
            </Tooltip>
          )}
        </Group>
      }
      dialogs={<>
        {choosing && source?.handle && (
          <CitationFormatDialog
            settings={settings}
            isCitation={type === "citation"}
            source={source}
            citationHandle={type === "citation" ? detail.handle : undefined}
            citationFields={citationFields}
            sourceAsks={sourceAsks}
            citationAsks={citationAsks}
            pastedText={pastedText}
            onCancel={() => setChoosing(false)}
            onApply={async (scope, name) => {
              await chooseFormat(scope, name);
              setChoosing(false);
            }}
          />
        )}
        <DocumentationDialog opened={helpOpen} onClose={() => setHelpOpen(false)} initialPage="Citations" />
        {reopened && (
          <CitationPasteDialog
            opened
            title={pastedText ? t("Edit pasted text") : t("Paste its text")}
            initial={reopened}
            onClose={() => setReopened(null)}
            onSave={async (text, parts, existing, repository) => {
              const message = t("Split a pasted citation into elements");
              const transaction = await saveReopened(detail.handle, text, parts, reopened.found, existing, message, repository);
              onRefetch?.();
              showUndoNotice({
                message: t("Saved the citation's elements."),
                transaction,
                undoMessage: `${t("Undo")}: ${message}`,
                undoneMessage: t("Undone."),
                conflictMessage: t("Couldn't undo: this citation was changed since."),
                onUndone: () => onRefetch?.(),
              });
            }}
          />
        )}
      </>}
    >
      {shown.length > 0 && <CitationLinesView lines={shown} />}
      {loading && <Loader size="xs" />}
      {!pasted && templated.error && (
        <Text size="xs" c="red">
          {`${t("This tree's citation template didn't work here:")} ${templated.error}`}
        </Text>
      )}
      {(shown.length > 0 || loading) && (
        <Text size="xs" c="dimmed">
          {status}
        </Text>
      )}
      {pasted && canEdit && source?.handle && (
        <AsPastedSuggestion
          settings={settings}
          pasted={pasted}
          citationHandle={detail.handle}
          sourceHandle={source.handle}
          sourceTitle={source.title || t("this source")}
          version={`${detail.change}:${source.change}`}
          onUseForCitation={(name) => chooseFormat("citation", name)}
          onChanged={() => onRefetch?.()}
        />
      )}
    </SectionShell>
  );
}
