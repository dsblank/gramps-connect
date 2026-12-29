// PlaceEditDialog.tsx's "Enclosing places": pick existing places, reorder
// and remove them. No "+ New Place" here -- that dialog isn't part of the
// draft stack, so there's nothing to hold a second unsaved place; the main
// place editor (ObjectEditDialog.tsx) has it.
import { useEffect, useRef, useState } from "react";
import { getToken } from "../auth/auth";
import { fetchPage, type QueryItem } from "../store/api";
import type { RawPlaceRef } from "../store/placeHierarchy";
import { formatDisplayDate, useDisplayFormatVersion } from "../store/placeIndex";
import { PLACE_VIEW } from "../store/views";
import { RefListField, moveItem, pickerResultLabel } from "./RefPickerField";
import { t } from "../i18n/i18n";

interface EnclosingPlacesFieldProps {
  items: RawPlaceRef[];
  onChange: (items: RawPlaceRef[]) => void;
  /** Whether a picked place may be added (useEnclosingPlaceCheck). */
  canAdd: (handle: string) => Promise<boolean>;
}

export function EnclosingPlacesField({ items, onChange, canAdd }: EnclosingPlacesFieldProps) {
  useDisplayFormatVersion();
  const [picked, setPicked] = useState<Record<string, QueryItem>>({});
  const tried = useRef(new Set<string>());
  // As they are when a check finishes, not when it started.
  const latest = useRef({ items, onChange });
  latest.current = { items, onChange };

  const handles = items.map((r) => r.ref).join(",");
  useEffect(() => {
    const wanted = handles.split(",").filter((h) => h && !tried.current.has(h));
    if (!wanted.length) return;
    for (const h of wanted) tried.current.add(h);
    void (async () => {
      const token = await getToken();
      for (const h of wanted) {
        try {
          const { page } = await fetchPage(PLACE_VIEW, token, null, false, `handle == "${h}"`);
          const item = page.items[0];
          if (item) setPicked((prev) => ({ ...prev, [h]: item }));
        } catch {
          // Its handle is shown instead.
        }
      }
    })();
  }, [handles]);

  return (
    <RefListField
      label={t("Enclosing places")}
      refs={items.map((r) => r.ref)}
      labels={Object.fromEntries(Object.entries(picked).map(([h, item]) => [h, pickerResultLabel("place", item)]))}
      rowNote={(i) => formatDisplayDate(items[i].date)}
      newDraftsByHandle={new Map()}
      findEditDraft={() => undefined}
      onAddExisting={async (item) => {
        if (!(await canAdd(item.handle))) return;
        tried.current.add(item.handle);
        setPicked((prev) => ({ ...prev, [item.handle]: item }));
        const now = latest.current;
        if (now.items.some((r) => r.ref === item.handle)) return;
        now.onChange([...now.items, { _class: "PlaceRef", ref: item.handle }]);
      }}
      onRemoveExisting={(_, index) => onChange(items.filter((_r, i) => i !== index))}
      onMove={(from, to) => onChange(moveItem(items, from, to))}
      view={PLACE_VIEW}
      searchField="title"
      buildExpr={PLACE_VIEW.simpleSearch?.buildExpr}
      renderLabel={(item) => pickerResultLabel("place", item)}
      placeholder={PLACE_VIEW.simpleSearch?.placeholder}
      createLabel="Place"
    />
  );
}
