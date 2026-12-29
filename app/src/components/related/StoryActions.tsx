import { useState } from "react";
import { Alert, Group } from "@mantine/core";
import type { ObjectDetail } from "../../store/objectDetail";
import type { StorySpec } from "../../store/storyBuilder";
import { recordLinkedJson, type StyledText } from "../../store/styledText";
import { StoryView } from "../StoryView";
import { StoryDownloadDialog } from "./StoryDownloadDialog";
import { ViewButton } from "./ViewButton";
import { t } from "../../i18n/i18n";

/** Parses a story note's text.string back into the StorySpec StoryView
 * expects -- the inverse of storyApi.ts's storyNoteText(), which
 * JSON.stringifies the spec into that same field. Returns null (rather
 * than throwing) for a hand-edited note that's no longer valid JSON, or
 * missing the couple of fields that make it recognizably a StorySpec, so
 * the Present button can disable itself instead of crashing the panel. */
function parseSpec(detail: ObjectDetail): StorySpec | null {
  return parseStorySpec(detail.text as StyledText | undefined);
}

export function parseStorySpec(styled: StyledText | undefined): StorySpec | null {
  // Through its links, so a merged event or photo is the one kept.
  const text = recordLinkedJson(styled);
  try {
    const spec = JSON.parse(text);
    if (spec && typeof spec.title === "string" && Array.isArray(spec.points)) return spec as StorySpec;
  } catch {
    // falls through to the null return below
  }
  return null;
}

/** RelatedPanel's "ways of viewing this record" row for a story, under
 * its title -- the same row, and the same ViewButton style, as a Media
 * row's View/Download (MediaViewButton.tsx) and a blog post's
 * View/Download (BlogActions.tsx). A "Present" trigger for the
 * fullscreen StoryView and a "Download", since Edit (the JSON
 * dialog) and Delete are already generic across every editable type once
 * "story" is a DraftType (see draftStack.ts) -- this component only needs
 * to own what's story-specific: parsing the spec back out, and the
 * presentation's and the download dialog's open/closed state. */
export function StoryActions({ detail }: { detail: ObjectDetail }) {
  const [opened, setOpened] = useState(false);
  const [downloadOpened, setDownloadOpened] = useState(false);
  const spec = parseSpec(detail);

  return (
    <>
      <Group gap="xs">
        <ViewButton label={t("Present")} onClick={() => setOpened(true)} disabled={!spec} />
        <ViewButton label={t("Download")} onClick={() => setDownloadOpened(true)} disabled={!spec} />
      </Group>
      {!spec && (
        <Alert color="red" py={4}>
          {t("This story's JSON couldn't be parsed -- edit it to fix before presenting.")}
        </Alert>
      )}
      <StoryView spec={spec} opened={opened} onClose={() => setOpened(false)} />
      {spec && (
        <StoryDownloadDialog opened={downloadOpened} onClose={() => setDownloadOpened(false)} detail={detail} spec={spec} />
      )}
    </>
  );
}
