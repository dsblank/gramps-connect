import { useState, type KeyboardEvent } from "react";
import { PasswordInput, type PasswordInputProps } from "@mantine/core";
import { t } from "../i18n/i18n";

/** Every password box in the app. Mantine's own eye button is skipped by the
 * Tab key and hidden from screen readers unless it's given a label; this one
 * can be reached, says what it does, and answers to Enter as well as Space. */
export function PasswordField(props: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <PasswordInput
      {...props}
      visible={visible}
      onVisibilityChange={setVisible}
      visibilityToggleButtonProps={{
        "aria-label": t("Show password"),
        title: t("Show password"),
        tabIndex: 0,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          setVisible((v) => !v);
        },
      }}
    />
  );
}
