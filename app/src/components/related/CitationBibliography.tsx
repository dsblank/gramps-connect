// A list of citations written out as a numbered bibliography, the way
// Gramps' reports print endnotes: each source once, numbered, with the
// citations of it lettered below (1. Source / a. page, date), in
// citationSort.ts's order: by repository, source, date, page. Drawn for a
// Gramplet's bibliography(...) call (GrampletResultView.tsx). Every
// citation is written exactly as its own panel writes it: as pasted, else
// this citation's format, else its source's, else the tree's.
import { useEffect, useState } from "react";
import { Group, Loader, Stack, Text } from "@mantine/core";
import { useDisplaySettings } from "../../store/displaySettings";
import { useDisplayFormatVersion } from "../../store/placeIndex";
import {
  buildBibliography,
  fetchBibliographyData,
  type Bibliography,
  type BibliographyData,
} from "../../store/citationBibliography";
import type { TemplateRun } from "../../store/citationTemplate";
import { CitationLinesView, CopyCitationButton } from "./CitationLines";
import { ObjectMenu } from "../../pyodidePoc/ObjectCellButton";
import { linesToText } from "../../store/citationTemplateSyntax";
import { t } from "../../i18n/i18n";

/** A source's number or a citation's letter: a link to that record (the
 * same menu a Gramplet table's record cells offer) when `interactive`,
 * plain text otherwise (the editor's preview). The text itself stays
 * plain, so it can be selected and copied. */
function RecordMark({
  text,
  objectType,
  handle,
  label,
  interactive,
  dimmed,
}: {
  text: string;
  objectType: "source" | "citation";
  handle: string;
  label: string;
  interactive: boolean;
  dimmed?: boolean;
}) {
  if (!interactive) {
    return (
      <Text size="sm" c={dimmed ? "dimmed" : undefined} style={{ flexShrink: 0 }}>
        {text}
      </Text>
    );
  }
  return (
    <ObjectMenu objectType={objectType} handle={handle} label={label}>
      <Text
        component="button"
        size="sm"
        aria-label={`${text} ${label}`}
        style={{
          flexShrink: 0,
          cursor: "pointer",
          background: "none",
          border: "none",
          padding: 0,
          color: "var(--mantine-color-anchor)",
        }}
      >
        {text}
      </Text>
    </ObjectMenu>
  );
}

export function CitationBibliography({
  handles,
  title,
  interactive = false,
}: {
  handles: string[];
  title: string | null;
  /** Numbers and letters open their record (not in the editor's preview). */
  interactive?: boolean;
}) {
  const settings = useDisplaySettings();
  useDisplayFormatVersion();
  const [data, setData] = useState<BibliographyData | null>(null);
  const [bibliography, setBibliography] = useState<Bibliography | null>(null);
  const [error, setError] = useState<string | null>(null);
  const handlesKey = handles.join(",");

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    fetchBibliographyData(handles, controller.signal)
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
    // handlesKey stands for handles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handlesKey]);

  useEffect(() => {
    if (!data) return;
    const controller = new AbortController();
    setBibliography(null);
    const cited = handles.map((handle) => ({ objectType: "citation" as const, handle }));
    buildBibliography(settings, cited, data, { order: "sorted", signal: controller.signal })
      .then(setBibliography)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
    // handlesKey stands for handles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, settings, handlesKey]);

  if (error) return <Text size="sm" c="red">{error}</Text>;
  if (!bibliography) return <Loader size="sm" />;
  const blocks = bibliography.blocks;
  if (blocks.length === 0) {
    return <Text size="sm" c="dimmed">{t("No citations to list.")}</Text>;
  }

  const INDENT = "    ";
  const copyLines: TemplateRun[][] = [
    ...(title ? [[{ text: title, bold: true }]] : []),
    ...blocks.flatMap((b) => [
      [{ text: `${b.number} ` }, ...b.head],
      ...b.subs.map((sub) => [{ text: `${INDENT}${sub.letter} ` }, ...sub.line]),
    ]),
  ];

  return (
    <Stack gap="xs">
      <Group justify="space-between" wrap="nowrap">
        {title ? <Text fw={600}>{title}</Text> : <span />}
        <CopyCitationButton lines={copyLines} />
      </Group>
      {blocks.map((b) => (
        <Group key={b.number} gap="xs" wrap="nowrap" align="flex-start">
          <Group w="2.5em" justify="flex-end" style={{ flexShrink: 0 }}>
            <RecordMark
              text={b.number}
              objectType={b.target.objectType}
              handle={b.target.handle}
              label={linesToText([b.head])}
              interactive={interactive}
            />
          </Group>
          <Stack gap={2} style={{ minWidth: 0 }}>
            <CitationLinesView lines={[b.head]} />
            {b.subs.map((sub) => (
              <Group key={sub.letter} gap={6} wrap="nowrap" align="flex-start">
                <RecordMark
                  text={sub.letter}
                  objectType="citation"
                  handle={sub.handle}
                  label={linesToText([sub.line])}
                  interactive={interactive}
                  dimmed
                />
                <CitationLinesView lines={[sub.line]} />
              </Group>
            ))}
          </Stack>
        </Group>
      ))}
    </Stack>
  );
}
