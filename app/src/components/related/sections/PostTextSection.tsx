import { Anchor, Box, Group, Text } from "@mantine/core";
import { formatChange, formatChangeTitle } from "../../../store/views";
import type { StyledText } from "../../../store/styledText";
import { ArticleText } from "../../ArticleText";
import { isMarkdownArticle } from "../../../store/articleMarkdown";
import { useSection } from "../useSection";
import { SectionShell } from "./shared";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

interface PostNote {
  handle?: string;
  gramps_id?: string;
  type?: string;
  change?: number;
  text?: StyledText;
}

/** A Blog or Report post's body, written out in the details pane the way
 * the Notes list shows a note (its Gramps ID, type, last change and full
 * text), so a post's pane isn't just the Source with its Note as one more
 * row further down. The body is the Source's first attached Note, the one
 * the post's View, Edit and PDF read too. */
export function PostTextSection({ view, detail, onNavigate }: SectionProps) {
  const section = useSection(view.key, "postText");
  const notes = (detail.extended?.notes as PostNote[] | undefined) ?? [];
  const note = notes[0];
  const handle = (detail.note_list as string[] | undefined)?.[0] ?? note?.handle;
  if (!note?.text?.string || !handle) return null;
  return (
    <SectionShell label={t("Text")} {...section.shell(true)}>
      <Group gap="xs" c="dimmed" mb={4}>
        <Anchor component="button" type="button" size="sm" onClick={() => onNavigate("note", handle)}>
          {[note.gramps_id ? `[${note.gramps_id}]` : "", t("Note")].filter(Boolean).join(" ")}
        </Anchor>
        {note.type && <Text size="sm">{t(note.type)}</Text>}
        {typeof note.change === "number" && (
          <Text size="sm" title={formatChangeTitle(note.change)}>{formatChange(note.change)}</Text>
        )}
      </Group>
      <Box>
        <ArticleText text={note.text} markdown={isMarkdownArticle(detail)} onNavigate={onNavigate} />
      </Box>
    </SectionShell>
  );
}
