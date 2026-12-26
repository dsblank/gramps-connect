// Select-or-enter Type field for Place, Event, Note, Repository,
// attributes and a repository reference's Media type: pick one of Gramps' built-in types or a custom type this tree
// already uses, or type a new custom one. Built-in types show in the app's
// language and are stored in English; a case-only variant ("county") is
// stored as the existing spelling ("County"). See store/grampsTypes.ts.
import { useState } from "react";
import { type ComboboxItem, type ComboboxItemGroup, type MantineSize, type OptionsFilter } from "@mantine/core";
import { SelectOrEnter } from "./SelectOrEnter";
import { typeChoices, useGrampsTypeOptions, type CustomTypeKind, type GrampsTypeKind, type TypeOptions } from "../store/grampsTypes";
import { t } from "../i18n/i18n";

interface TypeNameInputProps {
  options: TypeOptions;
  label?: string;
  placeholder?: string;
  "aria-label"?: string;
  value: string;
  onChange: (value: string) => void;
  size?: MantineSize;
  disabled?: boolean;
  style?: React.CSSProperties;
}

interface GrampsTypeInputProps extends Omit<TypeNameInputProps, "options"> {
  kind: GrampsTypeKind;
  /** See useGrampsTypeOptions. */
  customKind?: CustomTypeKind;
}

// Substring match, ignoring case -- except that text equal to an option
// (the field's current, already-chosen type) shows every option, so
// clicking a filled-in field still offers the whole list to switch to.
export const showAllWhenChosen: OptionsFilter = ({ options, search }) => {
  const key = search.trim().toLowerCase();
  const items = (o: ComboboxItem | ComboboxItemGroup) => ("items" in o ? o.items : [o]) as ComboboxItem[];
  if (!key || options.some((o) => items(o).some((i) => i.label.toLowerCase() === key))) return options;
  return options
    .map((o) => ("items" in o ? { ...o, items: items(o).filter((i) => i.label.toLowerCase().includes(key)) } : o))
    .filter((o) => ("items" in o ? o.items.length > 0 : (o as ComboboxItem).label.toLowerCase().includes(key)));
};

export function GrampsTypeInput({ kind, customKind, ...props }: GrampsTypeInputProps) {
  return <TypeNameInput options={useGrampsTypeOptions(kind, customKind)} {...props} />;
}

/** The field itself, for a type whose names the caller already has. */
export function TypeNameInput({
  options, label, placeholder, "aria-label": ariaLabel, value, onChange, size, disabled, style,
}: TypeNameInputProps) {
  const choices = typeChoices(options);
  // What is being typed, shown as typed until the field is left, even once it
  // matches a type ("county" isn't recapitalized under the cursor).
  const [typed, setTyped] = useState<string | null>(null);
  const data = [
    { group: t("Built-in"), items: choices.builtIn },
    ...(choices.custom.length ? [{ group: t("Used in this tree"), items: choices.custom }] : []),
  ];
  return (
    <SelectOrEnter
      label={label}
      aria-label={label ? undefined : (ariaLabel ?? t("Type"))}
      placeholder={placeholder ?? t("Choose, or type your own…")}
      data={data}
      value={typed !== null && choices.nameOf(typed) === value ? typed : choices.labelOf(value)}
      onChange={(text) => {
        setTyped(text);
        onChange(choices.nameOf(text));
      }}
      onBlur={() => setTyped(null)}
      size={size}
      disabled={disabled}
      style={style}
      filter={showAllWhenChosen}
      maxDropdownHeight={280}
      comboboxProps={{ withinPortal: true }}
    />
  );
}
