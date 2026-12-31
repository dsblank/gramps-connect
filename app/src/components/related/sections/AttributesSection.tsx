import type { MouseEvent } from "react";
import { Button, Group, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useSection } from "../useSection";
import { SectionShell } from "./shared";
import type { SectionProps } from "../types";
import { getToken, hasPermissions } from "../../../auth/auth";
import { confirmDialog } from "../../../store/confirmDialog";
import { removeListItem } from "../../../store/refListApi";
import type { AttributeOwner } from "../../../store/attributeValues";
import { AddAttributeControl } from "../AddAttributeControl";
import { CircleGlyphButton } from "../../CircleGlyphButton";
import { useSimplePage } from "../SimplePageContext";
import { attributeTypeLabel, profileIdOf, profileUrl } from "../../../store/familySearch";
import { logProfileOpened } from "../FamilySearchLinks";
import { isEstimate } from "../../../store/lifeEstimate/attributes";
import { t } from "../../../i18n/i18n";
import { fromThis } from "../../../i18n/typePhrases";

interface Attribute {
  type: string;
  value: string;
  private?: boolean;
}

/** AttributeBase.attribute_list -- inline key/value data (Attribute isn't a
 * reference to another Gramps object, so extend=all doesn't -- and
 * shouldn't -- resolve it; there's nothing to resolve). Not clickable. The "+" adds one and
 * "−" removes one; changing one is the edit dialog's job. Estimated birth and death dates
 * are stored here too, but shown with the events (EstimatedDate.tsx). */
export function AttributesSection({ type, view, detail, onRefetch }: SectionProps) {
  const section = useSection(view.key, "attributes");
  const attrs = ((detail.attribute_list as Attribute[] | undefined) ?? []).filter((a) => !isEstimate(a));
  const canEdit = hasPermissions("EditObject");
  const simplePage = useSimplePage();
  if (attrs.length === 0 && !canEdit) return null;
  // The Output view's records are Media.
  const owner = (type === "generated" ? "media" : type) as AttributeOwner;

  async function handleRemove(attr: Attribute) {
    // A function, so a "$" in the value isn't read as a replacement pattern.
    const message = t("Remove {item} {from}?").replace("{from}", fromThis(owner)).replace("{item}", () => `${attributeTypeLabel(attr.type)}: ${attr.value}`);
    if (!(await confirmDialog(message))) return;
    try {
      await removeListItem(await getToken(), view, detail.handle, "attribute_list", attr);
      onRefetch?.();
    } catch (e) {
      notifications.show({ color: "red", title: t("Could not save"), message: e instanceof Error ? e.message : String(e) });
    }
  }

  function added() {
    section.show();
    onRefetch?.();
  }

  return (
    <SectionShell
      {...section.shell(attrs.length)}
      label={t("Attributes")}
      action={<AddAttributeControl key={detail.handle} owner={owner} view={view} handle={detail.handle} onAdded={added} />}
    >
      {attrs.map((attr, i) => (
        <Group key={i} gap={6}>
          <Text size="md" fw={500}>{attributeTypeLabel(attr.type)}:</Text>
          <Text size="md">{attr.value}</Text>
          {attr.private && <Text component="span" size="sm">🔒</Text>}
          <OpenSiteButton attr={attr} />
          {canEdit && !simplePage && (
            <CircleGlyphButton glyph="−" label={t("Remove {item}").replace("{item}", () => attributeTypeLabel(attr.type))} onClick={() => handleRemove(attr)} size={16} />
          )}
        </Group>
      ))}
    </SectionShell>
  );
}

/** Opens the page an attribute's value is the ID of, on a website that has
 * one. Here rather than at the top of the record's page, so that other sites
 * can be added without crowding it. */
function OpenSiteButton({ attr }: { attr: Attribute }) {
  const id = profileIdOf([attr]);
  if (!id) return null;
  const url = profileUrl(id);
  return (
    <Button
      component="a"
      size="compact-xs"
      variant="light"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => logProfileOpened(id, url)}
      onAuxClick={(e: MouseEvent) => { if (e.button === 1) logProfileOpened(id, url); }}
    >
      {t("Open in FamilySearch")}
    </Button>
  );
}
