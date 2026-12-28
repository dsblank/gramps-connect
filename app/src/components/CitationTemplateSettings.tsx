// Preferences > Citations: the formatter in use, every format there is
// (Gramps' own, the tree's, and the built-in ones) with its lines, the
// template editor, the parts a pasted citation is split into, and how
// much a format must match to recognise one. Nothing is hidden in code:
// what pasting uses is shown, and editable, here. Everything edits the
// Preferences draft; nothing is stored until the panel's Save.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActionIcon, Badge, Button, Code, Collapse, Combobox, Group, List, Modal, Paper, NumberInput, Select, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import {
  BUILTIN_TEMPLATES,
  CITATION_FORMATTERS,
  CITATION_ELEMENT_KEY,
  DEFAULT_CITATION_ELEMENTS,
  DEFAULT_MIN_COVERAGE,
  DEFAULT_MIN_LEAD,
  isBuiltinFormatter,
  isValidMinCoverage,
  isValidMinLead,
  newTemplateId,
  type CitationElement,
  type DisplaySettings,
  type TreeCitationTemplate,
} from "../store/displaySettings";
import { citationFormatterLabel } from "../store/citationFormat";
import { selectForHandles } from "../store/citationTemplate";
import { REPOSITORY_VIEW } from "../store/views";
import {
  ENHANCED_TEMPLATE,
  LEGACY_TEMPLATE,
  STARTER_TEMPLATES,
  TemplateError,
  locateTemplateExpression,
  parseTemplate,
  type CitationTemplate,
} from "../store/citationTemplateSyntax";
import { CitationFormatPreview } from "./CitationFormatPreview";
import { namesForLine, templateFromNames, templateToNames } from "../store/citationTemplateNames";
import { TemplateSampleTest } from "./TemplateSampleTest";
import { SITE_TEMPLATES } from "../store/citationTemplateSyntax";
import { GoqlCompletionDropdown, useGoqlCompletion, COMPLETION_Z_INDEX } from "./goqlCompletion/useGoqlCompletion";
import { InfoButton } from "./InfoButton";
import { SOURCE_MEDIA_TYPES } from "../data/grampsTypeTables";
import { GrampsTypeInput } from "./GrampsTypeInput";
import { t, N_ } from "../i18n/i18n";

type CitationSettings = DisplaySettings["citation"];
type Builtin = (typeof BUILTIN_TEMPLATES)[number];

const LEGACY_DESCRIPTION = N_("Gramps' own template: author, title, publication info and abbreviation, then page, date and confidence.");
const ENHANCED_DESCRIPTION = N_("As Legacy, but starting with the source's first repository and its call number.");

function describe(citation: CitationSettings, builtin: Builtin | null): string {
  if (builtin) return `${t(builtin.description)} ${t("Comes with Gramps Connect. To change it for this tree, make a New template that starts from it, with the same name.")}`;
  switch (citation.formatter) {
    case "legacy":
      return `${t(LEGACY_DESCRIPTION)} ${t("Shown on each citation and source.")}`;
    case "enhanced":
      return `${t(ENHANCED_DESCRIPTION)} ${t("Shown on each citation and source.")}`;
    default:
      return t("This tree's own template. Shown on each citation and source.");
  }
}

/** Where part `key` is kept, as a template writes it, and on which line. */
export function partPath(key: string): { line: string; path: string } {
  const attr = /^(source|citation):attr:(.+)$/.exec(key);
  if (attr) return { line: attr[1] === "source" ? t("Source") : t("Citation"), path: `attribute_list['${attr[2]}'].value` };
  if (key === "repo:name") return { line: t("Source"), path: "repositories[0].name" };
  if (key === "repo:call") return { line: t("Source"), path: "reporef_list[0].call_number" };
  const [side, field] = key.split(":");
  return { line: side === "source" ? t("Source") : t("Citation"), path: field };
}

/** The fields a part can be besides attributes (CITATION_ELEMENT_KEY). */
const FIELD_PARTS: { key: string; name: string }[] = [
  { key: "source:title", name: "Title" },
  { key: "source:author", name: "Author" },
  { key: "source:pubinfo", name: "Publisher, year" },
  { key: "source:abbrev", name: "Short title" },
  { key: "repo:name", name: "Website or archive" },
  { key: "repo:call", name: "Call number" },
  { key: "citation:page", name: "Page or number" },
  { key: "citation:date", name: "Date of the record" },
  { key: "citation:confidence", name: "Confidence" },
];

/** One format in the list: its name, what it's for, and its two lines. */
function FormatRow({
  name,
  description,
  template,
  parts,
  inUse,
  note,
  children,
}: {
  name: string;
  description?: string;
  template: CitationTemplate;
  /** Its lines are shown with these part names. */
  parts: CitationElement[];
  inUse: boolean;
  note?: string;
  children?: ReactNode;
}) {
  const shown = templateToNames(template, parts);
  return (
    <Stack
      gap={4}
      p="xs"
      style={{
        border: `1px solid ${inUse ? "var(--mantine-primary-color-filled)" : "var(--mantine-color-default-border)"}`,
        borderRadius: "var(--mantine-radius-sm)",
      }}
    >
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Text size="sm" fw={600}>
          {name}
          {inUse && (
            <Badge size="xs" ml={6} variant="light">
              {t("Default")}
            </Badge>
          )}
        </Text>
        <Group gap={4} wrap="nowrap">
          {children}
        </Group>
      </Group>
      {description && (
        <Text size="xs" c="dimmed">
          {description}
        </Text>
      )}
      <Text size="xs" c="dimmed">
        {t("Source line")}
      </Text>
      <Code block>{shown.source || " "}</Code>
      <Text size="xs" c="dimmed">
        {t("Citation line")}
      </Text>
      <Code block>{shown.citation || " "}</Code>
      {note && (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      )}
    </Stack>
  );
}

export function CitationTemplateSettings({
  citation,
  canEdit,
  onChange,
}: {
  citation: CitationSettings;
  canEdit: boolean;
  onChange: (next: CitationSettings) => void;
}) {
  // null: closed; a template with an id not in the list: a new one.
  const [editing, setEditing] = useState<TreeCitationTemplate | null>(null);
  // The template in use: the tree's own, or a built-in one.
  const builtin = BUILTIN_TEMPLATES.find((b) => b.id === citation.formatter) ?? null;
  const own = isBuiltinFormatter(citation.formatter) ? null : citation.templates.find((tpl) => tpl.id === citation.formatter) ?? null;
  const active = own ?? builtin;
  // Built-ins the tree has its own copy of are listed as the tree's.
  const builtins = BUILTIN_TEMPLATES.filter((b) => !citation.templates.some((tpl) => tpl.name.trim().toLowerCase() === b.name.trim().toLowerCase()));
  // The built-in a tree template of the same name replaces, if any.
  const replaces = (tpl: TreeCitationTemplate) =>
    BUILTIN_TEMPLATES.find((b) => b.name.trim().toLowerCase() === tpl.name.trim().toLowerCase()) ?? null;
  // A built-in chosen by id is written by the tree's copy, if it has one.
  const copyOfBuiltin = builtin ? citation.templates.find((tpl) => replaces(tpl)?.id === builtin.id) : undefined;
  const inUse = (id: string) => (copyOfBuiltin ?? own ?? builtin)?.id === id || (citation.formatter === id && isBuiltinFormatter(id));

  function saveTemplate(tpl: TreeCitationTemplate) {
    const exists = citation.templates.some((other) => other.id === tpl.id);
    onChange({
      ...citation,
      // A new template becomes the one in use; an edited one keeps the choice.
      formatter: exists ? citation.formatter : tpl.id,
      templates: exists ? citation.templates.map((other) => (other.id === tpl.id ? tpl : other)) : [...citation.templates, tpl],
    });
    setEditing(null);
  }

  function removeTemplate(id: string) {
    onChange({
      ...citation,
      formatter: citation.formatter === id ? "legacy" : citation.formatter,
      templates: citation.templates.filter((tpl) => tpl.id !== id),
      // Kinds of source that used it go back to the default.
      byMediaType: citation.byMediaType.filter((e) => e.formatter !== id),
      byRepository: citation.byRepository.filter((e) => e.formatter !== id),
    });
  }

  const group = (g: "website" | "general") => builtins.filter((b) => b.group === g);

  return (
    <Stack gap="md">
      <Select
        label={t("Default display template")}
        description={describe(citation, builtin)}
        // Under the choice, so it reads as describing what was chosen.
        inputWrapperOrder={["label", "input", "description", "error"]}
        disabled={!canEdit}
        allowDeselect={false}
        value={citation.formatter}
        onChange={(value) => value && onChange({ ...citation, formatter: value })}
        data={formatterData(citation)}
      />
      <CitationFormatPreview
        formatter={isBuiltinFormatter(citation.formatter) ? citation.formatter : "legacy"}
        template={active}
      />
      <MediaTypeTemplates citation={citation} canEdit={canEdit} onChange={onChange} />
      <RepositoryTemplates citation={citation} canEdit={canEdit} onChange={onChange} />

      {/* Before the templates: they're written with these names. */}
      <CitationElementsSettings citation={citation} canEdit={canEdit} onChange={onChange} />
      <Stack gap="xs">
        <Group justify="space-between">
          <Text fw={600}>{t("Templates")}</Text>
          {canEdit && (
            <Button
              variant="default"
              size="xs"
              onClick={() => {
                const base = active ?? LEGACY_TEMPLATE;
                setEditing({ id: newTemplateId(), name: "", source: base.source, citation: base.citation });
              }}
            >
              {t("New template")}
            </Button>
          )}
        </Group>
        <Text size="xs" c="dimmed">
          {t("Each template has two lines: the source line is written for the source, the citation line for the citation. A template does two jobs. Display: a citation or source can ask for any template by name; the rest use the default display template. Reading: every template is tried on a citation pasted from a website, to split it into its elements.")}
        </Text>

        <Text size="sm" fw={600} mt={4}>{t("Gramps' own")}</Text>
        {CITATION_FORMATTERS.map((f) => (
          <FormatRow
            parts={citation.elements}
            key={f}
            name={citationFormatterLabel(f)}
            description={t(f === "legacy" ? LEGACY_DESCRIPTION : ENHANCED_DESCRIPTION)}
            template={f === "legacy" ? LEGACY_TEMPLATE : ENHANCED_TEMPLATE}
            inUse={inUse(f)}
            note={t("Written by Gramps' own code; these lines write the same, and are what reads pasted citations.")}
          />
        ))}

        {citation.templates.length > 0 && <Text size="sm" fw={600} mt={4}>{t("This tree's")}</Text>}
        {citation.templates.map((tpl) => {
          const base = replaces(tpl);
          return (
            <FormatRow
              parts={citation.elements}
              key={tpl.id}
              name={tpl.name}
              template={tpl}
              inUse={inUse(tpl.id)}
              note={base ? t("Replaces the built-in template of the same name for this tree. Delete it to use the built-in one again.") : undefined}
            >
              {canEdit && (
                <>
                  <Button size="compact-xs" variant="subtle" onClick={() => setEditing(tpl)}>
                    {t("Edit")}
                  </Button>
                  <Button size="compact-xs" variant="subtle" color="red" onClick={() => removeTemplate(tpl.id)}>
                    {t("Delete")}
                  </Button>
                </>
              )}
            </FormatRow>
          );
        })}

        {(["website", "general"] as const).map((g) =>
          group(g).length ? (
            <Stack key={g} gap="xs">
              <Text size="sm" fw={600} mt={4}>{g === "website" ? t("Websites") : t("General")}</Text>
              {group(g).map((b) => (
                <FormatRow key={b.id} parts={citation.elements} name={g === "general" ? t(b.name) : b.name} description={t(b.description)} template={b} inUse={inUse(b.id)} />
              ))}
            </Stack>
          ) : null,
        )}
      </Stack>

      <Stack gap={4}>
        <Text fw={600}>{t("Recognising pasted citations")}</Text>
        <NumberInput
          size="xs"
          w={220}
          label={t("Fixed words needed")}
          description={t("A template's own words (outside the backticks) must make up at least this share of a pasted citation.")}
          disabled={!canEdit}
          min={1}
          max={90}
          suffix="%"
          allowDecimal={false}
          value={citation.minCoverage}
          error={isValidMinCoverage(citation.minCoverage) ? undefined : t("A whole number from 1 to 90")}
          onChange={(value) => onChange({ ...citation, minCoverage: typeof value === "number" ? value : DEFAULT_MIN_COVERAGE })}
        />
        <NumberInput
          size="xs"
          w={220}
          label={t("Ahead of the next template")}
          description={t("...and this many times the share of the next template that splits it differently. A template written for the citation stands far above the rest; one that only fits loosely has close rivals.")}
          disabled={!canEdit}
          min={1}
          max={20}
          step={0.5}
          decimalScale={1}
          prefix="×"
          value={citation.minLead}
          error={isValidMinLead(citation.minLead) ? undefined : t("A number from 1 to 20")}
          onChange={(value) => onChange({ ...citation, minLead: typeof value === "number" ? value : DEFAULT_MIN_LEAD })}
        />
        <Text size="xs" c="dimmed">
          {t("It must also split the citation only one way. Templates that fit but aren't recognised are still offered under Looks like › Also fits.")}
        </Text>
      </Stack>

      {editing && (
        <TemplateEditDialog
          initial={editing}
          isNew={!citation.templates.some((tpl) => tpl.id === editing.id)}
          parts={citation.elements}
          minCoverage={citation.minCoverage}
          onCancel={() => setEditing(null)}
          onSave={saveTemplate}
        />
      )}
    </Stack>
  );
}

/** The parts a pasted citation is split into: each one's name (shown on
 * its marks and in the marking toolbar, in this order) and where it's
 * kept, as a template writes it. Attributes can be added. */
function CitationElementsSettings({
  citation,
  canEdit,
  onChange,
}: {
  citation: CitationSettings;
  canEdit: boolean;
  onChange: (next: CitationSettings) => void;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  const [attribute, setAttribute] = useState("");
  const parts = citation.elements;
  const set = (next: CitationElement[]) => onChange({ ...citation, elements: next });
  const missing = FIELD_PARTS.filter((f) => !parts.some((p) => p.key === f.key));
  const addKey =
    adding === "source:attr" || adding === "citation:attr" ? (attribute.trim() ? `${adding}:${attribute.trim()}` : null) : adding;
  const addValid = !!addKey && CITATION_ELEMENT_KEY.test(addKey) && !parts.some((p) => p.key === addKey);

  function move(i: number, by: number) {
    const next = [...parts];
    const [p] = next.splice(i, 1);
    next.splice(i + by, 0, p);
    set(next);
  }

  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Text fw={600}>{t("Citation elements")}</Text>
        {canEdit && (
          <Button variant="default" size="xs" onClick={() => set(DEFAULT_CITATION_ELEMENTS)}>
            {t("Reset to the defaults")}
          </Button>
        )}
      </Group>
      <Text size="xs" c="dimmed">
        {t("The pieces a citation is made of, as Evidence Explained calls them: templates are written with these names, and pasted citations are split into them (the marking toolbar lists them in this order). Each is kept in a field or attribute, shown as a template would write it without the name. Blue elements are on the source, shared by all its citations; orange ones on the citation. An attribute with no name here is shown by its own name.")}
      </Text>
      <Table withTableBorder verticalSpacing={4}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t("Name")}</Table.Th>
            <Table.Th>{t("Kept in")}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {parts.map((p, i) => {
            const where = partPath(p.key);
            return (
              <Table.Tr key={p.key}>
                <Table.Td>
                  <TextInput
                    size="xs"
                    aria-label={t("Name of {element}").replace("{element}", where.path)}
                    disabled={!canEdit}
                    value={p.name}
                    error={p.name.trim() ? undefined : t("Needs a name")}
                    onChange={(e) => set(parts.map((x) => (x.key === p.key ? { ...x, name: e.currentTarget.value } : x)))}
                  />
                </Table.Td>
                <Table.Td>
                  <Group gap={6} wrap="nowrap">
                    <Badge size="xs" variant="light" color={p.key.startsWith("citation:") ? "orange" : "blue"}>
                      {where.line}
                    </Badge>
                    <Code>{where.path}</Code>
                  </Group>
                </Table.Td>
                <Table.Td>
                  {canEdit && (
                    <Group gap={2} wrap="nowrap" justify="flex-end">
                      <ActionIcon size="sm" variant="subtle" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("Move Up")}>
                        ↑
                      </ActionIcon>
                      <ActionIcon size="sm" variant="subtle" disabled={i === parts.length - 1} onClick={() => move(i, 1)} aria-label={t("Move Down")}>
                        ↓
                      </ActionIcon>
                      <ActionIcon size="sm" variant="subtle" color="red" onClick={() => set(parts.filter((x) => x.key !== p.key))} aria-label={t("Remove")}>
                        ✕
                      </ActionIcon>
                    </Group>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      {canEdit && (
        <Group gap="xs" align="flex-end">
          <Select
            size="xs"
            w={240}
            label={t("Add an element")}
            placeholder={t("Where it's kept")}
            value={adding}
            onChange={(v) => setAdding(v)}
            data={[
              { group: t("Attributes"), items: [
                { value: "source:attr", label: t("An attribute of the source") },
                { value: "citation:attr", label: t("An attribute of the citation") },
              ] },
              ...(missing.length ? [{ group: t("Fields"), items: missing.map((f) => ({ value: f.key, label: `${t(f.name)} (${partPath(f.key).path})` })) }] : []),
            ]}
          />
          {(adding === "source:attr" || adding === "citation:attr") && (
            <TextInput size="xs" w={180} label={t("Attribute")} placeholder={t("Cemetery")} value={attribute} onChange={(e) => setAttribute(e.currentTarget.value)} />
          )}
          <Button
            size="xs"
            variant="default"
            disabled={!addValid}
            onClick={() => {
              const field = FIELD_PARTS.find((f) => f.key === addKey);
              set([...parts, { key: addKey!, name: field ? t(field.name) : attribute.trim() }]);
              setAdding(null);
              setAttribute("");
            }}
          >
            {t("Add")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

/** Every format a Select can choose, grouped as the Default display
 * template lists them: values are formatter ids (Legacy, Enhanced, a
 * template's id). */
function formatterData(citation: CitationSettings) {
  const builtins = BUILTIN_TEMPLATES.filter((b) => !citation.templates.some((tpl) => tpl.name.trim().toLowerCase() === b.name.trim().toLowerCase()));
  const group = (g: "website" | "general") => builtins.filter((b) => b.group === g);
  return [
    { group: t("Gramps' own"), items: CITATION_FORMATTERS.map((f) => ({ value: f, label: citationFormatterLabel(f) })) },
    ...(citation.templates.length ? [{ group: t("This tree's"), items: citation.templates.map((tpl) => ({ value: tpl.id, label: tpl.name })) }] : []),
    { group: t("Websites"), items: group("website").map((b) => ({ value: b.id, label: b.name })) },
    { group: t("General"), items: group("general").map((b) => ({ value: b.id, label: t(b.name) })) },
  ].filter((g) => g.items.length);
}

/** The general template a kind of source suits, offered first when it's
 * added (it can be changed right away). */
const SUGGESTED_FOR_MEDIA_TYPE: Record<string, string> = {
  Book: "Book",
  Magazine: "Book",
  Newspaper: "Newspaper",
  Tombstone: "Gravestone",
  Electronic: "Online record",
  Film: "Archive record",
  Fiche: "Archive record",
  Manuscript: "Archive record",
};

/** What sources of some sort (`heading`) are written with: a template
 * each, to change or take out. */
function TemplateTable({
  heading,
  citation,
  canEdit,
  rows,
  onSet,
  onRemove,
}: {
  heading: string;
  citation: CitationSettings;
  canEdit: boolean;
  /** `label` names the row's template menu for screen readers. */
  rows: { key: string; name: string; label: string; formatter: string }[];
  onSet: (key: string, formatter: string) => void;
  onRemove: (key: string) => void;
}) {
  if (!rows.length) return null;
  const data = formatterData(citation);
  // A built-in the tree has its own copy of is listed as the copy.
  const shownFormatter = (id: string) => {
    const builtin = BUILTIN_TEMPLATES.find((b) => b.id === id);
    const copy = builtin && citation.templates.find((tpl) => tpl.name.trim().toLowerCase() === builtin.name.trim().toLowerCase());
    return copy ? copy.id : id;
  };
  return (
    <Table withTableBorder verticalSpacing={4}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>{heading}</Table.Th>
          <Table.Th>{t("Template")}</Table.Th>
          <Table.Th />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((row) => (
          <Table.Tr key={row.key}>
            <Table.Td>
              <Text size="sm">{row.name}</Text>
            </Table.Td>
            <Table.Td>
              <Select
                size="xs"
                aria-label={row.label}
                disabled={!canEdit}
                allowDeselect={false}
                value={shownFormatter(row.formatter)}
                onChange={(value) => value && onSet(row.key, value)}
                data={data}
              />
            </Table.Td>
            <Table.Td>
              {canEdit && (
                <Group justify="flex-end">
                  <ActionIcon size="sm" variant="subtle" color="red" onClick={() => onRemove(row.key)} aria-label={t("Remove")}>
                    ✕
                  </ActionIcon>
                </Group>
              )}
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}

/** "Templates for repositories": the ones set with "All citations from
 * ..." in a Template dialog, to see, change or take out. Nothing at all
 * until there is one. */
function RepositoryTemplates({
  citation,
  canEdit,
  onChange,
}: {
  citation: CitationSettings;
  canEdit: boolean;
  onChange: (next: CitationSettings) => void;
}) {
  const rows = citation.byRepository;
  const set = (next: CitationSettings["byRepository"]) => onChange({ ...citation, byRepository: next });
  // Only handles are kept, so the names are asked for: null until then.
  const [names, setNames] = useState<Map<string, string> | null>(null);
  const handles = rows.map((r) => r.repository).sort().join(" ");
  useEffect(() => {
    if (!handles) return;
    const controller = new AbortController();
    selectForHandles(REPOSITORY_VIEW.endpoint, handles.split(" "), ["name"], controller.signal)
      .then((found) => setNames(new Map([...found].map(([handle, v]) => [handle, String(v.get("name") ?? "")]))))
      .catch(() => {});
    return () => controller.abort();
  }, [handles]);
  if (!rows.length) return null;
  const nameOf = (handle: string) => (names ? names.get(handle) ?? t("A deleted or private repository") : "…");

  return (
    <Stack gap="xs">
      <Text fw={600}>{t("Templates for repositories")}</Text>
      <Text size="xs" c="dimmed">
        {t("A source whose first repository is one of these uses its template here, before the one for its kind of source, unless the source or the citation chose another. To add a repository, open one of its sources or citations and choose Template.")}
      </Text>
      <TemplateTable
        heading={t("Repository")}
        citation={citation}
        canEdit={canEdit}
        rows={rows.map((row) => ({
          key: row.repository,
          name: nameOf(row.repository),
          label: t("Template for sources from {repository}").replace("{repository}", nameOf(row.repository)),
          formatter: row.formatter,
        }))}
        onSet={(key, formatter) => set(rows.map((r) => (r.repository === key ? { ...r, formatter } : r)))}
        onRemove={(key) => set(rows.filter((r) => r.repository !== key))}
      />
    </Stack>
  );
}

/** "Templates for kinds of source": a template for each Media type (of a
 * source's first repository reference), used by sources and citations
 * that don't choose their own (chooseCitationFormat). */
function MediaTypeTemplates({
  citation,
  canEdit,
  onChange,
}: {
  citation: CitationSettings;
  canEdit: boolean;
  onChange: (next: CitationSettings) => void;
}) {
  const rows = citation.byMediaType;
  const set = (next: CitationSettings["byMediaType"]) => onChange({ ...citation, byMediaType: next });
  // The media type being added: Gramps' own, one this tree uses, or new.
  const [adding, setAdding] = useState("");
  const addName = adding.trim();
  const addError = !addName
    ? null
    : addName.toLowerCase() === "unknown"
      ? t("Sources with an unknown media type use the default template")
      : rows.some((r) => r.mediaType.toLowerCase() === addName.toLowerCase())
        ? t("Already in the list")
        : addName.length > 60
          ? t("At most 60 characters")
          : null;

  function add(typed: string) {
    // Gramps' own types in their own spelling, so the suggestion is found.
    const mediaType = SOURCE_MEDIA_TYPES.find((m) => m.toLowerCase() === typed.toLowerCase()) ?? typed;
    const suggested = SUGGESTED_FOR_MEDIA_TYPE[mediaType];
    const own = suggested && citation.templates.find((tpl) => tpl.name.trim().toLowerCase() === suggested.toLowerCase());
    const formatter = own ? own.id : suggested ? `builtin:${suggested}` : citation.formatter;
    set([...rows, { mediaType, formatter }]);
    setAdding("");
  }

  return (
    <Stack gap="xs">
      <Text fw={600}>{t("Templates for kinds of source")}</Text>
      <Text size="xs" c="dimmed">
        {t("A source whose first repository has one of these media types uses its template here, unless the source or the citation chose another. The media type is set on the source's repository, in its Repositories list: one of Gramps' own, or one you name.")}
      </Text>
      <TemplateTable
        heading={t("Media type")}
        citation={citation}
        canEdit={canEdit}
        rows={rows.map((row) => ({
          key: row.mediaType,
          name: t(row.mediaType),
          label: t("Template for {type} sources").replace("{type}", t(row.mediaType)),
          formatter: row.formatter,
        }))}
        onSet={(key, formatter) => set(rows.map((r) => (r.mediaType === key ? { ...r, formatter } : r)))}
        onRemove={(key) => set(rows.filter((r) => r.mediaType !== key))}
      />
      {canEdit && (
        <Group gap="xs" align="flex-start">
          <Stack gap={2} w={240}>
            <GrampsTypeInput
              kind="source_media_types"
              size="xs"
              aria-label={t("Add a media type")}
              placeholder={t("Add a media type")}
              value={adding}
              onChange={setAdding}
            />
            {addError && (
              <Text size="xs" c="red">
                {addError}
              </Text>
            )}
          </Stack>
          <Button size="xs" variant="default" disabled={!addName || !!addError} onClick={() => add(addName)}>
            {t("Add")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function templateError(template: string): TemplateError | null {
  try {
    parseTemplate(template);
    return null;
  } catch (e) {
    return e instanceof TemplateError ? e : new TemplateError(String(e), 1);
  }
}

function TemplateEditDialog({
  initial,
  isNew,
  parts,
  minCoverage,
  onCancel,
  onSave,
}: {
  initial: TreeCitationTemplate;
  isNew: boolean;
  /** The tree's part names and recognition share, as edited, for trying it out. */
  parts: CitationElement[];
  minCoverage: number;
  onCancel: () => void;
  onSave: (tpl: TreeCitationTemplate) => void;
}) {
  // Edited with the tree's part names (`Web address`); stored as paths.
  const [draft, setDraft] = useState(() => templateToNames(initial, parts));
  const stored = templateFromNames(draft, parts);
  // The server's verdict on the expressions (unknown field, ...), from the
  // preview; OK waits for it to clear.
  const [serverError, setServerError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const sourceError = templateError(draft.source);
  const citationError = templateError(draft.citation);
  const valid = !!draft.name.trim() && !sourceError && !citationError && !serverError;
  const bases: Record<string, CitationTemplate & { name?: string }> = {
    legacy: LEGACY_TEMPLATE,
    enhanced: ENHANCED_TEMPLATE,
    ...Object.fromEntries(STARTER_TEMPLATES.map((st) => [`starter:${st.name}`, st])),
    ...Object.fromEntries(SITE_TEMPLATES.map((st) => [`site:${st.name}`, st])),
  };
  // Both lines from the chosen base; a starter also names an unnamed draft.
  const startFrom = (key: string) => {
    const base = bases[key];
    if (!base) return;
    const named = templateToNames(base, parts);
    setDraft((d) => ({
      ...d,
      source: named.source,
      citation: named.citation,
      name: d.name.trim() || !(key.startsWith("starter:") || key.startsWith("site:")) ? d.name : base.name ?? d.name,
    }));
  };
  const descriptions = Object.fromEntries(STARTER_TEMPLATES.map((st) => [`starter:${st.name}`, st.description]));

  return (
    <Modal opened onClose={onCancel} title={isNew ? t("New citation template") : t("Edit citation template")} size="xl">
      <Stack gap="sm">
        <TextInput
          label={t("Name")}
          required
          data-autofocus
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })}
        />
        <Select
          label={t("Start from")}
          description={t("Replaces both lines below with a ready-made template, to adjust as you like.")}
          placeholder={t("Choose a template to start from")}
          value={null}
          onChange={(key) => key && startFrom(key)}
          data={[
            {
              group: t("Gramps' own"),
              items: [
                { value: "legacy", label: t("Legacy") },
                { value: "enhanced", label: t("Enhanced") },
              ],
            },
            {
              group: t("Starters"),
              items: STARTER_TEMPLATES.map((st) => ({ value: `starter:${st.name}`, label: t(st.name) })),
            },
            {
              // Written to a website's own citations, so they also recognise them pasted.
              group: t("Websites"),
              items: SITE_TEMPLATES.map((st) => ({ value: `site:${st.name}`, label: st.name })),
            },
          ]}
          renderOption={({ option }) => (
            <Stack gap={0}>
              <Text size="sm">{option.label}</Text>
              {descriptions[option.value] && (
                <Text size="xs" c="dimmed">
                  {t(descriptions[option.value])}
                </Text>
              )}
            </Stack>
          )}
        />
        {/* The template itself: its two lines, and how to write them. */}
        <Paper withBorder p="sm" radius="sm">
          <Stack gap="sm">
            <Group gap={6} wrap="nowrap">
              <Text size="sm">{t("<Tab> completes inside backticks.")}</Text>
              <InfoButton size="xs" label={t("How to write a template")} onClick={() => setHelpOpen((o) => !o)} />
            </Group>
            <Collapse in={helpOpen}>
              <List size="sm" spacing={2}>
                <List.Item>{t("Between backticks, write a citation element's name, as listed under Citation elements: `Title`, `Web address`, `Page or number`.")}</List.Item>
                <List.Item>{t("For anything else, write GOQL, as in a list column: `attribute_list['Film'].value`, `len(notes)`.")}</List.Item>
                <List.Item>{t("Text in [ ] is left out when a value in it is empty; a separator such as \", \" at its start is left out at the start of a line.")}</List.Item>
                <List.Item>{t("*Italic* and **bold** work as in Markdown.")}</List.Item>
                <List.Item>{t("Write \\[ \\] \\` \\* for the characters themselves.")}</List.Item>
              </List>
            </Collapse>
            <TemplateLineInput
              label={t("Source line")}
              description={t("Written for the source: `Title`, `Author`, `Website or archive`, ...")}
              namespace="Source"
              names={namesForLine("source", parts)}
              value={draft.source}
              error={sourceError}
              onChange={(source) => setDraft({ ...draft, source })}
            />
            <TemplateLineInput
              label={t("Citation line")}
              description={t("Written for the citation: `Page or number`, `Web address`, `Date of the record`, and the source's elements too, ...")}
              namespace="Citation"
              names={namesForLine("citation", parts)}
              value={draft.citation}
              error={citationError}
              onChange={(citation) => setDraft({ ...draft, citation })}
            />
          </Stack>
        </Paper>
        {!sourceError && !citationError && (
          <CitationFormatPreview
            formatter="legacy"
            template={{ source: stored.source, citation: stored.citation }}
            onError={setServerError}
          />
        )}
        {!sourceError && !citationError && <TemplateSampleTest template={{ source: stored.source, citation: stored.citation }} parts={parts} minCoverage={minCoverage} />}
        <Group justify="flex-end">
          <Button variant="default" onClick={onCancel}>
            {t("Cancel")}
          </Button>
          <Button disabled={!valid} onClick={() => onSave({ ...stored, name: draft.name.trim() })}>
            {t("OK")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function TemplateLineInput({
  label,
  description,
  namespace,
  names,
  value,
  error,
  onChange,
}: {
  label: string;
  description: string;
  namespace: string;
  /** The part names that can stand for a whole expression, for Tab. */
  names: { name: string; path: string }[];
  value: string;
  error: TemplateError | null;
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const completion = useGoqlCompletion({
    value,
    setValue: onChange,
    fieldRef: ref,
    locate: (text, cursor) => {
      const spot = locateTemplateExpression(text, cursor);
      return spot && { namespace, names, ...spot };
    },
  });
  return (
    <Combobox store={completion.combobox} onOptionSubmit={completion.accept} position="bottom-start" width={320} withinPortal zIndex={COMPLETION_Z_INDEX}>
      <Combobox.Target withKeyboardNavigation={false}>
        <Textarea
          ref={ref}
          label={label}
          description={description}
          ff="monospace"
          autosize
          minRows={2}
          spellCheck={false}
          value={value}
          error={error ? `${t("Column")} ${error.column}: ${error.message}` : undefined}
          onChange={(e) => {
            const next = e.currentTarget.value;
            onChange(next);
            completion.handleChange(next, e.currentTarget.selectionStart ?? next.length);
          }}
          onKeyDown={(e) => {
            completion.handleKeyDown(e);
          }}
          onBlur={completion.close}
          data-mantine-stop-propagation
        />
      </Combobox.Target>
      <GoqlCompletionDropdown completions={completion.completions} />
    </Combobox>
  );
}
