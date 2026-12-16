import { Button, Menu, Tooltip } from "@mantine/core";
import { RELATIONSHIP_RULE_IDS, type RelationshipRuleKind } from "../../data/relationshipRules";
import { MAX_RULE_PEOPLE } from "../../data/rulePeople";
import { requestFilterRule } from "../../store/filterPickerRequests";
import type { ViewConfig } from "../../store/views";
import { t } from "../../i18n/i18n";
import { useCurrentPage } from "./CurrentPageContext";

const CHOICES: { kind: RelationshipRuleKind; label: string }[] = [
  { kind: "ancestors", label: "Ancestors" },
  { kind: "descendants", label: "Descendants" },
  { kind: "parents", label: "Parents" },
  { kind: "children", label: "Children" },
  { kind: "spouses", label: "Spouses and partners" },
  { kind: "siblings", label: "Brothers and sisters" },
];

/** "Filter by relatives ▾" in the selection pane's action row, People
 * only: a Relationships rule (relationshipRules.ts) for the selected
 * people, added to the filter already applied. It only opens the Filters
 * dialog with the rule in place (filterPickerRequests.ts); nothing changes
 * until Apply there, where the options (generations, spouses, ...) are.
 * Off past MAX_RULE_PEOPLE selected, the most one rule can hold. */
export function FilterByRelativesButton({ view, handles }: { view: ViewConfig; handles: readonly string[] }) {
  // Only where the main list is People too: the rule goes to that list's
  // Filters dialog, so a person shown in another list's lower pane has
  // nowhere for it to go.
  const page = useCurrentPage();
  if (view.key !== "person" || page?.type !== "person" || handles.length === 0) return null;
  const tooMany = handles.length > MAX_RULE_PEOPLE;
  const who = handles.length === 1 ? t("this person") : t("these %s people").replace("%s", handles.length.toLocaleString());
  const button = (
    <Button variant="default" size="xs" disabled={tooMany} rightSection="▾">
      {t("Filter by relatives")}
    </Button>
  );
  if (tooMany) {
    return (
      <Tooltip label={t("Select at most %s people to filter by their relatives").replace("%s", MAX_RULE_PEOPLE.toLocaleString())}>
        <span>{button}</span>
      </Tooltip>
    );
  }
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>{button}</Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{t("Show the relatives of %s:").replace("%s", who)}</Menu.Label>
        {CHOICES.map(({ kind, label }) => (
          <Menu.Item
            key={kind}
            onClick={() => requestFilterRule(view.key, RELATIONSHIP_RULE_IDS[kind], { people: handles.join(" ") })}
          >
            {t(label)}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
