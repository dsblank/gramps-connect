// The Media pane's notice for a record whose file the server doesn't have,
// with the way to fix it: Tools > Check Media Files... (MediaCheckDialog.tsx,
// opened through mediaCheckOpener.ts). Asks the server about this one file
// each time the record is shown or changes.
import { useEffect, useState } from "react";
import { Alert, Anchor, Text } from "@mantine/core";
import { hasPermissions } from "../../auth/auth";
import { isMediaFileMissing } from "../../store/mediaCheck";
import { openMediaCheck } from "../../store/mediaCheckOpener";
import type { ObjectDetail } from "../../store/objectDetail";
import { t } from "../../i18n/i18n";

export function MediaMissingNotice({ detail }: { detail: ObjectDetail }) {
  const handle = String(detail.handle ?? "");
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    setMissing(false);
    if (!handle) return;
    let cancelled = false;
    void isMediaFileMissing(handle).then((result) => {
      if (!cancelled) setMissing(result);
    });
    return () => { cancelled = true; };
  }, [handle, detail.path, detail.checksum, detail.change]);

  if (!missing) return null;
  return (
    <Alert color="orange" p="xs">
      <Text size="sm">
        {t("The file for this record can't be found.")}{" "}
        {hasPermissions("EditObject") && (
          <Anchor component="button" size="sm" onClick={openMediaCheck}>{t("Check media files…")}</Anchor>
        )}
      </Text>
    </Alert>
  );
}
