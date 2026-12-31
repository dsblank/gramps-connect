import { hasPermissions } from "../../../auth/auth";
import { SOURCE_VIEW } from "../../../store/views";
import { SetFieldControl } from "../AttachControl";
import { useSimplePage } from "../SimplePageContext";
import { useSection } from "../useSection";
import { SectionShell, RefRow } from "./shared";
import type { SectionProps } from "../types";
import { t } from "../../../i18n/i18n";

/** Citation.source_handle -- a singular ref, resolved by extend=all into
 * extended.source. Guards on `.handle` rather than object truthiness --
 * see PlaceSection's doc comment on gramps-web-api's `{}`-rather-than-
 * absent convention for an unset singular ref. Set live here (setRefField,
 * refListApi.ts) via SetFieldControl, same as PlaceSection -- but a source
 * that's set gets "Change…", not "−": a Citation with no Source is
 * meaningless (`required: true` in ObjectEditDialog.tsx's field config), so
 * the old one stays until another is chosen. */
export function SourceSection({ view, detail, onNavigate, onRefetch }: SectionProps) {
  const section = useSection(view.key, "source");
  const source = detail.extended?.source as { handle?: string } | undefined;
  const canEdit = hasPermissions("EditObject");
  const simplePage = useSimplePage();
  if (!source?.handle && !canEdit) return null;

  const control = (change?: { current: string; title: string }) => (
    <SetFieldControl
      targetView={view}
      targetHandle={detail.handle}
      pickerView={SOURCE_VIEW}
      field="source_handle"
      itemLabel="a source"
      createType="source"
      onSet={() => {
        section.show();
        onRefetch?.();
      }}
      iconOnly
      change={change}
    />
  );

  return (
    <SectionShell label={t("Source")} {...section.shell(!!source?.handle)} action={!source?.handle && control()}>
      {source?.handle && (
        <RefRow
          type="source"
          handle={source.handle}
          obj={source}
          onNavigate={onNavigate}
          extra={!simplePage && control({ current: source.handle, title: t("Change the source") })}
        />
      )}
    </SectionShell>
  );
}
