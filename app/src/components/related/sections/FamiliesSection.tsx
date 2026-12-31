import { useState } from "react";
import { Menu, Modal, Select, Stack, Text } from "@mantine/core";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { fetchPlainObject } from "../../../store/objectsApi";
import { setRefField } from "../../../store/refListApi";
import { FAMILY_VIEW } from "../../../store/views";
import { CircleGlyphButton } from "../../CircleGlyphButton";
import { RecordPicker } from "../../RecordPicker";
import { pickerResultLabel } from "../../RefPickerField";
import type { QueryItem } from "../../../store/api";
import { useSection } from "../useSection";
import { SectionShell, FamilyCard } from "./shared";
import { withGrampsId } from "../summary";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";
import { useDraftStackContext } from "../../../store/draftStackContext";
import { createViaDraft } from "../AttachControl";
import { PersonPickDialog } from "../PersonPickDialog";
import { loadChildName } from "../../../store/surnameGuess";
import { addChild, addPartner, FEMALE } from "../../../store/familyLinks";

/** Person.family_list -- families this person is a spouse/parent in (as
 * opposed to ParentsSection's parent_family_list, families they're a
 * *child* in). A plain handle list with no per-item ref metadata of its
 * own (the relationship type lives on the Family, not the membership),
 * so this reads from profile.families (already resolves spouse/children
 * summaries -- extend=all can't past one level) rather than extended. */
interface FamilyProfile {
  handle: string;
  gramps_id?: string;
  father?: { handle?: string; name_display?: string };
  mother?: { handle?: string; name_display?: string };
  children?: { handle?: string; gramps_id?: string; name_display?: string }[];
}

/** "+" for this section is a reverse write -- unlike every other section's
 * AttachControl/SetFieldControl, which mutate `detail` itself, adding a
 * family membership means mutating the *picked Family's* father_handle/
 * mother_handle (ParentsSection.tsx's own fields, Phase 3), not anything
 * on the Person being displayed. Which slot to fill isn't known until
 * after the pick (an existing family may be missing either, or neither),
 * so this fetches the picked family fresh (fetchPlainObject) rather than
 * relying on FAMILY_VIEW's query-list columns, and fills whichever of
 * father_handle/mother_handle is empty -- father first if both are, since
 * neither slot is gender-enforced and a specific assignment is always
 * available afterward from that family's own edit dialog.
 *
 * "Create family" opens a New Family dialog; once it's saved, this person
 * goes in as mother if female, otherwise father (a new family has nothing
 * to go by but the person's own gender) -- unless they were already put in
 * a slot in that dialog. */
function AddFamilyControl({ personHandle, gender, families, parents, onAdded }: {
  personHandle: string;
  /** This person's parents, never offered as a partner or a child. */
  parents: string[];
  /** Person.gender: 0 female, 1 male, 2 unknown, 3 other. */
  gender: number | undefined;
  /** This person's own families, for which one a child joins, with the
   * partner and children in each. */
  families: { handle: string; label: string; father?: string; mother?: string; partner?: string; children: string[] }[];
  onAdded: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const [adding, setAdding] = useState<"partner" | "child" | null>(null);
  const partners = families.flatMap((f) => (f.partner ? [f.partner] : []));
  // A child joins the only family there is, or the one picked; "" is a
  // new family with just this person as parent.
  const [childFamily, setChildFamily] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const draftStack = useDraftStackContext();
  if (!hasPermissions("EditObject")) return null;

  const createNew = createViaDraft(draftStack, "family", undefined, "person", async (familyHandle) => {
    const token = await getToken();
    const fam = await fetchPlainObject(token, FAMILY_VIEW, familyHandle);
    if (fam.father_handle === personHandle || fam.mother_handle === personHandle) {
      onAdded();
      return;
    }
    const order = gender === 0 ? (["mother_handle", "father_handle"] as const) : (["father_handle", "mother_handle"] as const);
    const field = order.find((f) => !fam[f]);
    if (!field) throw new Error(t("The new family already has both a father and a mother."));
    await setRefField(token, FAMILY_VIEW, familyHandle, field, personHandle);
    onAdded();
  });

  async function handlePick(item: QueryItem) {
    setError(null);
    const token = await getToken();
    const fam = await fetchPlainObject(token, FAMILY_VIEW, item.handle);
    const field = !fam.father_handle ? "father_handle" : !fam.mother_handle ? "mother_handle" : null;
    if (!field) {
      setError(t("This family already has both a father and a mother."));
      return;
    }
    setOpened(false);
    await setRefField(token, FAMILY_VIEW, item.handle, field, personHandle);
    onAdded();
  }

  return (
    <>
      {/* In plain words first ("a partner", "a child"), each making the
          family behind it; joining an existing family stays for Gramps
          users, who think in families. */}
      <Menu position="bottom-start" withinPortal>
        <Menu.Target>
          <CircleGlyphButton glyph="+" label={t("Add a partner, a child or a family")} onClick={() => {}} />
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={() => setAdding("partner")}>{t("Add a partner…")}</Menu.Item>
          <Menu.Item onClick={() => { setChildFamily(families[0]?.handle ?? ""); setAdding("child"); }}>{t("Add a child…")}</Menu.Item>
          <Menu.Item onClick={() => { setError(null); setOpened(true); }}>{t("Add to an existing family…")}</Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <PersonPickDialog
        opened={adding === "partner"}
        onClose={() => setAdding(null)}
        title={t("Adding a partner")}
        exclude={[personHandle, ...parents, ...partners, ...families.flatMap((f) => f.children)]}
        onChosen={async (partner) => {
          await addPartner(await getToken(), personHandle, gender, partner);
          onAdded();
        }}
      />
      <PersonPickDialog
        opened={adding === "child"}
        onClose={() => setAdding(null)}
        title={t("Adding a child")}
        exclude={[personHandle, ...parents, ...partners]}
        // In no family yet, they're this person's alone, as addChild() has it.
        startName={() => loadChildName(families.find((f) => f.handle === childFamily) ?? (gender === FEMALE ? { mother: personHandle } : { father: personHandle }))}
        onChosen={async (child) => {
          await addChild(await getToken(), child, childFamily || null, personHandle, gender);
          onAdded();
        }}
      >
        {families.length > 0 && (
          <Select
            label={t("With")}
            data={[
              ...families.map((f) => ({ value: f.handle, label: f.label })),
              { value: "", label: t("No one else yet") },
            ]}
            value={childFamily}
            onChange={(v) => setChildFamily(v ?? "")}
            allowDeselect={false}
            comboboxProps={{ withinPortal: true }}
          />
        )}
      </PersonPickDialog>
      <Modal opened={opened} onClose={() => setOpened(false)} title={t("Adding a family")} size="sm">
        <Stack gap="xs">
          {error && <Text size="xs" c="red">{error}</Text>}
          <RecordPicker
            view={FAMILY_VIEW}
            searchField="gramps_id"
            placeholder={FAMILY_VIEW.simpleSearch?.placeholder ?? "Search…"}
            buildExpr={FAMILY_VIEW.simpleSearch?.buildExpr}
            renderLabel={(item) => pickerResultLabel("family", item)}
            onPick={handlePick}
            confirmWithButton
            createLabel="family"
            onCreateNew={createNew ? (query) => { setOpened(false); createNew(query); } : undefined}
          />
        </Stack>
      </Modal>
    </>
  );
}

/** The *other* member of the family (the spouse) -- father/mother is {}
 * rather than absent when missing (see hasPerson's original doc comment in
 * the old PersonDetail.tsx), so check for a handle, not just truthiness. */
function spouseOf(fam: FamilyProfile, me: string) {
  return fam.father?.handle && fam.father.handle !== me
    ? fam.father
    : fam.mother?.handle && fam.mother.handle !== me
      ? fam.mother
      : undefined;
}

/** The parents in every family this person is a child of. */
function parentHandles(profile: unknown): string[] {
  const p = profile as { primary_parent_family?: FamilyProfile; other_parent_families?: FamilyProfile[] } | undefined;
  return [p?.primary_parent_family, ...(p?.other_parent_families ?? [])]
    .flatMap((f) => [f?.father?.handle, f?.mother?.handle])
    .filter((h): h is string => Boolean(h));
}

export function FamiliesSection({ type, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(type, "families");
  if (type !== "person") return null;
  const families = ((detail.profile as any)?.families as FamilyProfile[] | undefined) ?? [];
  const canEdit = hasPermissions("EditObject");
  if (families.length === 0 && !canEdit) return null;

  async function handleClear(fam: FamilyProfile) {
    const isFather = fam.father?.handle === detail.handle;
    const field = isFather ? "father_handle" : "mother_handle";
    const question = isFather
      ? t("Remove this person as father of this family? This does not delete the family itself.")
      : t("Remove this person as mother of this family? This does not delete the family itself.");
    if (!(await confirmDialog(question))) return;
    const token = await getToken();
    await setRefField(token, FAMILY_VIEW, fam.handle, field, "");
    onRefetch?.();
  }

  function added() {
    section.show();
    onRefetch?.();
  }

  return (
    <SectionShell
      {...section.shell(families.length)}
      label={t("Families")}
      action={canEdit && <AddFamilyControl
        personHandle={detail.handle}
        gender={detail.gender as number | undefined}
        families={families.map((fam) => {
          const spouse = spouseOf(fam, detail.handle);
          return {
            handle: fam.handle,
            label: spouse?.name_display || withGrampsId(fam.gramps_id, t("A family with no partner")),
            father: fam.father?.handle,
            mother: fam.mother?.handle,
            partner: spouse?.handle,
            children: (fam.children ?? []).flatMap((c) => (c.handle ? [c.handle] : [])),
          };
        })}
        parents={parentHandles(detail.profile)}
        onAdded={added}
      />}
    >
      {families.map((fam) => {
        const spouse = spouseOf(fam, detail.handle);
        const children = (fam.children ?? []).filter((c) => c.handle);
        return (
          // The children too, as Gramps' Relationship view shows them, so
          // "Add a child" shows up here.
          <FamilyCard
            key={fam.handle}
            handle={fam.handle}
            label={spouse
              ? withGrampsId(fam.gramps_id, t("Partner: %s").replace("%s", spouse.name_display ?? ""))
              : withGrampsId(fam.gramps_id, t("A family with no partner"))}
            members={children.map((c) => ({ handle: c.handle!, label: withGrampsId(c.gramps_id, c.name_display ?? "") }))}
            onNavigate={onNavigate}
            onRemove={canEdit ? () => handleClear(fam) : undefined}
          />
        );
      })}
    </SectionShell>
  );
}
