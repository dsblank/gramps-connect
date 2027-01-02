import {
  Code, Modal, ScrollArea, Stack, Table, Text, UnstyledButton,
} from "@mantine/core";
import type { HelpEntry, SearchHelp } from "../store/searchHelp";
import { t } from "../i18n/i18n";
import { tNodes } from "../i18n/tNodes";
import { GoqlSyntaxReference, Section, SymbolRow } from "./GoqlSyntaxReference";

interface SearchHelpDialogProps {
  opened: boolean;
  onClose: () => void;
  /** The list being searched, for the title ("Searching People"). */
  viewLabel: string;
  help: SearchHelp;
  /** Puts an example in the search box. Not run automatically -- an example
   * names 'Smith' and a real search names whoever you're actually after, so
   * it lands as something to edit rather than as a result set. */
  onUseExample: (expr: string) => void;
  /** For a caller that's itself nested outside the app's real
   * `Modal.Stack` (manual-zIndex nesting, e.g. FilterPickerDialog.tsx's
   * "Custom rules…" manager) -- same convention as
   * WikidataPlaceLookupDialog.tsx's own `zIndex` prop. Every ordinary
   * caller (FilterBar.tsx) leaves this unset and relies on `stackId`-free
   * default stacking instead, same as that dialog's own doc comment. */
  zIndex?: number;
}

/** The FilterBar "i" button's content: how to search *this* list.
 *
 * Written for a genealogist rather than a programmer, the same as Help >
 * Overview -- what's here is the vocabulary (which fields this kind of
 * record has, what a search can reach from it) plus worked examples, not
 * a grammar. Everything below "Building blocks" is the same for every
 * list, so it's static prose here; everything above it comes from
 * store/searchHelp.ts, keyed by view. */
export function SearchHelpDialog({
  opened, onClose, viewLabel, help, onUseExample, zIndex,
}: SearchHelpDialogProps) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("Searching {list}").replace("{list}", t(viewLabel))}
      size="lg"
      scrollAreaComponent={ScrollArea.Autosize}
      zIndex={zIndex}
    >
      <Stack gap="lg">
        <Stack gap="xs">
          <Text size="sm">
            {tNodes(
              "A search says what has to be true about a record for it to be listed. Type it in the search box and press Enter; the box in this list searches {type} records, so you don't name the kind of record yourself, only the condition.",
              { type: <Code>{help.typeName}</Code> },
            )}
          </Text>
          {help.scopeNote && (
            <Text size="sm" c="dimmed">{t(help.scopeNote)}</Text>
          )}
        </Stack>

        <Section title={t("Examples")}>
          <Text size="sm" c="dimmed">
            {t("Click one to put it in the search box, then change it to suit.")}
          </Text>
          <Table verticalSpacing={6} withRowBorders={false}>
            <Table.Tbody>
              {help.examples.map((example) => (
                <Table.Tr key={example.expr}>
                  <Table.Td style={{ verticalAlign: "top", width: "50%" }}>
                    <UnstyledButton
                      onClick={() => onUseExample(example.expr)}
                      style={{ textAlign: "left" }}
                    >
                      <Code style={{ cursor: "pointer", whiteSpace: "normal" }}>
                        {example.expr}
                      </Code>
                    </UnstyledButton>
                  </Table.Td>
                  <Table.Td style={{ verticalAlign: "top" }}>
                    <Text size="sm">{t(example.description)}</Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Section>

        <Section title={t("What you can match on")}>
          <Text size="sm">
            {tNodes(
              "The fields worth searching by. Text goes in quotes ({text}), numbers don't ({number}), and a name like {constant} is one of Gramps' own named values.",
              { text: <Code>'Smith'</Code>, number: <Code>1968</Code>, constant: <Code>Person.MALE</Code> },
            )}
          </Text>
          <EntryTable entries={help.fields} />
        </Section>

        {help.relationships && (
          <Section title={t("Reaching related records")}>
            <Text size="sm">
              {t("A dot carries the search over into another record and keeps going, so anything on the record it reaches can be matched too — as far along as you like.")}
            </Text>
            <EntryTable entries={help.relationships} />
          </Section>
        )}

        {help.collections && (
          <Section title={t("Testing lists of related records")}>
            <Text size="sm">
              {tNodes(
                "These reach any number of records rather than exactly one, so instead of a dot they take {any} — true when at least one of them matches — or {len}, which gives a number to compare. The condition can be left out entirely: {anyNotes} just asks whether there are any.",
                {
                  any: <Code>any(x.field == ... for x in list)</Code>,
                  len: <Code>len([x for x in list if ...])</Code>,
                  anyNotes: <Code>any(n for n in notes)</Code>,
                },
              )}
            </Text>
            <EntryTable entries={help.collections} />
          </Section>
        )}

        <GoqlSyntaxReference />
      </Stack>
    </Modal>
  );
}

function EntryTable({ entries }: { entries: HelpEntry[] }) {
  return (
    <Table verticalSpacing={6} withRowBorders={false}>
      <Table.Tbody>
        {entries.map((entry) => (
          <SymbolRow key={entry.name} symbol={entry.name} meaning={t(entry.description)} />
        ))}
      </Table.Tbody>
    </Table>
  );
}
