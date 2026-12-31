import { useState } from "react";
import { Stack, Text } from "@mantine/core";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import type { RawRef } from "../../../store/objectDetail";
import { setRefField } from "../../../store/refListApi";
import { PERSON_VIEW } from "../../../store/views";
import { addParent, removeChild, FEMALE, MALE, type ParentRole } from "../../../store/familyLinks";
import { loadParentName } from "../../../store/surnameGuess";
import { CircleGlyphButton } from "../../CircleGlyphButton";
import { SetFieldControl } from "../AttachControl";
import { PersonPickDialog } from "../PersonPickDialog";
import { useSection } from "../useSection";
import { SectionShell, RefRow, PairGroup, FamilyCard } from "./shared";
import { summaryLine, withGrampsId } from "../summary";
import type { OnNavigate, SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

interface FamilyProfile {
  handle: string;
  gramps_id?: string;
  father?: { handle?: string; name_display?: string };
  mother?: { handle?: string; name_display?: string };
}

/** One parent-family's father+mother pair, labeled with this child's own
 * frel/mrel within it -- shared by the primary parent family and each
 * "other" one below. */
function ParentFamilyPair({ profileFamily, rawFamily, childHandle, onNavigate, onRefetch }: {
  profileFamily: FamilyProfile;
  rawFamily: { child_ref_list?: RawRef[] } | undefined;
  childHandle: string;
  onNavigate: OnNavigate;
  onRefetch?: () => void;
}) {
  const father = profileFamily.father;
  const mother = profileFamily.mother;
  const canEdit = hasPermissions("EditObject");
  if (!father?.handle && !mother?.handle && !canEdit) return null;
  const myRef = rawFamily?.child_ref_list?.find((r) => r.ref === childHandle);
  // "−" takes this person out of the family's children: a person only
  // refers to their parents through that family.
  const onRemove = canEdit ? async () => {
    if (!(await confirmDialog(t("Remove these parents from this person? This takes the person out of the family's children; it doesn't delete the family or the parents.")))) return;
    await removeChild(await getToken(), childHandle, profileFamily.handle);
    onRefetch?.();
  } : undefined;
  const missing = (role: ParentRole) => (
    <AddParentButton child={childHandle} role={role} familyHandle={profileFamily.handle} onRefetch={onRefetch} />
  );
  // Someone with no surname displays as ", Mary".
  const names = [father, mother].flatMap((p) => (p?.handle ? [p.name_display?.replace(/^[,\s]+/, "") || t("(unnamed person)")] : []));
  return (
    <FamilyCard
      handle={profileFamily.handle}
      label={withGrampsId(profileFamily.gramps_id, names.join(" & ") || t("Family"))}
      refMeta={myRef}
      refOwner={myRef && { type: "family", handle: profileFamily.handle, listField: "child_ref_list", ref: childHandle }}
      onNavigate={onNavigate}
      onRemove={onRemove}
      actions={canEdit && (
        <>
          {!father?.handle && missing("father")}
          {!mother?.handle && missing("mother")}
        </>
      )}
    />
  );
}

/** Person's own parents (via profile.primary_parent_family plus, since a
 * person can be a child in more than one family -- adoptive, step,
 * foster, ... -- profile.other_parent_families too, each matched back to
 * its raw Family in extended.parent_families by handle for frel/mrel, the
 * same way the primary one already was) or a Family's father/mother (via
 * extended.father/mother directly -- no frel/mrel here, that belongs to
 * the family's *children*, not its parents).
 *
 * The person branch's cards (FamilyCard) navigate to the *family*, not to
 * father/mother as individuals -- Person has no direct reference to either parent at
 * all (there's no father_handle/mother_handle on Person, only
 * parent_family_list); the father/mother fields only exist on Family. So
 * "this person's parents" is really "the family this person is a child
 * in", and clicking into it should show that family (father, mother, and
 * -- unlike this person's own page -- their other children, i.e. this
 * person's siblings) rather than re-showing one parent's own hub as if
 * they'd been selected directly in the main table. The family branch
 * above doesn't have this problem: you're already looking at the family,
 * so drilling into a specific parent as an individual is a real "go
 * deeper" step, not a circular one. */
export function ParentsSection({ type, view, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(type, "parents");
  function added() {
    section.show();
    onRefetch?.();
  }

  if (type === "family") {
    // `{}` rather than absent when a family has no father/mother -- see
    // PlaceSection's doc comment on this gramps-web-api convention.
    const father = detail.extended?.father as { handle?: string } | undefined;
    const mother = detail.extended?.mother as { handle?: string } | undefined;
    const canEdit = hasPermissions("EditObject");
    if (!father?.handle && !mother?.handle && !canEdit) return null;

    async function handleClear(field: "father_handle" | "mother_handle", roleLabel: string, target: { handle?: string } | undefined) {
      const summary = summaryLine("person", target) || t(roleLabel);
      if (!(await confirmDialog((field === "father_handle" ? t("Remove {item} as father of this family? This does not delete the person themselves.") : t("Remove {item} as mother of this family? This does not delete the person themselves.")).replace("{item}", summary)))) return;
      const token = await getToken();
      await setRefField(token, view, detail.handle, field, "");
      onRefetch?.();
    }

    const children = ((detail.child_ref_list as RawRef[] | undefined) ?? []).map((r) => r.ref);
    return (
      <SectionShell label={t("Parents")} {...section.shell(!!(father?.handle || mother?.handle))}>
        <PairGroup>
          {father?.handle ? (
            <RefRow
              type="person"
              handle={father.handle}
              obj={father}
              onNavigate={onNavigate}
              onRemove={canEdit ? () => handleClear("father_handle", "Father", father) : undefined}
            />
          ) : canEdit ? (
            <SetFieldControl
              targetView={view}
              targetHandle={detail.handle}
              pickerView={PERSON_VIEW}
              field="father_handle"
              itemLabel="a father"
              createType="person"
              createData={{ gender: MALE }}
              startName={() => loadParentName("father", children)}
              onSet={added}
            />
          ) : null}
          {mother?.handle ? (
            <RefRow
              type="person"
              handle={mother.handle}
              obj={mother}
              onNavigate={onNavigate}
              onRemove={canEdit ? () => handleClear("mother_handle", "Mother", mother) : undefined}
            />
          ) : canEdit ? (
            <SetFieldControl
              targetView={view}
              targetHandle={detail.handle}
              pickerView={PERSON_VIEW}
              field="mother_handle"
              itemLabel="a mother"
              createType="person"
              createData={{ gender: FEMALE }}
              startName={() => loadParentName("mother", children)}
              onSet={added}
            />
          ) : null}
        </PairGroup>
      </SectionShell>
    );
  }

  const profile = detail.profile as { primary_parent_family?: FamilyProfile; other_parent_families?: FamilyProfile[] } | undefined;
  const primary = profile?.primary_parent_family;
  const others = profile?.other_parent_families ?? [];
  // A parent family with neither parent yet still counts once someone can
  // fill it in.
  const canEdit = hasPermissions("EditObject");
  const primaryHandle = primary?.handle;
  const hasPrimary = !!primaryHandle && (canEdit || !!(primary?.father?.handle || primary?.mother?.handle));
  if (!hasPrimary && others.length === 0) {
    return canEdit ? <NoParentsYet child={detail.handle} onRefetch={added} /> : null;
  }

  const rawPrimary = detail.extended?.primary_parent_family as { child_ref_list?: RawRef[] } | undefined;
  // Same shape as rawPrimary, one per entry in Person.parent_family_list
  // (primary included) -- matched to each "other" family by handle, since
  // this array isn't filtered the way profile.other_parent_families is.
  const rawParentFamilies = (detail.extended?.parent_families as ({ handle: string; child_ref_list?: RawRef[] })[] | undefined) ?? [];

  return (
    <SectionShell label={t("Parents")} {...section.shell(true)}>
      <Stack gap="md">
        {hasPrimary && primary && (
          <ParentFamilyPair profileFamily={primary} rawFamily={rawPrimary} childHandle={detail.handle} onNavigate={onNavigate} onRefetch={onRefetch} />
        )}
        {others.map((fam) => (
          <div key={fam.handle}>
            <Text size="sm" c="dimmed">{t("Also a child in:")}</Text>
            <ParentFamilyPair
              profileFamily={fam}
              rawFamily={rawParentFamilies.find((r) => r.handle === fam.handle)}
              childHandle={detail.handle}
              onNavigate={onNavigate}
              onRefetch={onRefetch}
            />
          </div>
        ))}
      </Stack>
    </SectionShell>
  );
}

/** "Add a father"/"Add a mother": someone in the tree or a new person
 * (store/familyLinks.ts's addParent), in `familyHandle` when the person is
 * already a child there, else in a new family. */
function AddParentButton({ child, role, familyHandle, onRefetch }: {
  child: string; role: ParentRole; familyHandle?: string; onRefetch?: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const label = role === "father" ? t("Add a father") : t("Add a mother");
  return (
    <>
      <CircleGlyphButton glyph="+" label={label} textLabel={label} onClick={() => setOpened(true)} />
      <PersonPickDialog
        opened={opened}
        onClose={() => setOpened(false)}
        title={role === "father" ? t("Adding a father") : t("Adding a mother")}
        exclude={[child]}
        createData={{ gender: role === "father" ? MALE : FEMALE }}
        startName={() => loadParentName(role, [child])}
        onChosen={async (parent) => {
          await addParent(await getToken(), child, role, parent, familyHandle);
          onRefetch?.();
        }}
      />
    </>
  );
}

/** A person with no parents yet: the family is made with the first one. */
function NoParentsYet({ child, onRefetch }: { child: string; onRefetch?: () => void }) {
  return (
    <SectionShell label={t("Parents")}>
      <PairGroup>
        <AddParentButton child={child} role="father" onRefetch={onRefetch} />
        <AddParentButton child={child} role="mother" onRefetch={onRefetch} />
      </PairGroup>
    </SectionShell>
  );
}
