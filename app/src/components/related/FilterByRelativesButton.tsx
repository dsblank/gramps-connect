import { Button, Menu, Tooltip } from "@mantine/core";
import { RELATIONSHIP_RULE_IDS, type RelationshipRuleKind } from "../../data/relationshipRules";
import { MAX_RULE_PEOPLE, PEOPLE_GROUPS, ruleStartToken } from "../../data/rulePeople";
import { ruleStartCall } from "../../data/relationshipRules";
import { handlesInPeopleValue, ruleStartText } from "../../store/filterTreeSummary";
import { requestFilterRule } from "../../store/filterPickerRequests";
import { getFilterPickerState } from "../../store/filterPickerState";
import { bookmarkedPresetId, HOME_PERSON_PRESET_ID } from "../../store/contextPresets";
import { usePersonLabels } from "../../store/personLabels";
import { getViewStore } from "../../store/registry";
import type { ViewConfig } from "../../store/views";
import { t, N_ } from "../../i18n/i18n";
import { useCurrentPage } from "./CurrentPageContext";

const CHOICES: { kind: RelationshipRuleKind; label: string }[] = [
  { kind: "ancestors", label: N_("Ancestors") },
  { kind: "descendants", label: N_("Descendants") },
  { kind: "parents", label: N_("Parents") },
  { kind: "children", label: N_("Children") },
  { kind: "spouses", label: N_("Spouses and partners") },
  { kind: "siblings", label: N_("Brothers and sisters") },
];

/** What a relative rule stores to start from the people a list shows,
 * when its filter is one rule that can say who they are: Bookmarked, Home
 * person (a group, rulePeople.ts's PEOPLE_GROUPS) or a relationship rule
 * (kept whole, so it's worked out each time: "children of ancestors of
 * bookmarked people"). */
interface AppliedStart {
  /** The rule's row id, which the new rule replaces. */
  rowId: string;
  /** The "people" value for the new rule. */
  people: string;
}

/** The People list's applied filter as an AppliedStart, if it's exactly
 * one such rule; null otherwise, and the menu shows no second section. */
function appliedStart(viewKey: string): AppliedStart | null {
  if (getViewStore(viewKey).getSnapshot().pickerExpr === null) return null;
  const { root } = getFilterPickerState(viewKey, "Person").tree;
  const only = root.children.length === 1 ? root.children[0] : null;
  if (root.negate || !only || only.kind !== "rule" || only.negate) return null;
  if (only.presetId === bookmarkedPresetId("Person")) return { rowId: only.id, people: PEOPLE_GROUPS.bookmarks };
  if (only.presetId === HOME_PERSON_PRESET_ID) return { rowId: only.id, people: PEOPLE_GROUPS.home };
  const values = only.values ?? {};
  try {
    ruleStartCall(only.presetId, values);
  } catch {
    return null; // not a relationship rule, or one that can't be a start
  }
  return { rowId: only.id, people: ruleStartToken(only.presetId, values) };
}

/** The applied start in words: "bookmarked people", "ancestors of the
 * home person, from generation 2". */
function startWords(people: string, labelOf: (handle: string) => string | null | undefined): string {
  if (people === PEOPLE_GROUPS.bookmarks) return t("bookmarked people");
  if (people === PEOPLE_GROUPS.home) return t("the home person");
  return ruleStartText(people, labelOf);
}

/** A person's label without its leading Gramps ID ("Windsor, George
 * VI"), or the ", " left before a given name with no surname. */
function shortLabel(label: string | null | undefined): string | null {
  return label ? label.replace(/^\[[^\]]*\]\s*/, "").replace(/^,\s*/, "") : null;
}

/** A menu heading that stays inside the menu's width. */
function Heading({ text }: { text: string }) {
  return (
    <Menu.Label title={text} style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
      {text}
    </Menu.Label>
  );
}

/** "Filter by relatives ▾" in the selection pane's action row, People
 * only: a Relationships rule (relationshipRules.ts) for the selected
 * people, added to the filter already applied. When that filter is one
 * rule saying who the list shows (Bookmarked, Home person or a
 * relationship rule), a second section starts from those people instead,
 * worked out each time ("children of ancestors of bookmarked people"),
 * and replaces that rule rather than narrowing it. It only opens the Filters
 * dialog with the rule in place (filterPickerRequests.ts); nothing changes
 * until Apply there, where the options (generations, spouses, ...) are.
 * Off past MAX_RULE_PEOPLE selected, the most one rule can hold. */
export function FilterByRelativesButton({ view, handles }: { view: ViewConfig; handles: readonly string[] }) {
  // Only where the main list is People too: the rule goes to that list's
  // Filters dialog, so a person shown in another list's lower pane has
  // nowhere for it to go.
  const page = useCurrentPage();
  const labelOf = usePersonLabels(handles.slice(0, 1));
  if (view.key !== "person" || page?.type !== "person" || handles.length === 0) return null;
  const tooMany = handles.length > MAX_RULE_PEOPLE;
  const first = shortLabel(labelOf(handles[0]));
  const others = handles.length - 1;
  const who = first === null
    ? (handles.length === 1 ? t("this person") : t("these %s people").replace("%s", handles.length.toLocaleString()))
    : others === 0
      ? first
      : (others === 1 ? t("%s and 1 other") : t("%s and %d others").replace("%d", others.toLocaleString())).replace("%s", first);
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
        <RelativesMenu viewKey={view.key} handles={handles} who={who} />
      </Menu.Dropdown>
    </Menu>
  );
}

/** The menu's items, read when it opens (the applied filter isn't
 * reactive here, and only matters at that moment). */
function RelativesMenu({ viewKey, handles, who }: { viewKey: string; handles: readonly string[]; who: string }) {
  const applied = appliedStart(viewKey);
  const labelOf = usePersonLabels(applied ? handlesInPeopleValue(applied.people) : []);
  return (
    <>
      <Heading text={t("Relatives of %s:").replace("%s", who)} />
      {CHOICES.map(({ kind, label }) => (
        <Menu.Item
          key={kind}
          onClick={() => requestFilterRule(viewKey, RELATIONSHIP_RULE_IDS[kind], { people: handles.join(" ") })}
        >
          {t(label)}
        </Menu.Item>
      ))}
      {applied && (
        <>
          <Menu.Divider />
          <Heading text={t("Relatives of %s:").replace("%s", startWords(applied.people, labelOf))} />
          {CHOICES.map(({ kind, label }) => (
            <Menu.Item
              key={`applied-${kind}`}
              onClick={() => requestFilterRule(viewKey, RELATIONSHIP_RULE_IDS[kind], { people: applied.people }, applied.rowId)}
            >
              {t(label)}
            </Menu.Item>
          ))}
        </>
      )}
    </>
  );
}
