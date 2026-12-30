// An attribute's Type and Value fields, shared by the editors' Attributes
// list (EmbeddedListFields.tsx) and the side panel's "+" (AddAttributeControl).
import { useState } from "react";
import { GrampsTypeInput, showAllWhenChosen } from "./GrampsTypeInput";
import { SelectOrEnter } from "./SelectOrEnter";
import { useAttributeValues, type AttributeOwner } from "../store/attributeValues";
import { FAMILYSEARCH_ID } from "../store/familySearch";
import { t } from "../i18n/i18n";

interface FieldProps {
  /** Whose attribute it is: picks the suggestions. */
  owner: AttributeOwner;
  value: string;
  onChange: (value: string) => void;
  /** Shown above the field; without one, it's a placeholder instead. */
  label?: string;
  style?: React.CSSProperties;
}

/** Source and Citation hold SrcAttributes rather than Attributes (Gramps'
 * schema), with built-in types of their own. */
export const isSrcAttribute = (owner: AttributeOwner) => owner === "source" || owner === "citation";

export function AttributeTypeInput({ owner, label, ...props }: FieldProps) {
  return (
    // Built-ins: one list for Attribute, another for SrcAttribute; custom
    // types are tracked per owner (see CustomTypeKind).
    <GrampsTypeInput
      kind={isSrcAttribute(owner) ? "source_attribute_types" : "attribute_types"}
      customKind={owner === "source" || owner === "citation" ? "source_attribute_types" : `${owner}_attribute_types`}
      label={label}
      aria-label={t("Attribute type")}
      placeholder={label ? undefined : t("Type")}
      {...props}
    />
  );
}

/** Any text, with the values already used for `type` to pick from -- except
 * FamilySearch IDs, where those are other people's. */
export function AttributeValueInput({ owner, type, label, ...props }: FieldProps & { type: string }) {
  const [visited, setVisited] = useState(false);
  const values = useAttributeValues(owner, type, visited && type !== FAMILYSEARCH_ID);
  return (
    <SelectOrEnter
      label={label}
      aria-label={label ? undefined : t("Attribute value")}
      placeholder={label ? undefined : t("Value")}
      data={values}
      filter={showAllWhenChosen}
      maxDropdownHeight={280}
      comboboxProps={{ withinPortal: true }}
      onFocus={() => setVisited(true)}
      {...props}
    />
  );
}
