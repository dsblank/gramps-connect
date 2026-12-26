// The "+" on the side panel's Attributes section: adds one attribute without
// opening the record's whole form. The counterpart of AttachControl, which
// picks an existing record; an attribute isn't one, so it's typed here.
import { useState, type FormEvent } from "react";
import { Alert, Button, Group, Modal, Stack, Switch } from "@mantine/core";
import { getToken, hasPermissions } from "../../auth/auth";
import { appendListItem } from "../../store/refListApi";
import { forgetAttributeValues, type AttributeOwner } from "../../store/attributeValues";
import { forgetCustomTypes } from "../../store/grampsTypes";
import type { ViewConfig } from "../../store/views";
import { AttributeTypeInput, AttributeValueInput, isSrcAttribute } from "../AttributeInputs";
import { CircleGlyphButton } from "../CircleGlyphButton";
import { t } from "../../i18n/i18n";

interface AddAttributeControlProps {
  owner: AttributeOwner;
  view: ViewConfig;
  handle: string;
  onAdded?: () => void;
}

export function AddAttributeControl(props: AddAttributeControlProps) {
  const [opened, setOpened] = useState(false);
  if (!hasPermissions("EditObject")) return null;
  const close = () => setOpened(false);
  return (
    <>
      <CircleGlyphButton glyph="+" label={t("Add attribute")} onClick={() => setOpened(true)} />
      <Modal opened={opened} onClose={close} title={t("Add attribute")} size="sm">
        {/* Unmounted while closed, so it starts empty each time. */}
        <AddAttributeForm {...props} onClose={close} />
      </Modal>
    </>
  );
}

function AddAttributeForm({ owner, view, handle, onAdded, onClose }: AddAttributeControlProps & { onClose: () => void }) {
  const [type, setType] = useState("");
  const [value, setValue] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = type.trim() !== "" && value.trim() !== "";

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    try {
      await appendListItem(await getToken(), view, handle, "attribute_list", {
        _class: isSrcAttribute(owner) ? "SrcAttribute" : "Attribute",
        type: type.trim(),
        value: value.trim(),
        private: isPrivate,
      });
      // So the next record is offered the type and value just used.
      forgetCustomTypes();
      forgetAttributeValues();
      onAdded?.();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save}>
      <Stack gap="sm">
        <AttributeTypeInput owner={owner} label={t("Type")} value={type} onChange={setType} />
        <AttributeValueInput owner={owner} type={type} label={t("Value")} value={value} onChange={setValue} />
        <Switch label={t("Private")} checked={isPrivate} onChange={(e) => setIsPrivate(e.currentTarget.checked)} />
        {error && <Alert color="red" title={t("Could not save")}>{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={saving}>{t("Cancel")}</Button>
          <Button type="submit" loading={saving} disabled={!ready}>{t("Save")}</Button>
        </Group>
      </Stack>
    </form>
  );
}
