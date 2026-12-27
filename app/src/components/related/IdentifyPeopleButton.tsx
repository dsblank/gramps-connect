import { useState } from "react";
import type { ObjectDetail } from "../../store/objectDetail";
import { canChangeData } from "../../pyodidePoc/grampletCommit";
import { t } from "../../i18n/i18n";
import { ImageLightbox } from "./ImageLightbox";
import { ViewButton } from "./ViewButton";

/** An image page's way into marking who's in it: opens the full-size view
 * ready to draw a box, for anyone who may change the tree. */
export function IdentifyPeopleButton({ detail }: { detail: ObjectDetail }) {
  const [opened, setOpened] = useState(false);
  if (!(detail.mime as string | undefined)?.startsWith("image/") || !canChangeData()) return null;
  return (
    <>
      <ViewButton label={t("Identify people")} onClick={() => setOpened(true)} />
      <ImageLightbox opened={opened} onClose={() => setOpened(false)} handle={detail.handle} identify />
    </>
  );
}
