// Rich-text editor for every Gramps note (the Note edit dialog and the new
// blog post dialog). TipTap/ProseMirror underneath, Mantine's
// RichTextEditor for the frame and toolbar; the value in and out is always
// a Gramps StyledText (store/styledText.ts converts), so formatting made
// here reads the same in Gramps desktop and gramps-web.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Button, CloseButton, ColorSwatch, FileButton, Group, Menu, Paper, Popover, Select, SimpleGrid, Stack, Text } from "@mantine/core";
import { RichTextEditor, type RichTextEditorLabels } from "@mantine/tiptap";
import { useEditor, type Editor } from "@tiptap/react";
import "@mantine/tiptap/styles.css";
import { getToken } from "../../auth/auth";
import { parseCoords } from "../../store/visualData";
import { uploadMediaFile } from "../../store/jobsApi";
import { prepareImageUploads } from "../../store/imageResize";
import {
  BIBLIOGRAPHY_MARKER, docToStyledText, recordBlock, recordLink, sameStyledText, styledTextToDoc, type PmNode, type StyledText,
} from "../../store/styledText";
import {
  CITATION_VIEW, EVENT_VIEW, FAMILY_VIEW, MEDIA_VIEW, NOTE_VIEW, PERSON_VIEW, PLACE_VIEW, REPOSITORY_VIEW, SOURCE_VIEW,
  type ViewConfig,
} from "../../store/views";
import type { QueryItem } from "../../store/api";
import { RecordPicker } from "../RecordPicker";
import { pickerResultLabel } from "../RefPickerField";
import { articleTextToDoc, docToArticleText } from "../../store/articleMarkdown";
import { addCaption, addFootnote } from "./articleExtensions";
import { HIGHLIGHT_COLOR, noteExtensions } from "./noteExtensions";
import { t, tx, N_ } from "../../i18n/i18n";
import articleClasses from "../articleText.module.css";
import { TablePanel } from "./TablePanel";
import classes from "./NoteEditor.module.css";

/** Record types a note can link to (gramps' own styledtexteditor.py list). */
const LINK_TARGETS: { value: string; label: string; objectClass: string; view: ViewConfig }[] = [
  { value: "person", label: N_("Person"), objectClass: "Person", view: PERSON_VIEW },
  { value: "family", label: N_("Family"), objectClass: "Family", view: FAMILY_VIEW },
  { value: "event", label: N_("Event"), objectClass: "Event", view: EVENT_VIEW },
  { value: "place", label: N_("Place"), objectClass: "Place", view: PLACE_VIEW },
  { value: "source", label: N_("Source"), objectClass: "Source", view: SOURCE_VIEW },
  { value: "citation", label: N_("Citation"), objectClass: "Citation", view: CITATION_VIEW },
  { value: "repository", label: N_("Repository"), objectClass: "Repository", view: REPOSITORY_VIEW },
  { value: "media", label: N_("Media"), objectClass: "Media", view: MEDIA_VIEW },
  { value: "note", label: N_("Note"), objectClass: "Note", view: NOTE_VIEW },
];

const FONT_COLORS = [
  "#000000", "#5C5F66", "#C92A2A", "#D9480F", "#E67700", "#2B8A3E",
  "#0B7285", "#1864AB", "#5F3DC4", "#A61E4D", "#862E9C", "#868E96",
];

type Panel = null | "record" | "image" | "map" | "card" | "table";

/** What a card can show (articleCards.ts). */
const CARD_TARGETS = LINK_TARGETS.filter((x) => x.value === "person" || x.value === "family");

/** A toolbar button that is a word, not an icon: the toolbar's buttons are
 * square, so a word needs to size itself (and have room either side). */
const WORD_CONTROL: CSSProperties = { width: "auto", padding: "0 10px" };

function Svg({ style, children }: { style?: CSSProperties; children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden>
      {children}
    </svg>
  );
}

const HighlightIcon = ({ style }: { style?: CSSProperties }) => (
  <Svg style={style}><path d="M3 19h4L17.5 8.5a2.83 2.83 0 0 0-4-4L3 15v4" /><path d="M12.5 5.5l4 4" /><path d="M14 19h7" /></Svg>
);
const ColorIcon = ({ style }: { style?: CSSProperties }) => (
  <Svg style={style}><path d="M9 15l3-9 3 9" /><path d="M10 12h4" /><path d="M5 20h14" /></Svg>
);
const RecordLinkIcon = ({ style }: { style?: CSSProperties }) => (
  <Svg style={style}><circle cx="9" cy="7" r="3" /><path d="M3 20v-1a5 5 0 0 1 9-3" /><path d="M14 17h6" /><path d="M17 14l3 3-3 3" /></Svg>
);
const ImageIcon = ({ style }: { style?: CSSProperties }) => (
  <Svg style={style}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></Svg>
);

function labelWithoutId(type: string, item: QueryItem): string {
  return pickerResultLabel(type, item).replace(/^\[[^\]]*\]\s*/, "") || String(item.gramps_id ?? item.handle);
}

function HighlightControl({ editor }: { editor: Editor }) {
  const active = editor.isActive("highlight");
  return (
    <RichTextEditor.Control
      active={active}
      aria-label={t("Highlight")}
      title={t("Highlight")}
      onClick={() => {
        const chain = editor.chain().focus();
        (active ? chain.unsetMark("highlight") : chain.setMark("highlight", { value: HIGHLIGHT_COLOR })).run();
      }}
    >
      <HighlightIcon />
    </RichTextEditor.Control>
  );
}

function FontColorControl({ editor }: { editor: Editor }) {
  const [opened, setOpened] = useState(false);
  const active = editor.isActive("fontcolor");
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom" withinPortal={false} shadow="md">
      <Popover.Target>
        <RichTextEditor.Control
          active={active}
          aria-label={t("Text color")}
          title={t("Text color")}
          onClick={() => setOpened((o) => !o)}
        >
          <ColorIcon />
        </RichTextEditor.Control>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <SimpleGrid cols={6} spacing={6}>
          {FONT_COLORS.map((color) => (
            <ColorSwatch
              key={color}
              component="button"
              type="button"
              color={color}
              size={20}
              aria-label={color}
              style={{ cursor: "pointer" }}
              onClick={() => {
                editor.chain().focus().setMark("fontcolor", { value: color }).run();
                setOpened(false);
              }}
            />
          ))}
        </SimpleGrid>
        <Button
          variant="subtle"
          size="compact-xs"
          mt="xs"
          fullWidth
          onClick={() => {
            editor.chain().focus().unsetMark("fontcolor").run();
            setOpened(false);
          }}
        >
          {t("Default color")}
        </Button>
      </Popover.Dropdown>
    </Popover>
  );
}

/** Only places a map can be drawn for: the ordinary place search, ANDed with
 * "has a latitude and a longitude". */
function placesWithCoordinatesExpr(term: string): string | null {
  const termExpr = PLACE_VIEW.simpleSearch?.buildExpr(term);
  const fixed = "lat != '' and long != ''";
  return termExpr ? `(${termExpr}) and ${fixed}` : fixed;
}

/** "Link to a record" and "Insert image": shown between the toolbar and
 * the text rather than in a nested dialog, since Escape in a nested Mantine
 * Modal also closes the edit dialog underneath it. */
function PickerPanel({ editor, panel, onClose }: { editor: Editor; panel: Exclude<Panel, null>; onClose: () => void }) {
  const [targetType, setTargetType] = useState("person");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = LINK_TARGETS.find((x) => x.value === targetType) ?? LINK_TARGETS[0];
  const view = panel === "image" ? MEDIA_VIEW : panel === "map" ? PLACE_VIEW : target.view;
  const type = panel === "image" ? "media" : panel === "map" ? "place" : target.value;

  // The line after it is where typing goes on: a block is a line of its own.
  const insertBlock = (block: PmNode) => editor.chain().focus().insertContent([block, { type: "paragraph" }]).run();

  function pick(item: QueryItem) {
    if (panel === "image") {
      editor.chain().focus().insertGrampsImage(item.handle).run();
    } else if (panel === "map") {
      // The list already leaves out places with no coordinates; this catches
      // ones whose coordinates can't be read (or are 0, 0).
      const spot = parseCoords(typeof item.lat === "string" ? item.lat : "", typeof item.long === "string" ? item.long : "");
      if (!spot) {
        setError(t("That place's coordinates can't be read, so there is no map to show."));
        return;
      }
      insertBlock(recordBlock("map", "Place", item.handle, labelWithoutId(type, item)));
    } else if (panel === "card") {
      insertBlock(recordBlock("card", target.objectClass, item.handle, labelWithoutId(type, item)));
    } else {
      const href = recordLink(target.objectClass, item.handle);
      if (editor.state.selection.empty) {
        editor.chain().focus().insertContent({
          type: "text",
          text: labelWithoutId(type, item),
          marks: [{ type: "link", attrs: { href } }],
        }).run();
      } else {
        editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
      }
    }
    onClose();
  }

  async function upload(file: File | null) {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const prepared = await prepareImageUploads([file]);
      if (!prepared) return;
      const token = await getToken();
      const handle = await uploadMediaFile(token, prepared[0]);
      editor.chain().focus().insertGrampsImage(handle).run();
      onClose();
    } catch (err: any) {
      setError(err.message ?? String(err));
    } finally {
      setUploading(false);
    }
  }

  return (
    <Paper withBorder p="xs" m="xs" radius="sm">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap">
          <Text size="sm" fw={500}>{panel === "image" ? t("Insert image") : panel === "map" ? t("Insert map of a place") : panel === "card" ? t("Person or family card") : panel === "table" ? t("Table from a saved filter") : t("Link to a record")}</Text>
          <CloseButton size="sm" onClick={onClose} aria-label={t("Close")} />
        </Group>
        {panel === "table" ? (
          <TablePanel onInsert={(block) => {
            insertBlock(block);
            onClose();
          }} />
        ) : panel === "record" || panel === "card" ? (
          <Select
            size="xs"
            data={(panel === "card" ? CARD_TARGETS : LINK_TARGETS).map((x) => ({ value: x.value, label: t(x.label) }))}
            value={targetType}
            onChange={(v) => v && setTargetType(v)}
            allowDeselect={false}
            comboboxProps={{ withinPortal: false }}
            w={180}
          />
        ) : panel === "map" ? null : (
          <Group gap="xs">
            <FileButton onChange={upload} accept="image/*">
              {(props) => (
                <Button variant="default" size="xs" loading={uploading} {...props}>{t("Upload a new image…")}</Button>
              )}
            </FileButton>
            <Text size="xs" c="dimmed">{t("or choose existing media below")}</Text>
          </Group>
        )}
        {panel !== "table" && <RecordPicker
          key={type}
          view={view}
          searchField="gramps_id"
          buildExpr={panel === "map" ? placesWithCoordinatesExpr : view.simpleSearch?.buildExpr}
          renderLabel={(item) => pickerResultLabel(type, item)}
          placeholder={view.simpleSearch?.placeholder ?? t("Search…")}
          onPick={pick}
          onEscape={() => {
            onClose();
            editor.commands.focus();
          }}
        />}
        {error && <Text size="xs" c="red">{error}</Text>}
      </Stack>
    </Paper>
  );
}

/** A toolbar button that opens a list of choices. */
function WordMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Menu position="bottom-start" withinPortal={false} shadow="md">
      <Menu.Target>
        <RichTextEditor.Control style={WORD_CONTROL} aria-label={label} title={label}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>{label} ▾</span>
        </RichTextEditor.Control>
      </Menu.Target>
      <Menu.Dropdown>{children}</Menu.Dropdown>
    </Menu>
  );
}

function InsertMenu({ editor, onPanel }: { editor: Editor; onPanel: (panel: Panel) => void }) {
  return (
    <WordMenu label={t("Insert")}>
      <Menu.Item onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>{t("Table")}</Menu.Item>
      <Menu.Item onClick={() => addFootnote(editor)}>{t("Footnote")}</Menu.Item>
      <Menu.Item onClick={() => addCaption(editor)}>{t("Caption")}</Menu.Item>
      <Menu.Item onClick={() => editor.chain().focus().setHorizontalRule().run()}>{t("Dividing line")}</Menu.Item>
      <Menu.Item onClick={() => editor.chain().focus().toggleCodeBlock().run()}>{t("Text as typed (code)")}</Menu.Item>
      <Menu.Divider />
      <Menu.Item onClick={() => onPanel("card")}>{t("Person or family card")}</Menu.Item>
      <Menu.Item onClick={() => onPanel("table")}>{t("Table from a saved filter")}</Menu.Item>
    </WordMenu>
  );
}

/** Shown while the cursor is in a table. */
function TableMenu({ editor }: { editor: Editor }) {
  return (
    <WordMenu label={t("Table")}>
      <Menu.Item onClick={() => editor.chain().focus().addRowAfter().run()}>{t("Add a row below")}</Menu.Item>
      <Menu.Item onClick={() => editor.chain().focus().addColumnAfter().run()}>{t("Add a column to the right")}</Menu.Item>
      <Menu.Divider />
      <Menu.Item onClick={() => editor.chain().focus().deleteRow().run()}>{t("Delete this row")}</Menu.Item>
      <Menu.Item onClick={() => editor.chain().focus().deleteColumn().run()}>{t("Delete this column")}</Menu.Item>
      <Menu.Item color="red" onClick={() => editor.chain().focus().deleteTable().run()}>{t("Delete the table")}</Menu.Item>
    </WordMenu>
  );
}

/** The names of Mantine's own toolbar buttons and link box, which are English
 * unless given. Any of its controls added to the toolbar needs its name here. */
function toolbarLabels(): Partial<RichTextEditorLabels> {
  const heading = (level: number) => t("Heading {level}").replace("{level}", String(level));
  return {
    boldControlLabel: t("Bold"),
    italicControlLabel: t("Italic"),
    underlineControlLabel: t("Underline"),
    strikeControlLabel: t("Strikethrough"),
    codeControlLabel: tx("source code", "Code"),
    h1ControlLabel: heading(1),
    h2ControlLabel: heading(2),
    h3ControlLabel: heading(3),
    bulletListControlLabel: t("Bullet list"),
    orderedListControlLabel: t("Numbered list"),
    tasksControlLabel: t("Task list"),
    blockquoteControlLabel: t("Quotation"),
    superscriptControlLabel: t("Superscript"),
    subscriptControlLabel: t("Subscript"),
    clearFormattingControlLabel: t("Clear formatting"),
    linkControlLabel: t("Link"),
    unlinkControlLabel: t("Remove link"),
    undoControlLabel: t("Undo"),
    redoControlLabel: t("Redo"),
    linkEditorInputLabel: t("Web address"),
    linkEditorExternalLink: t("Open link in a new tab"),
    linkEditorInternalLink: t("Open link in the same tab"),
    linkEditorSave: t("Save"),
  };
}

export interface NoteEditorProps {
  value: StyledText | null | undefined;
  onChange: (value: StyledText) => void;
  /** CSS min-height of the writing area. */
  minHeight?: number | string;
  /** CSS max-height of the writing area; it scrolls past this. */
  maxHeight?: number | string;
  /** Larger type for long-form writing (the blog dialog). */
  prose?: boolean;
  autofocus?: boolean;
  placeholder?: string;
  /** A Gramps "Formatted" note (Note.format === 1): fixed-width font, no
   * wrapping, and Tab types a tab character, so a layout made with spaces
   * and tabs (a table) looks here the way it will be shown and printed.
   * Shift+Tab still moves focus out. Read when a key is pressed, so turning
   * it on or off applies to an editor that's already open. */
  preformatted?: boolean;
  /** An article: its text has Markdown blocks (articleMarkdown.ts), so the
   * toolbar offers headings, lists, tables and the rest, along with maps
   * and where its list of sources goes (styledText.ts's
   * BIBLIOGRAPHY_MARKER). */
  article?: boolean;
}

export function NoteEditor({
  value, onChange, minHeight = 240, maxHeight, prose = false, autofocus = false, placeholder, preformatted = false, article = false,
}: NoteEditorProps) {
  const [panel, setPanel] = useState<Panel>(null);
  // What this editor last reported, so a parent echoing it back isn't
  // mistaken for an outside change that should reset the editor.
  const lastEmitted = useRef<StyledText | null>(value ?? null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const preformattedRef = useRef(preformatted);
  preformattedRef.current = preformatted;

  const toDoc = article ? articleTextToDoc : styledTextToDoc;

  const editor = useEditor({
    extensions: noteExtensions({ placeholder, article }),
    content: toDoc(value),
    autofocus: autofocus ? "end" : false,
    // Mantine's toolbar reads editor.isActive() while rendering.
    shouldRerenderOnTransaction: true,
    editorProps: {
      handleKeyDown: (view, event) => {
        if (!preformattedRef.current || event.key !== "Tab") return false;
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
        event.preventDefault();
        view.dispatch(view.state.tr.insertText("\t").scrollIntoView());
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      const next = (article ? docToArticleText : docToStyledText)(editor.getJSON());
      lastEmitted.current = next;
      onChangeRef.current(next);
    },
  });

  // An outside change (an edit draft whose data finished loading after the
  // dialog opened): load it without reporting it back as an edit.
  useEffect(() => {
    if (!editor || sameStyledText(value, lastEmitted.current)) return;
    lastEmitted.current = value ?? null;
    editor.commands.setContent(toDoc(value), { emitUpdate: false });
  }, [editor, value, toDoc]);

  const contentStyle = {
    "--note-min-height": typeof minHeight === "number" ? `${minHeight}px` : minHeight,
    maxHeight,
    overflowY: maxHeight ? "auto" : undefined,
    overflowX: preformatted ? "auto" : undefined,
  } as CSSProperties;
  const className = [classes.editor, article && articleClasses.article, prose && classes.prose, preformatted && classes.preformatted]
    .filter(Boolean)
    .join(" ");

  return (
    <RichTextEditor editor={editor} className={className} labels={toolbarLabels()}>
      <RichTextEditor.Toolbar sticky stickyOffset={0}>
        <RichTextEditor.ControlsGroup>
          <RichTextEditor.Bold />
          <RichTextEditor.Italic />
          <RichTextEditor.Underline />
          <RichTextEditor.Strikethrough />
          {article && <RichTextEditor.Code />}
        </RichTextEditor.ControlsGroup>
        {article && (
          <>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.H1 />
              <RichTextEditor.H2 />
              <RichTextEditor.H3 />
            </RichTextEditor.ControlsGroup>
            <RichTextEditor.ControlsGroup>
              <RichTextEditor.BulletList />
              <RichTextEditor.OrderedList />
              <RichTextEditor.TaskList />
              <RichTextEditor.Blockquote />
            </RichTextEditor.ControlsGroup>
          </>
        )}
        <RichTextEditor.ControlsGroup>
          <RichTextEditor.Superscript />
          <RichTextEditor.Subscript />
        </RichTextEditor.ControlsGroup>
        {editor && (
          <RichTextEditor.ControlsGroup>
            <HighlightControl editor={editor} />
            <FontColorControl editor={editor} />
            <RichTextEditor.ClearFormatting />
          </RichTextEditor.ControlsGroup>
        )}
        <RichTextEditor.ControlsGroup>
          <RichTextEditor.Link />
          <RichTextEditor.Control
            active={panel === "record"}
            aria-label={t("Link to a record")}
            title={t("Link to a record")}
            onClick={() => setPanel((p) => (p === "record" ? null : "record"))}
          >
            <RecordLinkIcon />
          </RichTextEditor.Control>
          <RichTextEditor.Unlink />
          <RichTextEditor.Control
            active={panel === "image"}
            aria-label={t("Insert image")}
            title={t("Insert image")}
            onClick={() => setPanel((p) => (p === "image" ? null : "image"))}
          >
            <ImageIcon />
          </RichTextEditor.Control>
        </RichTextEditor.ControlsGroup>
        {article && editor && (
          <RichTextEditor.ControlsGroup>
            <InsertMenu editor={editor} onPanel={setPanel} />
            {editor.isActive("table") && <TableMenu editor={editor} />}
            <RichTextEditor.Control
              active={panel === "map"}
              style={WORD_CONTROL}
              aria-label={t("Insert map of a place")}
              title={t("Insert map of a place")}
              onClick={() => setPanel((p) => (p === "map" ? null : "map"))}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Map")}</span>
            </RichTextEditor.Control>
            <RichTextEditor.Control
              style={WORD_CONTROL}
              aria-label={t("Insert bibliography")}
              title={t("Insert bibliography")}
              onClick={() => editor.chain().focus().insertContent({
                type: "paragraph", content: [{ type: "text", text: BIBLIOGRAPHY_MARKER }],
              }).run()}
            >
              <span style={{ fontSize: 12, fontWeight: 600 }}>{t("Bibliography")}</span>
            </RichTextEditor.Control>
          </RichTextEditor.ControlsGroup>
        )}
        <RichTextEditor.ControlsGroup>
          <RichTextEditor.Undo />
          <RichTextEditor.Redo />
        </RichTextEditor.ControlsGroup>
      </RichTextEditor.Toolbar>
      {editor && panel && <PickerPanel key={panel} editor={editor} panel={panel} onClose={() => setPanel(null)} />}
      <RichTextEditor.Content style={contentStyle} />
    </RichTextEditor>
  );
}
