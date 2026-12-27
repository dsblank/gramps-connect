import { Group, Text } from "@mantine/core";
import { SectionShell } from "./shared";
import type { SectionProps } from "../types";
import { hasPermissions } from "../../../auth/auth";
import type { AttributeOwner } from "../../../store/attributeValues";
import { AddAttributeControl } from "../AddAttributeControl";
import { isEstimate } from "../../../store/lifeEstimate/attributes";
import { t } from "../../../i18n/i18n";

interface Attribute {
  type: string;
  value: string;
  private?: boolean;
}

/** AttributeBase.attribute_list -- inline key/value data (Attribute isn't a
 * reference to another Gramps object, so extend=all doesn't -- and
 * shouldn't -- resolve it; there's nothing to resolve). Not clickable. The "+" adds one; changing or
 * removing one is the edit dialog's job. Estimated birth and death dates
 * are stored here too, but shown with the events (EstimatedDate.tsx). */
export function AttributesSection({ type, view, detail, onRefetch }: SectionProps) {
  const attrs = ((detail.attribute_list as Attribute[] | undefined) ?? []).filter((a) => !isEstimate(a));
  if (attrs.length === 0 && !hasPermissions("EditObject")) return null;
  // The Output view's records are Media.
  const owner = (type === "generated" ? "media" : type) as AttributeOwner;
  return (
    <SectionShell
      label={t("Attributes")}
      action={<AddAttributeControl key={detail.handle} owner={owner} view={view} handle={detail.handle} onAdded={onRefetch} />}
    >
      {attrs.map((attr, i) => (
        <Group key={i} gap={6}>
          <Text size="md" fw={500}>{attr.type}:</Text>
          <Text size="md">{attr.value}</Text>
          {attr.private && <Text component="span" size="sm">🔒</Text>}
        </Group>
      ))}
    </SectionShell>
  );
}
