import { Card, Group, Stack, Switch, Text, TextInput } from "@mantine/core";
import { SelectOrEnter } from "./SelectOrEnter";
import { GrampsTypeInput } from "./GrampsTypeInput";
import { CircleGlyphButton } from "./CircleGlyphButton";
import { DateInput } from "./DateInput";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { t, N_ } from "../i18n/i18n";

// Attribute/Address/Url (AttributeBase/AddressBase/UrlBase in gramps' own
// class hierarchy) are inline structs, not references to another Gramps
// object -- there's no handle, no backend record, no search endpoint, so
// the attach-an-existing-record mechanism (AttachControl.tsx/refListApi.ts)
// that Note/Citation/Media/Tag use is structurally inapplicable here (see
// the plan). The only possible editor is direct inline editing of the
// parent's own list field, closer in shape to FamilyEditDialog.tsx's
// ChildrenField (add/remove rows) than to AttachControl -- but with inline
// editable fields per row instead of a search picker, since there's nothing
// to search for. Rows key off array index: these structs carry no stable id
// of their own before save, same as the read-only AttributesSection/
// AddressesSection/UrlsSection this mirrors, which already key by index.
const TYPE_HINT = N_("e.g. a built-in name, or your own custom label…");

export interface ListShellProps<T> {
  label: string;
  addLabel: string;
  items: T[];
  onChange: (items: T[]) => void;
  makeNew: () => T;
  renderRow: (item: T, onPatch: (patch: Partial<T>) => void) => React.ReactNode;
}

/** Exported for NameEditDialog.tsx's Surnames sub-list -- same "no handle,
 * no backend record, no search endpoint" shape as Attribute/Address/Url
 * below, just nested one level deeper (inside a Name inside a Person). */
export function ListShell<T>({ label, addLabel, items, onChange, makeNew, renderRow }: ListShellProps<T>) {
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>{label}</Text>
      {items.map((item, i) => (
        <Group key={i} gap="xs" align="flex-start" wrap="nowrap">
          <div style={{ flex: 1 }}>
            {renderRow(item, (patch) =>
              onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)))
            )}
          </div>
          <CircleGlyphButton
            glyph="−"
            label={t("Remove this row from {list}").replace("{list}", label)}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            size={16}
          />
        </Group>
      ))}
      <CircleGlyphButton
        glyph="+"
        label={addLabel}
        textLabel={addLabel}
        onClick={() => onChange([...items, makeNew()])}
      />
    </Stack>
  );
}

export interface Attribute {
  _class?: "Attribute" | "SrcAttribute";
  type?: string;
  value?: string;
  private?: boolean;
}

export type AttributeOwner = "person" | "family" | "event" | "media" | "source" | "citation";

interface AttributeListFieldProps {
  /** Whose attributes these are: picks the type suggestions, and Source/
   * Citation hold SrcAttributes rather than Attributes (Gramps' schema). */
  owner: AttributeOwner;
  items: Attribute[];
  onChange: (items: Attribute[]) => void;
}

/** Person/Family/Event/Source/Citation's attribute_list. */
export function AttributeListField({ owner, items, onChange }: AttributeListFieldProps) {
  const src = owner === "source" || owner === "citation";
  return (
    <ListShell
      label={t("Attributes")}
      addLabel={t("Add attribute")}
      items={items}
      onChange={onChange}
      makeNew={(): Attribute => ({ _class: src ? "SrcAttribute" : "Attribute", type: "", value: "" })}
      renderRow={(attr, onPatch) => (
        <Group gap="xs" wrap="nowrap">
          {/* Built-ins: one list for Attribute, another for SrcAttribute;
              custom types are tracked per owner (see CustomTypeKind). */}
          <GrampsTypeInput
            kind={src ? "source_attribute_types" : "attribute_types"}
            customKind={src ? "source_attribute_types" : `${owner as "person" | "family" | "event" | "media"}_attribute_types`}
            aria-label={t("Attribute type")}
            placeholder={t("Type")}
            value={attr.type ?? ""}
            onChange={(v) => onPatch({ type: v })}
            style={{ flex: 1 }}
          />
          <TextInput
            placeholder={t("Value")}
            aria-label={t("Attribute value")}
            value={attr.value ?? ""}
            onChange={(e) => onPatch({ value: e.currentTarget.value })}
            style={{ flex: 1 }}
          />
          <Switch
            label={t("Private")}
            checked={Boolean(attr.private)}
            onChange={(e) => onPatch({ private: e.currentTarget.checked })}
          />
        </Group>
      )}
    />
  );
}

export interface Address {
  _class?: "Address";
  street?: string;
  locality?: string;
  city?: string;
  county?: string;
  state?: string;
  country?: string;
  postal?: string;
  phone?: string;
  /** When the person lived there (Gramps' Address is a DateBase). */
  date?: GrampsDate;
  private?: boolean;
}

interface AddressListFieldProps {
  /** Prefix for each row's DateInput id, unique per editor. */
  idPrefix: string;
  items: Address[];
  onChange: (items: Address[]) => void;
}

/** Person/Repository's address_list. Each row is a Card, unlike Attribute/
 * Url's plain inline row -- 9 fields is too many to read as one line. */
export function AddressListField({ idPrefix, items, onChange }: AddressListFieldProps) {
  return (
    <ListShell
      label={t("Addresses")}
      addLabel={t("Add address")}
      items={items}
      onChange={onChange}
      makeNew={(): Address => ({ _class: "Address" })}
      renderRow={(addr, onPatch) => (
        <Card withBorder padding="xs">
          <Stack gap="xs">
            <TextInput
              label={t("Street")}
              value={addr.street ?? ""}
              onChange={(e) => onPatch({ street: e.currentTarget.value })}
            />
            <TextInput
              label={t("Locality")}
              value={addr.locality ?? ""}
              onChange={(e) => onPatch({ locality: e.currentTarget.value })}
            />
            <TextInput
              label={t("City")}
              value={addr.city ?? ""}
              onChange={(e) => onPatch({ city: e.currentTarget.value })}
            />
            <TextInput
              label={t("County")}
              value={addr.county ?? ""}
              onChange={(e) => onPatch({ county: e.currentTarget.value })}
            />
            <TextInput
              label={t("State")}
              value={addr.state ?? ""}
              onChange={(e) => onPatch({ state: e.currentTarget.value })}
            />
            <TextInput
              label={t("Postal code")}
              value={addr.postal ?? ""}
              onChange={(e) => onPatch({ postal: e.currentTarget.value })}
            />
            <TextInput
              label={t("Country")}
              value={addr.country ?? ""}
              onChange={(e) => onPatch({ country: e.currentTarget.value })}
            />
            <TextInput
              label={t("Phone")}
              value={addr.phone ?? ""}
              onChange={(e) => onPatch({ phone: e.currentTarget.value })}
            />
            <DateInput
              id={`${idPrefix}-${items.indexOf(addr)}`}
              label={t("Date")}
              description={t("When this address applied (optional)")}
              value={addr.date ?? null}
              onChange={(date) => onPatch({ date: date ?? undefined })}
            />
            <Switch
              label={t("Private")}
              checked={Boolean(addr.private)}
              onChange={(e) => onPatch({ private: e.currentTarget.checked })}
            />
          </Stack>
        </Card>
      )}
    />
  );
}

export interface Url {
  _class?: "Url";
  path?: string;
  desc?: string;
  type?: string;
  private?: boolean;
}

// UrlType's built-in names (gramps/gen/lib/urltype.py), offered as
// suggestions: the server matches them to the built-in type, and anything
// else typed is kept as a custom type. Empty saves as Gramps' own default,
// Unknown, so it isn't offered.
const URL_TYPE_OPTIONS = ["E-mail", "Web Home", "Web Search", "FTP"];

interface UrlListFieldProps {
  items: Url[];
  onChange: (items: Url[]) => void;
}

/** Person/Place/Repository's urls (the wire field is "urls", not
 * "url_list" -- see UrlsSection.tsx). */
export function UrlListField({ items, onChange }: UrlListFieldProps) {
  return (
    <ListShell
      label={t("Web Links")}
      addLabel={t("Add web link")}
      items={items}
      onChange={onChange}
      makeNew={(): Url => ({ _class: "Url", path: "" })}
      renderRow={(url, onPatch) => (
        <Stack gap="xs">
          <TextInput
            placeholder={t("URL")}
            aria-label={t("Url path")}
            value={url.path ?? ""}
            onChange={(e) => onPatch({ path: e.currentTarget.value })}
          />
          <Group gap="xs" wrap="nowrap">
            <TextInput
              placeholder={t("Description")}
              aria-label={t("Url description")}
              value={url.desc ?? ""}
              onChange={(e) => onPatch({ desc: e.currentTarget.value })}
              style={{ flex: 1 }}
            />
            <SelectOrEnter
              placeholder={t(TYPE_HINT)}
              aria-label={t("Url type")}
              data={URL_TYPE_OPTIONS}
              value={url.type ?? ""}
              onChange={(next) => onPatch({ type: next })}
              comboboxProps={{ withinPortal: true }}
              style={{ flex: 1 }}
            />
            <Switch
              label={t("Private")}
              checked={Boolean(url.private)}
              onChange={(e) => onPatch({ private: e.currentTarget.checked })}
            />
          </Group>
        </Stack>
      )}
    />
  );
}
